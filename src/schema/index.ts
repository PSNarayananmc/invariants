import fs from "node:fs";
import path from "node:path";
import { toPosixPath, walkFiles } from "../scanner.js";
import type { SchemaInfo, TableSchema } from "../types.js";
import { parseDrizzleSchema } from "./drizzle.js";
import { parsePrismaSchema } from "./prisma.js";
import { parseSqlSchema } from "./sql.js";

function normalizeKey(name: string): string {
  return name.toLowerCase().replace(/[_-]/g, "");
}

function registerTable(byName: Map<string, TableSchema>, table: TableSchema): void {
  const lower = table.name.toLowerCase();
  const compact = normalizeKey(table.name);

  if (!byName.has(lower)) {
    byName.set(lower, table);
  } else if (table.tenantColumns.length > byName.get(lower)!.tenantColumns.length) {
    byName.set(lower, table);
  }

  if (!byName.has(compact)) {
    byName.set(compact, table);
  } else if (table.tenantColumns.length > byName.get(compact)!.tenantColumns.length) {
    byName.set(compact, table);
  }
}

export function lookupTable(schema: SchemaInfo, name: string): TableSchema | undefined {
  const lower = name.toLowerCase();
  const direct = schema.byName.get(lower);
  if (direct) return direct;

  const compact = normalizeKey(name);
  const compactHit = schema.byName.get(compact);
  if (compactHit) return compactHit;

  // Simple singular/plural matching (e.g. `invoice` <-> `invoices`)
  if (compact.endsWith("s")) {
    const singular = schema.byName.get(compact.slice(0, -1));
    if (singular) return singular;
  } else {
    const plural = schema.byName.get(`${compact}s`);
    if (plural) return plural;
  }

  if (compact.endsWith("ies")) {
    const yForm = schema.byName.get(`${compact.slice(0, -3)}y`);
    if (yForm) return yForm;
  } else if (compact.endsWith("y")) {
    const iesForm = schema.byName.get(`${compact.slice(0, -1)}ies`);
    if (iesForm) return iesForm;
  }

  return undefined;
}

export function detectSchemas(
  rootDir: string,
  ignorePaths: string[],
  configuredTenantColumns: string[],
): SchemaInfo {
  const tenantColumnSet = new Set(configuredTenantColumns.map((c) => c.toLowerCase()));
  const tables: TableSchema[] = [];
  const byName = new Map<string, TableSchema>();
  const discoveredTenantColumns = new Set<string>();
  const schemaFiles: string[] = [];

  const candidateFiles = walkFiles(rootDir, ignorePaths, (relPosix) => {
    const ext = path.posix.extname(relPosix).toLowerCase();
    return ext === ".prisma" || ext === ".sql" || ext === ".ts" || ext === ".js" || ext === ".mts" || ext === ".mjs";
  });

  for (const absPath of candidateFiles) {
    const ext = path.extname(absPath).toLowerCase();
    const relPosix = toPosixPath(path.relative(rootDir, absPath)) || path.basename(absPath);

    let content: string;
    try {
      content = fs.readFileSync(absPath, "utf8");
    } catch {
      continue;
    }

    let parsed: TableSchema[] = [];
    if (ext === ".prisma") {
      parsed = parsePrismaSchema(content, relPosix, tenantColumnSet);
    } else if (ext === ".sql") {
      parsed = parseSqlSchema(content, relPosix, tenantColumnSet);
    } else if (
      content.includes("pgTable") ||
      content.includes("mysqlTable") ||
      content.includes("sqliteTable")
    ) {
      parsed = parseDrizzleSchema(content, relPosix, tenantColumnSet);
    }

    if (parsed.length > 0) {
      schemaFiles.push(relPosix);
      for (const table of parsed) {
        tables.push(table);
        registerTable(byName, table);
        for (const col of table.tenantColumns) {
          discoveredTenantColumns.add(col);
        }
      }
    }
  }

  return {
    tables,
    byName,
    discoveredTenantColumns: Array.from(discoveredTenantColumns),
    schemaFiles,
  };
}

export { parsePrismaSchema, parseDrizzleSchema, parseSqlSchema };
