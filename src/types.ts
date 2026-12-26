import type ts from "typescript";

export type RuleId =
  | "currency-unit-mismatch"
  | "time-unit-mismatch"
  | "timezone-trap"
  | "missing-tenant-scope";

export type Severity = "error" | "warn" | "info";
export type RuleLevel = Severity | "off";
export type FailOn = "error" | "warn" | "none";
export type OutputFormat = "pretty" | "json" | "sarif";

export interface Finding {
  rule: RuleId;
  severity: Severity;
  file: string;
  line: number;
  column: number;
  message: string;
  hint: string;
  snippet: string;
}

export interface TableSchema {
  /** Original model/table name (e.g. Invoice, invoices) */
  name: string;
  /** Lowercase normalized lookup key (e.g. invoice, invoices) */
  normalizedName: string;
  /** Source schema type */
  source: "prisma" | "drizzle" | "sql";
  /** Schema file path */
  file: string;
  /** Detected tenant columns present on this table/model */
  tenantColumns: string[];
  /** All column/field names found */
  columns: string[];
}

export interface SchemaInfo {
  tables: TableSchema[];
  /** Map from normalized name (including snake/camel/singular/plural hints) to TableSchema */
  byName: Map<string, TableSchema>;
  /** All unique tenant column names discovered across schemas */
  discoveredTenantColumns: string[];
  /** Schema files parsed */
  schemaFiles: string[];
}

export interface InvariantsConfig {
  tenantColumns: string[];
  exemptTables: string[];
  ignorePaths: string[];
  rules: Record<RuleId, RuleLevel>;
  /** Optional: warn on findUnique/update/delete by PK without tenant column */
  strictUnique: boolean;
}

export interface SourceDocument {
  /** Absolute file path */
  absPath: string;
  /** Path relative to scan root using POSIX separators */
  relPath: string;
  /** Full file text */
  text: string;
  /** Split lines for snippet/suppression lookup */
  lines: string[];
  /** Parsed TypeScript AST */
  sourceFile: ts.SourceFile;
}

export interface ScanContext {
  rootDir: string;
  config: InvariantsConfig;
  schema: SchemaInfo;
  /** Optional set of enabled rules */
  enabledRules: Set<RuleId>;
  /** Map from POSIX relPath to set of changed 1-based line numbers (when diff/staged active) */
  diffLines: Map<string, Set<number>> | null;
}

export interface Rule {
  id: RuleId;
  shortAliases: string[];
  description: string;
  defaultSeverity: Severity;
  check(doc: SourceDocument, ctx: ScanContext): Finding[];
}

export interface ScanSummary {
  filesChecked: number;
  schemasDetected: number;
  tablesWithTenantScope: number;
  errors: number;
  warnings: number;
  infos: number;
  suppressed: number;
  durationMs: number;
}

export interface ScanResult {
  findings: Finding[];
  summary: ScanSummary;
  schema: SchemaInfo;
}

export interface SuppressionDirective {
  line: number;
  kind: "same-line" | "next-line";
  rules: Set<RuleId | "*">;
  reason?: string;
}
