import ts from "typescript";
import type { Finding, RuleId, ScanContext, Severity, SourceDocument } from "../types.js";

export function makeFinding(
  doc: SourceDocument,
  node: ts.Node,
  rule: RuleId,
  severity: Severity,
  message: string,
  hint: string,
): Finding {
  const pos = doc.sourceFile.getLineAndCharacterOfPosition(node.getStart(doc.sourceFile));
  const line = pos.line + 1;
  const column = pos.character + 1;
  const snippet = (doc.lines[pos.line] ?? "").trim();
  return {
    rule,
    severity,
    file: doc.relPath,
    line,
    column,
    message,
    hint,
    snippet,
  };
}

export function effectiveSeverity(ctx: ScanContext, rule: RuleId, fallback: Severity): Severity {
  const configured = ctx.config.rules[rule];
  if (configured === "error" || configured === "warn" || configured === "info") {
    return configured;
  }
  return fallback;
}

/**
 * Splits camelCase, PascalCase, snake_case, and kebab-case identifiers into lowercase tokens.
 */
export function splitIdentifierTokens(name: string): string[] {
  return name
    .replace(/([a-z0-9])([A-Z])/g, "$1_$2")
    .replace(/([A-Z]+)([A-Z][a-z])/g, "$1_$2")
    .split(/[_-]+/)
    .map((t) => t.toLowerCase())
    .filter(Boolean);
}

/**
 * Returns the rightmost identifier name from an identifier or property access expression.
 */
export function getExprName(expr: ts.Expression): string | null {
  if (ts.isParenthesizedExpression(expr)) {
    return getExprName(expr.expression);
  }
  if (ts.isAsExpression(expr) || ts.isTypeAssertionExpression(expr) || ts.isNonNullExpression(expr)) {
    return getExprName(expr.expression);
  }
  if (ts.isIdentifier(expr)) {
    return expr.text;
  }
  if (ts.isPropertyAccessExpression(expr)) {
    return expr.name.text;
  }
  return null;
}

export function getPropName(name: ts.PropertyName): string | null {
  if (ts.isIdentifier(name)) return name.text;
  if (ts.isStringLiteral(name) || ts.isNoSubstitutionTemplateLiteral(name)) return name.text;
  return null;
}

export function unwrapExpression(expr: ts.Expression): ts.Expression {
  let current = expr;
  while (
    ts.isParenthesizedExpression(current) ||
    ts.isAsExpression(current) ||
    ts.isNonNullExpression(current) ||
    ts.isTypeAssertionExpression(current)
  ) {
    current = current.expression;
  }
  return current;
}

export function getNumericLiteralValue(expr: ts.Expression): number | null {
  const unwrapped = unwrapExpression(expr);
  if (ts.isNumericLiteral(unwrapped)) {
    // Handle numeric separators like 60_000
    const cleaned = unwrapped.text.replace(/_/g, "");
    const value = Number(cleaned);
    return Number.isFinite(value) ? value : null;
  }
  return null;
}

export function getFullCallName(expr: ts.Expression): string | null {
  const parts: string[] = [];
  let current = unwrapExpression(expr);
  while (ts.isPropertyAccessExpression(current)) {
    parts.unshift(current.name.text);
    current = unwrapExpression(current.expression);
  }
  if (ts.isIdentifier(current)) {
    parts.unshift(current.text);
  }
  return parts.length > 0 ? parts.join(".") : null;
}
