import pc from "picocolors";
import type { Finding, ScanResult } from "../types.js";

function severityBadge(severity: Finding["severity"]): string {
  switch (severity) {
    case "error":
      return pc.bgRed(pc.white(pc.bold(" ERROR ")));
    case "warn":
      return pc.bgYellow(pc.black(pc.bold(" WARN  ")));
    default:
      return pc.bgBlue(pc.white(pc.bold(" INFO  ")));
  }
}

export function formatPretty(result: ScanResult): string {
  const lines: string[] = [];
  const { findings, summary } = result;

  if (findings.length === 0) {
    lines.push(
      `${pc.green(pc.bold("✔ No invariant violations found"))} ` +
        pc.dim(
          `(${summary.filesChecked} file${summary.filesChecked === 1 ? "" : "s"}` +
            `${summary.schemasDetected > 0 ? `, ${summary.tablesWithTenantScope} tenant-scoped table${summary.tablesWithTenantScope === 1 ? "" : "s"}` : ""}` +
            `${summary.suppressed > 0 ? `, ${summary.suppressed} suppressed` : ""}` +
            `, ${summary.durationMs}ms)`,
        ),
    );
    return lines.join("\n");
  }

  // Group by file for clean scanning
  const byFile = new Map<string, Finding[]>();
  for (const f of findings) {
    const list = byFile.get(f.file) ?? [];
    list.push(f);
    byFile.set(f.file, list);
  }

  for (const [file, fileFindings] of byFile.entries()) {
    lines.push("");
    lines.push(pc.underline(pc.bold(file)));
    for (const f of fileFindings) {
      const loc = pc.dim(`${f.line}:${f.column}`);
      lines.push(`  ${severityBadge(f.severity)} ${loc} ${pc.cyan(f.rule)}`);
      lines.push(`    ${f.message}`);
      if (f.snippet) {
        lines.push(`    ${pc.dim("│")} ${pc.gray(f.snippet)}`);
      }
      lines.push(`    ${pc.dim("→ Hint:")} ${pc.green(f.hint)}`);
    }
  }

  lines.push("");
  const parts: string[] = [];
  if (summary.errors > 0) {
    parts.push(pc.red(pc.bold(`${summary.errors} error${summary.errors === 1 ? "" : "s"}`)));
  }
  if (summary.warnings > 0) {
    parts.push(pc.yellow(pc.bold(`${summary.warnings} warning${summary.warnings === 1 ? "" : "s"}`)));
  }
  if (summary.infos > 0) {
    parts.push(pc.blue(`${summary.infos} info`));
  }

  const meta: string[] = [`${summary.filesChecked} file${summary.filesChecked === 1 ? "" : "s"}`];
  if (summary.schemasDetected > 0) {
    meta.push(
      `${summary.schemasDetected} schema${summary.schemasDetected === 1 ? "" : "s"} (${summary.tablesWithTenantScope} tenant-scoped)`,
    );
  }
  if (summary.suppressed > 0) {
    meta.push(`${summary.suppressed} suppressed`);
  }
  meta.push(`${summary.durationMs}ms`);

  lines.push(`${parts.join(", ")} ${pc.dim(`(${meta.join(" · ")})`)}`);
  return lines.join("\n");
}
