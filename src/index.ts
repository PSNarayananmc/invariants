export { scanProject, shouldFail } from "./engine.js";
export type { ScanOptions } from "./engine.js";
export { loadConfig, getDefaultConfig, resolveRuleSelection, ALL_RULE_IDS, RULE_ALIASES } from "./config.js";
export { detectSchemas, parsePrismaSchema, parseDrizzleSchema, parseSqlSchema } from "./schema/index.js";
export { formatPretty } from "./formatters/pretty.js";
export { formatJson } from "./formatters/json.js";
export { formatSarif } from "./formatters/sarif.js";
export type {
  Finding,
  Rule,
  RuleId,
  RuleLevel,
  Severity,
  FailOn,
  OutputFormat,
  ScanResult,
  ScanSummary,
  SchemaInfo,
  TableSchema,
  InvariantsConfig,
} from "./types.js";
