import path from "node:path";
import { describe, expect, it } from "vitest";
import { DEFAULT_IGNORE_PATHS, DEFAULT_TENANT_COLUMNS } from "../src/config.js";
import { detectSchemas, lookupTable, parseDrizzleSchema, parsePrismaSchema, parseSqlSchema } from "../src/schema/index.js";

const TENANT_SET = new Set(DEFAULT_TENANT_COLUMNS.map((c) => c.toLowerCase()));

describe("schema parsers", () => {
  it("parses Prisma models and tenant columns including @map", () => {
    const prisma = `
      model Invoice {
        id    String @id
        orgId String
        total Int
      }
      model Task {
        id          String @id
        ownerTenant String @map("tenant_id")
      }
      model Plan {
        id   String @id
        name String
      }
    `;
    const tables = parsePrismaSchema(prisma, "prisma/schema.prisma", TENANT_SET);
    expect(tables).toHaveLength(3);
    expect(tables[0].tenantColumns).toEqual(["orgId"]);
    expect(tables[1].tenantColumns).toEqual(["ownerTenant"]);
    expect(tables[2].tenantColumns).toEqual([]);
  });

  it("parses Drizzle pgTable, mysqlTable, and sqliteTable definitions", () => {
    const drizzle = `
      import { pgTable, mysqlTable, sqliteTable, text } from "drizzle-orm/pg-core";
      export const orders = pgTable("orders", {
        id: text("id").notNull(),
        org: text("org_id").notNull(),
      });
      export const items = mysqlTable("line_items", {
        id: text("id").notNull(),
        workspaceId: text("workspace_id").notNull(),
      });
      export const notes = sqliteTable("notes", {
        id: text("id").notNull(),
        accountId: text("account_id").notNull(),
      });
    `;
    const tables = parseDrizzleSchema(drizzle, "src/db/schema.ts", TENANT_SET);
    const byName = new Map(tables.map((t) => [t.name, t]));
    expect(byName.get("orders")?.tenantColumns).toEqual(["org"]);
    expect(byName.get("items")?.tenantColumns).toEqual(["workspaceId"]);
    expect(byName.get("line_items")?.tenantColumns).toEqual(["workspaceId"]);
    expect(byName.get("notes")?.tenantColumns).toEqual(["accountId"]);
  });

  it("parses raw SQL CREATE TABLE statements and ignores constraints", () => {
    const sql = `
      -- comment
      CREATE TABLE IF NOT EXISTS public."invoices" (
        id UUID PRIMARY KEY,
        organization_id UUID NOT NULL,
        CONSTRAINT pk_invoices PRIMARY KEY (id),
        FOREIGN KEY (organization_id) REFERENCES orgs(id)
      );
      CREATE TABLE settings (
        key TEXT PRIMARY KEY,
        value TEXT
      );
    `;
    const tables = parseSqlSchema(sql, "db/init.sql", TENANT_SET);
    expect(tables).toHaveLength(2);
    expect(tables[0].name).toBe("invoices");
    expect(tables[0].tenantColumns).toEqual(["organization_id"]);
    expect(tables[0].columns).toEqual(["id", "organization_id"]);
    expect(tables[1].tenantColumns).toEqual([]);
  });

  it("auto-detects Prisma, Drizzle, and SQL schemas from fixture directory", () => {
    const dir = path.resolve("tests/fixtures/tenant-scope");
    const info = detectSchemas(dir, DEFAULT_IGNORE_PATHS, DEFAULT_TENANT_COLUMNS);
    expect(info.schemaFiles.length).toBeGreaterThanOrEqual(3);
    expect(lookupTable(info, "invoice")?.tenantColumns).toEqual(["orgId"]);
    expect(lookupTable(info, "project")?.tenantColumns).toEqual(["workspaceId"]);
    expect(lookupTable(info, "documents")?.tenantColumns).toEqual(["tenantId"]);
    expect(lookupTable(info, "audit_logs")?.tenantColumns).toEqual(["organization_id"]);
    expect(lookupTable(info, "plan")?.tenantColumns).toEqual([]);
  });
});
