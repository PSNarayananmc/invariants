import ts from "typescript";
import type { TableSchema } from "../types.js";

const DRIZZLE_TABLE_FNS = new Set(["pgTable", "mysqlTable", "sqliteTable"]);

function getCalleeName(expr: ts.Expression): string | null {
  if (ts.isIdentifier(expr)) {
    return expr.text;
  }
  if (ts.isPropertyAccessExpression(expr)) {
    return expr.name.text;
  }
  return null;
}

function getPropertyKeyName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name)) return name.text;
  if (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  return null;
}

/**
 * Extracts column DB name from Drizzle column builder calls like text("org_id").notNull().
 */
function extractSqlColumnName(expr: ts.Expression): string | null {
  let current: ts.Expression = expr;
  while (ts.isCallExpression(current)) {
    if (
      current.arguments.length >= 1 &&
      (ts.isStringLiteral(current.arguments[0]) ||
        ts.isNoSubstitutionTemplateLiteral(current.arguments[0]))
    ) {
      return current.arguments[0].text;
    }
    if (ts.isPropertyAccessExpression(current.expression)) {
      current = current.expression.expression;
    } else {
      break;
    }
  }
  return null;
}

/**
 * Parses TypeScript/JavaScript source files for Drizzle pgTable/mysqlTable/sqliteTable definitions.
 */
export function parseDrizzleSchema(
  content: string,
  filePath: string,
  tenantColumnSet: Set<string>,
): TableSchema[] {
  if (
    !content.includes("pgTable") &&
    !content.includes("mysqlTable") &&
    !content.includes("sqliteTable")
  ) {
    return [];
  }

  const sf = ts.createSourceFile(filePath, content, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const tables: TableSchema[] = [];

  function visit(node: ts.Node): void {
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
      if (ts.isCallExpression(node.initializer)) {
        const callee = getCalleeName(node.initializer.expression);
        if (callee && DRIZZLE_TABLE_FNS.has(callee) && node.initializer.arguments.length >= 2) {
          const varName = node.name.text;
          const tableNameArg = node.initializer.arguments[0];
          const columnsArg = node.initializer.arguments[1];

          const sqlTableName =
            ts.isStringLiteral(tableNameArg) || ts.isNoSubstitutionTemplateLiteral(tableNameArg)
              ? tableNameArg.text
              : varName;

          if (ts.isObjectLiteralExpression(columnsArg)) {
            const columns: string[] = [];
            const tenantCols: string[] = [];

            for (const prop of columnsArg.properties) {
              if (!ts.isPropertyAssignment(prop)) continue;
              const propName = getPropertyKeyName(prop.name);
              if (!propName) continue;

              columns.push(propName);
              const sqlCol = extractSqlColumnName(prop.initializer);

              if (tenantColumnSet.has(propName.toLowerCase())) {
                tenantCols.push(propName);
              } else if (sqlCol && tenantColumnSet.has(sqlCol.toLowerCase())) {
                tenantCols.push(propName);
              }
            }

            // Store entry under both JS variable name (e.g. `invoices`) and SQL table name (e.g. `invoices_tbl`)
            tables.push({
              name: varName,
              normalizedName: varName.toLowerCase(),
              source: "drizzle",
              file: filePath,
              tenantColumns: Array.from(new Set(tenantCols)),
              columns,
            });

            if (sqlTableName.toLowerCase() !== varName.toLowerCase()) {
              tables.push({
                name: sqlTableName,
                normalizedName: sqlTableName.toLowerCase(),
                source: "drizzle",
                file: filePath,
                tenantColumns: Array.from(new Set(tenantCols)),
                columns,
              });
            }
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);
  return tables;
}
