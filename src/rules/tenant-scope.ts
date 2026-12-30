import ts from "typescript";
import { lookupTable } from "../schema/index.js";
import type {
  Finding,
  Rule,
  ScanContext,
  Severity,
  SourceDocument,
  TableSchema,
} from "../types.js";
import { effectiveSeverity, getPropName, makeFinding, unwrapExpression } from "./helpers.js";

const PRISMA_HIGH_RISK_METHODS = new Set(["findMany", "updateMany", "deleteMany"]);
const PRISMA_MEDIUM_RISK_METHODS = new Set(["findFirst", "count", "aggregate", "groupBy"]);
const PRISMA_UNIQUE_METHODS = new Set(["findUnique", "update", "delete"]);

const DRIZZLE_QUERY_METHODS = new Set(["select", "selectDistinct", "update", "delete"]);

const SQL_QUERY_RE =
  /\b(SELECT|UPDATE|DELETE)\b[\s\S]*?\b(?:FROM|UPDATE)\s+(?:[`"\[]?[A-Za-z_][A-Za-z0-9_]*[`"\]]?\.)?([`"\[]?[A-Za-z_][A-Za-z0-9_]*[`"\]]?)\b/i;

// A tenant column must occur in the WHERE predicate, not in later clauses
// such as ORDER BY or GROUP BY (which only sort/group the result set).
const SQL_WHERE_END_RE =
  /\b(?:GROUP\s+BY|ORDER\s+BY|HAVING|LIMIT|OFFSET|FETCH|RETURNING|FOR\s+(?:UPDATE|SHARE|NO\s+KEY\s+UPDATE|KEY\s+SHARE)|UNION|INTERSECT|EXCEPT)\b/i;

function extractSqlWherePredicate(sql: string): string | null {
  const whereMatch = /\bWHERE\b/i.exec(sql);
  if (!whereMatch || whereMatch.index === undefined) return null;

  const predicateStart = whereMatch.index + whereMatch[0].length;
  const tail = sql.slice(predicateStart);
  const endMatch = SQL_WHERE_END_RE.exec(tail);
  return (endMatch ? tail.slice(0, endMatch.index) : tail).trim();
}

function isExempt(table: TableSchema, exemptSet: Set<string>): boolean {
  return (
    exemptSet.has(table.name.toLowerCase()) ||
    exemptSet.has(table.normalizedName.toLowerCase())
  );
}

function buildTenantNameSet(table: TableSchema, configuredTenantColumns: string[]): Set<string> {
  const names = new Set<string>();
  for (const col of table.tenantColumns) {
    names.add(col.toLowerCase());
  }
  for (const col of configuredTenantColumns) {
    names.add(col.toLowerCase());
  }
  return names;
}

/**
 * Checks whether a Prisma `where` object literal mentions any tenant column (or has a spread element).
 */
function checkPrismaWhere(
  whereExpr: ts.Expression,
  tenantNames: Set<string>,
): "scoped" | "spread" | "missing" {
  const unwrapped = unwrapExpression(whereExpr);

  if (!ts.isObjectLiteralExpression(unwrapped)) {
    // Variable reference like `where: scopedWhere` — don't false-positive on dynamic builders
    return "spread";
  }

  for (const prop of unwrapped.properties) {
    if (ts.isSpreadAssignment(prop)) {
      return "spread";
    }
    if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
      const key = getPropName(prop.name);
      if (!key) continue;

      if (tenantNames.has(key.toLowerCase())) {
        return "scoped";
      }

      // Recurse into AND / OR / NOT logical combinators
      if (
        (key === "AND" || key === "OR") &&
        ts.isPropertyAssignment(prop)
      ) {
        const init = unwrapExpression(prop.initializer);
        if (ts.isArrayLiteralExpression(init)) {
          for (const elem of init.elements) {
            const res = checkPrismaWhere(elem, tenantNames);
            if (res === "scoped" || res === "spread") {
              if (key === "AND") return res;
            }
          }
        } else {
          const res = checkPrismaWhere(init, tenantNames);
          if (res === "scoped" || res === "spread") return res;
        }
      }
    }
  }

  return "missing";
}

function exprMentionsTenantColumn(expr: ts.Expression, tenantNames: Set<string>): boolean {
  let found = false;
  function walk(node: ts.Node): void {
    if (found) return;
    if (ts.isIdentifier(node) && tenantNames.has(node.text.toLowerCase())) {
      found = true;
      return;
    }
    if (ts.isPropertyAccessExpression(node) && tenantNames.has(node.name.text.toLowerCase())) {
      found = true;
      return;
    }
    ts.forEachChild(node, walk);
  }
  walk(expr);
  return found;
}

function extractRawSqlText(node: ts.Node): string | null {
  if (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) {
    return node.text;
  }
  if (ts.isTemplateExpression(node)) {
    let text = node.head.text;
    for (const span of node.templateSpans) {
      text += " __EXPR__ " + span.literal.text;
    }
    return text;
  }
  return null;
}

export const tenantScopeRule: Rule = {
  id: "missing-tenant-scope",
  shortAliases: ["tenant", "tenant-scope"],
  description:
    "Detects Prisma, Drizzle, and raw SQL queries on multi-tenant tables missing an orgId/tenantId filter.",
  defaultSeverity: "error",

  check(doc: SourceDocument, ctx: ScanContext): Finding[] {
    if (ctx.schema.tables.length === 0) {
      return [];
    }

    const findings: Finding[] = [];
    const baseSeverity = effectiveSeverity(ctx, "missing-tenant-scope", "error");
    const warnOrLower: Severity = baseSeverity === "info" ? "info" : "warn";
    const exemptSet = new Set(ctx.config.exemptTables.map((t) => t.toLowerCase()));

    function checkPrismaCall(node: ts.CallExpression): void {
      if (!ts.isPropertyAccessExpression(node.expression)) return;
      const methodName = node.expression.name.text;

      const isHigh = PRISMA_HIGH_RISK_METHODS.has(methodName);
      const isMedium = PRISMA_MEDIUM_RISK_METHODS.has(methodName);
      const isUnique = PRISMA_UNIQUE_METHODS.has(methodName);
      if (!isHigh && !isMedium && !(isUnique && ctx.config.strictUnique)) return;

      const modelAccess = unwrapExpression(node.expression.expression);
      if (!ts.isPropertyAccessExpression(modelAccess)) return;
      const modelName = modelAccess.name.text;

      const table = lookupTable(ctx.schema, modelName);
      if (!table || table.tenantColumns.length === 0 || isExempt(table, exemptSet)) return;

      const tenantNames = buildTenantNameSet(table, ctx.config.tenantColumns);
      const expectedCol = table.tenantColumns[0];

      // Determine severity based on method risk
      const severity: Severity = isHigh ? baseSeverity : warnOrLower;

      if (node.arguments.length === 0) {
        findings.push(
          makeFinding(
            doc,
            node,
            "missing-tenant-scope",
            severity,
            `Multi-tenant leak risk: \`${modelName}.${methodName}()\` has no \`where\` filter, but "${table.name}" has tenant column "${expectedCol}" (${table.file}).`,
            `Add \`where: { ${expectedCol}: currentOrgId }\` (or suppress with \`// invariants-ignore: missing-tenant-scope <reason>\`).`,
          ),
        );
        return;
      }

      const argsObj = unwrapExpression(node.arguments[0]);
      if (!ts.isObjectLiteralExpression(argsObj)) {
        return;
      }

      let whereProp: ts.PropertyAssignment | null = null;
      let hasSpread = false;
      for (const prop of argsObj.properties) {
        if (ts.isSpreadAssignment(prop)) {
          hasSpread = true;
          continue;
        }
        if (ts.isPropertyAssignment(prop) && getPropName(prop.name) === "where") {
          whereProp = prop;
        }
      }

      if (!whereProp) {
        if (hasSpread) return;
        findings.push(
          makeFinding(
            doc,
            node,
            "missing-tenant-scope",
            severity,
            `Multi-tenant leak risk: \`${modelName}.${methodName}()\` omits \`where\`, but "${table.name}" has tenant column "${expectedCol}" (${table.file}).`,
            `Add \`where: { ${expectedCol}: currentOrgId }\` to scope this query to the current tenant.`,
          ),
        );
        return;
      }

      const status = checkPrismaWhere(whereProp.initializer, tenantNames);
      if (status === "missing") {
        findings.push(
          makeFinding(
            doc,
            whereProp,
            "missing-tenant-scope",
            severity,
            `Multi-tenant leak risk: \`${modelName}.${methodName}()\` \`where\` clause is missing tenant column "${expectedCol}" defined on "${table.name}" (${table.file}).`,
            `Include \`${expectedCol}\` in the \`where\` clause (e.g. \`where: { ${expectedCol}, ... }\`).`,
          ),
        );
      }
    }

    /**
     * Walks chained Drizzle calls like `db.select().from(invoices).where(eq(invoices.status, "paid"))`.
     * Triggered at the outermost `.where(...)` or `.from(table)` call so each query chain is checked once.
     */
    function checkDrizzleChain(node: ts.CallExpression): void {
      if (!ts.isPropertyAccessExpression(node.expression)) return;
      const outerMethod = node.expression.name.text;
      if (outerMethod !== "from" && outerMethod !== "where") return;

      // Skip inner `.from(...)` if its parent is already a `.where(...)` call
      if (
        outerMethod === "from" &&
        node.parent &&
        ts.isPropertyAccessExpression(node.parent) &&
        node.parent.name.text === "where" &&
        node.parent.parent &&
        ts.isCallExpression(node.parent.parent)
      ) {
        return;
      }

      // Collect the chain steps from innermost to outermost
      let tableName: string | null = null;
      let hasDrizzleRoot = false;
      let whereArg: ts.Expression | null = null;

      let current: ts.Expression = node;
      while (ts.isCallExpression(current) && ts.isPropertyAccessExpression(current.expression)) {
        const m = current.expression.name.text;
        if (m === "where" && current.arguments.length >= 1) {
          whereArg = current.arguments[0];
        } else if (m === "from" && current.arguments.length >= 1) {
          const tblArg = unwrapExpression(current.arguments[0]);
          if (ts.isIdentifier(tblArg)) {
            tableName = tblArg.text;
          }
        } else if ((m === "update" || m === "delete") && current.arguments.length >= 1) {
          const tblArg = unwrapExpression(current.arguments[0]);
          if (ts.isIdentifier(tblArg)) {
            tableName = tblArg.text;
          }
          hasDrizzleRoot = true;
        } else if (DRIZZLE_QUERY_METHODS.has(m)) {
          hasDrizzleRoot = true;
        }
        current = unwrapExpression(current.expression.expression);
      }

      if (!hasDrizzleRoot || !tableName) return;

      const table = lookupTable(ctx.schema, tableName);
      if (!table || table.tenantColumns.length === 0 || isExempt(table, exemptSet)) return;

      const tenantNames = buildTenantNameSet(table, ctx.config.tenantColumns);
      const expectedCol = table.tenantColumns[0];

      if (!whereArg) {
        findings.push(
          makeFinding(
            doc,
            node,
            "missing-tenant-scope",
            baseSeverity,
            `Multi-tenant leak risk: Drizzle query on "${tableName}" has no \`.where()\` filter, but "${table.name}" has tenant column "${expectedCol}" (${table.file}).`,
            `Chain \`.where(eq(${tableName}.${expectedCol}, currentOrgId))\` to enforce tenant isolation.`,
          ),
        );
        return;
      }

      if (!exprMentionsTenantColumn(whereArg, tenantNames)) {
        findings.push(
          makeFinding(
            doc,
            whereArg,
            "missing-tenant-scope",
            baseSeverity,
            `Multi-tenant leak risk: Drizzle \`.where()\` on "${tableName}" is missing tenant column "${expectedCol}" (${table.file}).`,
            `Wrap your predicate with \`and(eq(${tableName}.${expectedCol}, currentOrgId), ...)\`.`,
          ),
        );
      }
    }

    function checkRawSqlNode(node: ts.Node): void {
      const sql = extractRawSqlText(node);
      if (!sql) return;
      if (!/\b(SELECT|UPDATE|DELETE)\b/i.test(sql)) return;

      const match = SQL_QUERY_RE.exec(sql);
      if (!match) return;

      const rawTable = match[2].replace(/[`"\[\]]/g, "");
      const table = lookupTable(ctx.schema, rawTable);
      if (!table || table.tenantColumns.length === 0 || isExempt(table, exemptSet)) return;

      const expectedCol = table.tenantColumns[0];
      const wherePredicate = extractSqlWherePredicate(sql);
      if (wherePredicate === null) {
        findings.push(
          makeFinding(
            doc,
            node,
            "missing-tenant-scope",
            baseSeverity,
            `Multi-tenant leak risk: raw SQL query on "${rawTable}" has no WHERE clause, but "${table.name}" has tenant column "${expectedCol}" (${table.file}).`,
            `Add \`WHERE ${expectedCol} = $1\` (or suppress with \`// invariants-ignore: missing-tenant-scope <reason>\`).`,
          ),
        );
        return;
      }

      const tenantNames = buildTenantNameSet(table, ctx.config.tenantColumns);
      let hasTenant = false;
      for (const name of tenantNames) {
        if (new RegExp(`\\\\b${name}\\\\b`, "i").test(wherePredicate)) {
          hasTenant = true;
          break;
        }
      }

      if (!hasTenant) {
        findings.push(
          makeFinding(
            doc,
            node,
            "missing-tenant-scope",
            baseSeverity,
            `Multi-tenant leak risk: raw SQL WHERE clause on "${rawTable}" is missing tenant column "${expectedCol}" (${table.file}).`,
            `Include \`${expectedCol}\` in the WHERE predicate to prevent cross-tenant data access.`,
          ),
        );
      }
    }

    function visit(node: ts.Node): void {
      if (ts.isCallExpression(node)) {
        checkPrismaCall(node);
        checkDrizzleChain(node);
      }

      if (
        ts.isStringLiteral(node) ||
        ts.isNoSubstitutionTemplateLiteral(node) ||
        ts.isTemplateExpression(node)
      ) {
        checkRawSqlNode(node);
      }

      ts.forEachChild(node, visit);
    }

    visit(doc.sourceFile);
    return findings;
  },
};
