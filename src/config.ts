import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { InvariantsConfig, RuleId, RuleLevel } from "./types.js";

export const ALL_RULE_IDS: readonly RuleId[] = [
  "currency-unit-mismatch",
  "time-unit-mismatch",
  "timezone-trap",
  "missing-tenant-scope",
] as const;

export const RULE_ALIASES: Record<string, RuleId> = {
  currency: "currency-unit-mismatch",
  "currency-unit-mismatch": "currency-unit-mismatch",
  time: "time-unit-mismatch",
  "time-units": "time-unit-mismatch",
  "time-unit-mismatch": "time-unit-mismatch",
  timezone: "timezone-trap",
  tz: "timezone-trap",
  "timezone-trap": "timezone-trap",
  tenant: "missing-tenant-scope",
  "tenant-scope": "missing-tenant-scope",
  "missing-tenant-scope": "missing-tenant-scope",
};

export const DEFAULT_TENANT_COLUMNS = [
  "orgId",
  "organizationId",
  "tenantId",
  "workspaceId",
  "accountId",
  "teamId",
  "org_id",
  "organization_id",
  "tenant_id",
  "workspace_id",
  "account_id",
  "team_id",
];

export const DEFAULT_IGNORE_PATHS = [
  "node_modules",
  "dist",
  "build",
  ".next",
  ".nuxt",
  ".git",
  "coverage",
  ".turbo",
  "out",
  "*.d.ts",
  "**/*.d.ts",
  "**/*.min.js",
  "prisma/seed.ts",
  "prisma/seed.js",
];

export const DEFAULT_RULES: Record<RuleId, RuleLevel> = {
  "currency-unit-mismatch": "error",
  "time-unit-mismatch": "warn",
  "timezone-trap": "warn",
  "missing-tenant-scope": "error",
};

const RuleLevelSchema = z.enum(["error", "warn", "info", "off"]);

export const ConfigFileSchema = z
  .object({
    tenantColumns: z.array(z.string().min(1)).optional(),
    exemptTables: z.array(z.string().min(1)).optional(),
    ignorePaths: z.array(z.string().min(1)).optional(),
    rules: z
      .object({
        "currency-unit-mismatch": RuleLevelSchema.optional(),
        "time-unit-mismatch": RuleLevelSchema.optional(),
        "timezone-trap": RuleLevelSchema.optional(),
        "missing-tenant-scope": RuleLevelSchema.optional(),
      })
      .strict()
      .optional(),
    strictUnique: z.boolean().optional(),
  })
  .strict();

export function getDefaultConfig(): InvariantsConfig {
  return {
    tenantColumns: [...DEFAULT_TENANT_COLUMNS],
    exemptTables: [],
    ignorePaths: [...DEFAULT_IGNORE_PATHS],
    rules: { ...DEFAULT_RULES },
    strictUnique: false,
  };
}

export function loadConfig(rootDir: string, explicitConfigPath?: string): InvariantsConfig {
  const defaults = getDefaultConfig();
  const configPath = explicitConfigPath
    ? path.resolve(explicitConfigPath)
    : path.join(rootDir, ".invariantsrc.json");

  if (!fs.existsSync(configPath)) {
    if (explicitConfigPath) {
      throw new Error(`Config file not found: ${configPath}`);
    }
    return defaults;
  }

  let raw: string;
  try {
    raw = fs.readFileSync(configPath, "utf8");
  } catch (err) {
    throw new Error(`Failed to read config file ${configPath}: ${(err as Error).message}`);
  }

  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch (err) {
    throw new Error(`Invalid JSON in ${configPath}: ${(err as Error).message}`);
  }

  const parsed = ConfigFileSchema.safeParse(json);
  if (!parsed.success) {
    const details = parsed.error.issues
      .map((i) => `${i.path.join(".") || "<root>"}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid config in ${configPath}: ${details}`);
  }

  const data = parsed.data;
  return {
    tenantColumns: data.tenantColumns
      ? Array.from(new Set([...data.tenantColumns]))
      : defaults.tenantColumns,
    exemptTables: data.exemptTables ?? defaults.exemptTables,
    ignorePaths: data.ignorePaths
      ? Array.from(new Set([...DEFAULT_IGNORE_PATHS.slice(0, 8), ...data.ignorePaths]))
      : defaults.ignorePaths,
    rules: {
      ...defaults.rules,
      ...(data.rules ?? {}),
    },
    strictUnique: data.strictUnique ?? defaults.strictUnique,
  };
}

export function resolveRuleSelection(
  config: InvariantsConfig,
  rulesArg?: string[] | string,
): Set<RuleId> {
  if (!rulesArg || (Array.isArray(rulesArg) && rulesArg.length === 0)) {
    const enabled = new Set<RuleId>();
    for (const id of ALL_RULE_IDS) {
      if (config.rules[id] !== "off") {
        enabled.add(id);
      }
    }
    return enabled;
  }

  const tokens = Array.isArray(rulesArg)
    ? rulesArg.flatMap((r) => r.split(","))
    : rulesArg.split(",");

  const selected = new Set<RuleId>();
  for (const raw of tokens) {
    const token = raw.trim().toLowerCase();
    if (!token) continue;
    const mapped = RULE_ALIASES[token];
    if (!mapped) {
      throw new Error(
        `Unknown rule "${raw.trim()}". Valid rules: ${ALL_RULE_IDS.join(", ")} (aliases: currency, time, timezone, tenant)`,
      );
    }
    selected.add(mapped);
  }

  return selected;
}
