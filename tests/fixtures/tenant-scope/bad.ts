// Intentionally buggy multi-tenant queries (should ALL be flagged)
declare const prisma: any;
declare const db: any;
declare const documents: any;
declare function eq(a: unknown, b: unknown): unknown;

export async function badTenantQueries() {
  // 1. Prisma findMany missing orgId
  const a = await prisma.invoice.findMany({ where: { status: "paid" } });

  // 2. Prisma updateMany missing orgId
  const b = await prisma.invoice.updateMany({
    where: { status: "draft" },
    data: { status: "void" },
  });

  // 3. Prisma deleteMany with no args
  const c = await prisma.project.deleteMany();

  // 4. Prisma findFirst missing workspaceId
  const d = await prisma.project.findFirst({ where: { name: "Alpha" } });

  // 5. Drizzle select missing tenantId
  const e = await db.select().from(documents).where(eq(documents.title, "Spec"));

  // 6. Drizzle delete without .where()
  const f = await db.delete(documents).from(documents);

  // 7. Raw SQL missing organization_id in WHERE
  const g = `SELECT * FROM audit_logs WHERE action = 'login'`;

  // 8. Raw SQL missing WHERE completely
  const h = "DELETE FROM audit_logs";


  // 9. Tenant column in ORDER BY must not count as a WHERE filter
  const i = "SELECT * FROM audit_logs WHERE action = 'login' ORDER BY organization_id";

  // 10. Tenant column in GROUP BY must not count as a WHERE filter
  const j = "SELECT action, COUNT(*) FROM audit_logs WHERE action = 'login' GROUP BY organization_id";
\n  return { a, b, c, d, e, f, g, h, i, j };
}
