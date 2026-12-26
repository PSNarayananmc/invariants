import { RULE_ALIASES } from "./config.js";
import type { Finding, RuleId, SuppressionDirective } from "./types.js";

const DIRECTIVE_RE = /invariants-ignore(-next-line)?(?:\s*:\s*([^*\r\n]*))?/i;

function parseRuleList(raw?: string): { rules: Set<RuleId | "*">; reason?: string } {
  if (!raw || !raw.trim()) {
    return { rules: new Set<RuleId | "*">(["*"]) };
  }

  const cleaned = raw.trim();
  const rules = new Set<RuleId | "*">();

  // Split by comma or whitespace; stop collecting rule IDs once we hit a non-rule token (reason text).
  const tokens = cleaned.split(/[\s,]+/);
  let reasonStartIdx = -1;

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i].toLowerCase().replace(/^--?/, "");
    if (token === "*" || token === "all") {
      rules.add("*");
      continue;
    }
    const mapped = RULE_ALIASES[token];
    if (mapped) {
      rules.add(mapped);
    } else {
      reasonStartIdx = i;
      break;
    }
  }

  if (rules.size === 0) {
    // Comment had freeform text after colon -> suppress all with that reason
    return { rules: new Set<RuleId | "*">(["*"]), reason: cleaned };
  }

  const reason =
    reasonStartIdx >= 0 ? tokens.slice(reasonStartIdx).join(" ").trim() : undefined;

  return { rules, reason };
}

export function extractSuppressions(lines: string[]): SuppressionDirective[] {
  const directives: SuppressionDirective[] = [];

  for (let i = 0; i < lines.length; i++) {
    const lineText = lines[i];
    if (!lineText.includes("invariants-ignore")) continue;

    // Only honor directives that appear inside a comment (// or /*)
    const commentIdx = Math.min(
      lineText.indexOf("//") === -1 ? Infinity : lineText.indexOf("//"),
      lineText.indexOf("/*") === -1 ? Infinity : lineText.indexOf("/*"),
    );
    if (!Number.isFinite(commentIdx)) continue;

    const commentSlice = lineText.slice(commentIdx);
    const match = DIRECTIVE_RE.exec(commentSlice);
    if (!match) continue;

    const isNextLine = Boolean(match[1]);
    const { rules, reason } = parseRuleList(match[2]);

    directives.push({
      line: i + 1, // 1-based
      kind: isNextLine ? "next-line" : "same-line",
      rules,
      reason,
    });
  }

  return directives;
}

export function isSuppressed(
  finding: Finding,
  directives: SuppressionDirective[],
): boolean {
  for (const d of directives) {
    const targetsLine =
      d.kind === "same-line" ? d.line === finding.line : d.line + 1 === finding.line;
    if (!targetsLine) continue;
    if (d.rules.has("*") || d.rules.has(finding.rule)) {
      return true;
    }
  }
  return false;
}

export function filterSuppressions(
  findings: Finding[],
  directives: SuppressionDirective[],
): { kept: Finding[]; suppressedCount: number } {
  if (directives.length === 0) {
    return { kept: findings, suppressedCount: 0 };
  }

  const kept: Finding[] = [];
  let suppressedCount = 0;
  for (const finding of findings) {
    if (isSuppressed(finding, directives)) {
      suppressedCount++;
    } else {
      kept.push(finding);
    }
  }
  return { kept, suppressedCount };
}
