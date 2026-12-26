import path from "node:path";
import { loadConfig, resolveRuleSelection } from "./config.js";
import { ALL_RULES } from "./rules/index.js";
import { discoverCodeFiles, getGitDiffLines, loadSourceDocument } from "./scanner.js";
import { detectSchemas } from "./schema/index.js";
import { extractSuppressions, filterSuppressions } from "./suppressions.js";
import type { FailOn, Finding, ScanContext, ScanResult } from "./types.js";

export interface ScanOptions {
  targetPath?: string;
  configPath?: string;
  diffRef?: string;
  staged?: boolean;
  rules?: string[] | string;
}

export function scanProject(options: ScanOptions = {}): ScanResult {
  const startedAt = performance.now();
  const rootDir = path.resolve(options.targetPath ?? process.cwd());
  const config = loadConfig(rootDir, options.configPath);
  const enabledRules = resolveRuleSelection(config, options.rules);

  const diffLines =
    options.diffRef || options.staged
      ? getGitDiffLines(rootDir, { diffRef: options.diffRef, staged: options.staged })
      : null;

  const schema = detectSchemas(rootDir, config.ignorePaths, config.tenantColumns);
  const codeFiles = discoverCodeFiles(rootDir, config.ignorePaths);

  const ctx: ScanContext = {
    rootDir,
    config,
    schema,
    enabledRules,
    diffLines,
  };

  const allFindings: Finding[] = [];
  let suppressed = 0;
  let filesChecked = 0;

  for (const absPath of codeFiles) {
    const doc = loadSourceDocument(absPath, rootDir);

    // If diff/staged mode is enabled, skip untouched files completely
    let allowedLines: Set<number> | null = null;
    if (ctx.diffLines !== null) {
      allowedLines = ctx.diffLines.get(doc.relPath) ?? null;
      if (!allowedLines || allowedLines.size === 0) {
        continue;
      }
    }

    filesChecked += 1;

    const rawFindings: Finding[] = [];
    for (const rule of ALL_RULES) {
      if (!ctx.enabledRules.has(rule.id)) continue;
      rawFindings.push(...rule.check(doc, ctx));
    }

    // Filter to changed lines when diff/staged is active
    const scopedFindings = allowedLines
      ? rawFindings.filter((f) => allowedLines!.has(f.line))
      : rawFindings;

    const directives = extractSuppressions(doc.lines);
    const { kept, suppressedCount } = filterSuppressions(scopedFindings, directives);
    suppressed += suppressedCount;
    allFindings.push(...kept);
  }

  // Deterministic ordering: file -> line -> column -> rule
  allFindings.sort((a, b) => {
    if (a.file !== b.file) return a.file.localeCompare(b.file);
    if (a.line !== b.line) return a.line - b.line;
    if (a.column !== b.column) return a.column - b.column;
    return a.rule.localeCompare(b.rule);
  });

  let errors = 0;
  let warnings = 0;
  let infos = 0;
  for (const f of allFindings) {
    if (f.severity === "error") errors++;
    else if (f.severity === "warn") warnings++;
    else infos++;
  }

  const tablesWithTenantScope = new Set(
    schema.tables.filter((t) => t.tenantColumns.length > 0).map((t) => t.normalizedName),
  ).size;

  const durationMs = Math.max(0, Math.round(performance.now() - startedAt));

  return {
    findings: allFindings,
    summary: {
      filesChecked,
      schemasDetected: schema.schemaFiles.length,
      tablesWithTenantScope,
      errors,
      warnings,
      infos,
      suppressed,
      durationMs,
    },
    schema,
  };
}

export function shouldFail(result: ScanResult, failOn: FailOn): boolean {
  if (failOn === "none") return false;
  if (failOn === "error") return result.summary.errors > 0;
  return result.summary.errors > 0 || result.summary.warnings > 0;
}
