// Minimal Drizzle table definitions for schema parser tests
declare function pgTable(name: string, cols: Record<string, unknown>): unknown;
declare function text(name: string): { notNull(): unknown };

export const documents = pgTable("documents", {
  id: text("id").notNull(),
  tenantId: text("tenant_id").notNull(),
  title: text("title").notNull(),
});
