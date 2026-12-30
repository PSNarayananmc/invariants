# `invariants`

> **Your type checker knows `number` and `string`. `invariants` catches `cents` vs `dollars`, `seconds` vs `milliseconds`, UTC vs local time, and missing `org_id` tenant filters.**

Zero-config, deterministic, sub-second semantic linter for TypeScript / JavaScript, Prisma, Drizzle, and raw SQL. Works as a CLI, GitHub Action, and MCP server — **no API keys, no LLM calls, no native binaries.**

---

## Quick Start

```bash
npx invariants check
```

Or check only the lines changed in your current branch / PR / staged commit:

```bash
npx invariants check --diff origin/main
npx invariants check --staged
```

---

## What It Catches

```text
bad.ts
   ERROR  13:5 currency-unit-mismatch
    Double conversion in stripe.paymentIntents.create: "orderCents" is already in cents/minor units and is multiplied by 100.
    │ amount: orderCents * 100,
    → Hint: Stripe expects minor units (cents). Remove `* 100` and pass `orderCents` directly.

   ERROR  9:45 missing-tenant-scope
    Multi-tenant leak risk: `invoice.findMany()` `where` clause is missing tenant column "orgId" defined on "Invoice" (prisma/schema.prisma).
    │ const a = await prisma.invoice.findMany({ where: { status: "paid" } });
    → Hint: Include `orgId` in the `where` clause (e.g. `where: { orgId, ... }`).

   ERROR  24:53 missing-tenant-scope
    Multi-tenant leak risk: Drizzle `.where()` on "documents" is missing tenant column "tenantId" (drizzle/schema.ts).
    │ const e = await db.select().from(documents).where(eq(documents.title, "Spec"));
    → Hint: Wrap your predicate with `and(eq(documents.tenantId, currentOrgId), ...)`.

   ERROR  30:13 missing-tenant-scope
    Multi-tenant leak risk: raw SQL WHERE clause on "audit_logs" is missing tenant column "organization_id" (sql/schema.sql).
    │ const g = `SELECT * FROM audit_logs WHERE action = 'login'`;
    → Hint: Include `organization_id` in the WHERE predicate to prevent cross-tenant data access.

7 errors, 1 warning (3 files · 3 schemas (4 tenant-scoped) · 44ms)
```

### The 4 Rules

| Rule ID | Alias | Default | What It Catches |
| :--- | :--- | :--- | :--- |
| `currency-unit-mismatch` | `currency` | `error` | Double `* 100` / `/ 100` on cents/dollars, assigning dollars to cents (and vice versa), Stripe minor-unit mismatches |
| `time-unit-mismatch` | `time` | `warn` | Passing `sec`/`min` into `setTimeout`/`setInterval`/`Date.now()`, passing `ms` into Redis `setex`/`EX` or `expiresIn`, cross-unit arithmetic & comparisons |
| `timezone-trap` | `timezone`, `tz` | `warn` | `new Date("YYYY-MM-DD")` with local `.getDate()`/`.getMonth()`/`.setHours()`, and `.toLocale*String()` without `{ timeZone }` in server/API files (ignores UI components) |
| `missing-tenant-scope` | `tenant` | `error` | Auto-reads Prisma (`.prisma`), Drizzle (`pgTable`/`mysqlTable`/`sqliteTable`), and raw SQL (`CREATE TABLE`) schemas to flag queries missing `orgId`/`tenantId`/`workspaceId`/`accountId`/`teamId` |

---

## CLI Usage

```bash
invariants check [path] [options]
  --diff <ref>           Only report findings on lines changed since <ref> (e.g. origin/main)
  --staged               Only check staged git changes (ideal for pre-commit)
  --format <format>      pretty (default) | json | sarif
  --fail-on <level>      error (default) | warn | none
  --rules <list>         Run a subset (e.g. --rules currency,tenant)
  --config <path>        Custom .invariantsrc.json path

invariants init [dir]    Generate starter .invariantsrc.json with detected tenant columns
invariants mcp           Start stdio MCP server exposing check_invariants
```

### Exit Codes
- `0` — Clean (or findings below `--fail-on` threshold)
- `1` — Findings meet/exceed `--fail-on` threshold
- `2` — Invalid config, bad flags, or runtime error

---

## Inline Suppressions

```ts
// invariants-ignore-next-line: missing-tenant-scope internal billing cron
const allInvoices = await prisma.invoice.findMany({ where: { status: "overdue" } });

const legacyAmount = totalCents * 100; // invariants-ignore: currency-unit-mismatch legacy API
```

---

## Configuration (`.invariantsrc.json`)

Run `npx invariants init` to generate one pre-populated with your detected tenant columns:

```json
{
  "tenantColumns": ["orgId", "tenantId", "workspaceId"],
  "exemptTables": ["Plan", "FeatureFlag"],
  "ignorePaths": ["dist", "node_modules", "**/*.test.ts", "prisma/seed.ts"],
  "rules": {
    "currency-unit-mismatch": "error",
    "time-unit-mismatch": "warn",
    "timezone-trap": "warn",
    "missing-tenant-scope": "error"
  }
}
```

---

## GitHub Action

```yaml
name: Invariants
on: [pull_request]
jobs:
  invariants:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 0
      - uses: ./
        with:
          diff: origin/main
          format: pretty
          fail-on: error
```

For GitHub Code Scanning, pass `format: sarif` and upload the output via `github/codeql-action/upload-sarif@v3`.

---

## MCP Server (AI Coding Agents)

Add `invariants` to any MCP-compatible coding agent so it checks its own code before declaring victory:

```json
{
  "mcpServers": {
    "invariants": {
      "command": "npx",
      "args": ["-y", "invariants", "mcp"]
    }
  }
}
```

Exposes the `check_invariants` tool accepting `{ path?, diffRef?, rules? }`.

---

## Privacy and MCP deployment model

See [PRIVACY.md](./PRIVACY.md) for the project's data-handling policy.

The MCP entry point uses **stdio**, not a remotely hosted HTTP service. It reads the paths explicitly supplied by the local MCP client and returns scan results over the stdio connection. Because this transport is local and process-based, network authentication and server-side request rate limiting are not applicable to the default deployment. If you expose a remote service or wrap this tool in an HTTP server, that deployment must add its own authentication, authorization, and rate limiting.

## Development

```bash
npm install
npm run typecheck
npm run build
npm test
```

[![M8ven Score](https://m8ven.ai/badge/mcp/psnarayananmc-invariants-q3k2nm?v=6120ff2a0234b2088b66b9dc98b78a8a)](https://m8ven.ai/mcp/psnarayananmc-invariants-q3k2nm?s=readme)

## License

MIT
