import type { TableSchema } from "../types.js";

/**
 * Parses Prisma schema files (.prisma) to extract models and tenant columns.
 */
export function parsePrismaSchema(
  content: string,
  filePath: string,
  tenantColumnSet: Set<string>,
): TableSchema[] {
  const tables: TableSchema[] = [];
  const modelRe = /^\s*model\s+([A-Za-z_][A-Za-z0-9_]*)\s*\{/gm;

  let match: RegExpExecArray | null;
  while ((match = modelRe.exec(content)) !== null) {
    const modelName = match[1];
    const startIdx = match.index + match[0].length;

    // Walk forward balancing braces to find the model body
    let depth = 1;
    let i = startIdx;
    while (i < content.length && depth > 0) {
      if (content[i] === "{") depth++;
      else if (content[i] === "}") depth--;
      i++;
    }

    const body = content.slice(startIdx, i - 1);
    const columns: string[] = [];
    const tenantCols: string[] = [];

    for (const rawLine of body.split(/\r?\n/)) {
      const line = rawLine.replace(/\/\/.*$/, "").trim();
      if (!line || line.startsWith("@@")) continue;

      const fieldMatch = /^([A-Za-z_][A-Za-z0-9_]*)\s+([A-Za-z_][A-Za-z0-9_?[\]]*)/.exec(line);
      if (!fieldMatch) continue;

      const fieldName = fieldMatch[1];
      columns.push(fieldName);

      if (tenantColumnSet.has(fieldName.toLowerCase())) {
        tenantCols.push(fieldName);
        continue;
      }

      // Check @map("org_id") directive
      const mapMatch = /@map\(\s*["']([^"']+)["']\s*\)/.exec(line);
      if (mapMatch && tenantColumnSet.has(mapMatch[1].toLowerCase())) {
        tenantCols.push(fieldName);
      }
    }

    // Check @@map("invoices") for SQL table name alias
    const tableMapMatch = /@@map\(\s*["']([^"']+)["']\s*\)/.exec(body);

    tables.push({
      name: modelName,
      normalizedName: modelName.toLowerCase(),
      source: "prisma",
      file: filePath,
      tenantColumns: Array.from(new Set(tenantCols)),
      columns,
    });

    if (tableMapMatch && tableMapMatch[1].toLowerCase() !== modelName.toLowerCase()) {
      tables.push({
        name: tableMapMatch[1],
        normalizedName: tableMapMatch[1].toLowerCase(),
        source: "prisma",
        file: filePath,
        tenantColumns: Array.from(new Set(tenantCols)),
        columns,
      });
    }
  }

  return tables;
}
