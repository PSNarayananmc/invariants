// Clean multi-tenant queries (zero false positives)
declare const prisma: any;
declare const db: any;
declare const documents: any;
declare function eq(a: unknown, b: unknown): unknown;
declare function and(a: unknown, b: unknown): unknown;

export async function cleanTenantQueries(
  orgId: string,
  workspaceId: string,
  tenantId: string,
  baseScope: Record<string, unknown>,
) {
  // 1. Prisma findMany properly scoped by orgId
  const a = await prisma.invoice.findMany({ where: { orgId, status: "paid" } });

  // 2. Prisma updateMany scoped inside AND
  const b = await prisma.invoice.updateMany({
    where: { AND: [{ orgId }, { status: "draft" }] },
    data: { status: "void" },
  });

  // 3. Prisma deleteMany using spread scope (intentionally allowed)
  const c = await prisma.project.deleteMany({ where: { ...baseScope } });

  // 4. Prisma findMany on non-tenant table Plan
  const d = await prisma.plan.findMany({ where: { name: "Pro" } });

  // 5. Prisma findUnique by PK (default strictUnique = false)
  const e = await prisma.invoice.findUnique({ where: { id: "inv_123" } });

  // 6. Drizzle select scoped by tenantId
  const f = await db
    .select()
    .from(documents)
    .where(and(eq(documents.tenantId, tenantId), eq(documents.title, "Spec")));

  // 7. Raw SQL scoped by organization_id
  const g = `SELECT * FROM audit_logs WHERE organization_id = $1 AND action = 'login'`;

  // 8. Prisma project query scoped by workspaceId
  const h = await prisma.project.findFirst({ where: { workspaceId } });


  // 9. Raw SQL remains scoped when ORDER BY follows a valid tenant predicate
  const i = "SELECT * FROM audit_logs WHERE organization_id = $1 ORDER BY id";
\n  return { a, b, c, d, e, f, g, h, i };
}
