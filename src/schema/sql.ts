import type { TableSchema } from "../types.js";

function stripSqlComments(sql: string): string {
  return sql
    .replace(/--[^\r\n]*/g, "")
    .replace(/\/\*[\s\S]*?\*\//g, "");
}

function unquoteIdentifier(id: string): string {
  const trimmed = id.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("`") && trimmed.endsWith("`")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    return trimmed.slice(1, -1);
  }
  return trimmed;
}

const TABLE_CONSTRAINT_PREFIXES = new Set([
  "constraint",
  "primary",
  "foreign",
  "unique",
  "check",
  "index",
  "key",
  "exclude",
]);

/**
 * Splits a CREATE TABLE column list on top-level commas (ignoring parentheses).
 */
function splitTopLevelCommas(body: string): string[] {
  const parts: string[] = [];
  let current = "";
  let depth = 0;
  let inSingle = false;

  for (let i = 0; i < body.length; i++) {
    const ch = body[i];
    if (ch === "'" && body[i - 1] !== "\\") {
      inSingle = !inSingle;
      current += ch;
      continue;
    }
    if (!inSingle) {
      if (ch === "(") depth++;
      else if (ch === ")" && depth > 0) depth--;
      else if (ch === "," && depth === 0) {
        parts.push(current.trim());
        current = "";
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) {
    parts.push(current.trim());
  }
  return parts;
}

/**
 * Parses raw SQL DDL files (.sql) for CREATE TABLE statements and tenant columns.
 */
export function parseSqlSchema(
  content: string,
  filePath: string,
  tenantColumnSet: Set<string>,
): TableSchema[] {
  const cleaned = stripSqlComments(content);
  const tables: TableSchema[] = [];

  const createRe =
    /CREATE\s+TABLE\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:(?:[`"\[]?[A-Za-z_][A-Za-z0-9_]*[`"\]]?\.)?)([`"\[]?[A-Za-z_][A-Za-z0-9_]*[`"\]]?)\s*\(/gi;

  let match: RegExpExecArray | null;
  while ((match = createRe.exec(cleaned)) !== null) {
    const tableName = unquoteIdentifier(match[1]);
    const bodyStart = match.index + match[0].length;

    let depth = 1;
    let i = bodyStart;
    while (i < cleaned.length && depth > 0) {
      if (cleaned[i] === "(") depth++;
      else if (cleaned[i] === ")") depth--;
      i++;
    }
    if (depth !== 0) continue;

    const body = cleaned.slice(bodyStart, i - 1);
    const items = splitTopLevelCommas(body);

    const columns: string[] = [];
    const tenantCols: string[] = [];

    for (const item of items) {
      const firstTokenMatch = /^([`"\[]?[A-Za-z_][A-Za-z0-9_]*[`"\]]?)\s+/.exec(item);
      if (!firstTokenMatch) continue;
      const colName = unquoteIdentifier(firstTokenMatch[1]);
      if (TABLE_CONSTRAINT_PREFIXES.has(colName.toLowerCase())) continue;

      columns.push(colName);
      if (tenantColumnSet.has(colName.toLowerCase())) {
        tenantCols.push(colName);
      }
    }

    tables.push({
      name: tableName,
      normalizedName: tableName.toLowerCase(),
      source: "sql",
      file: filePath,
      tenantColumns: Array.from(new Set(tenantCols)),
      columns,
    });
  }

  return tables;
}
