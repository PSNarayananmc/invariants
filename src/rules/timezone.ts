import ts from "typescript";
import type { Finding, Rule, ScanContext, SourceDocument } from "../types.js";
import { effectiveSeverity, getPropName, makeFinding, unwrapExpression } from "./helpers.js";

const DATE_ONLY_ISO_RE = /^\d{4}-\d{2}-\d{2}$/;

const LOCAL_DATE_METHODS = new Set([
  "getDate",
  "getDay",
  "getMonth",
  "getFullYear",
  "getHours",
  "setHours",
  "setDate",
]);

const LOCALE_FORMAT_METHODS = new Set([
  "toLocaleString",
  "toLocaleDateString",
  "toLocaleTimeString",
]);

function isServerFile(relPath: string): boolean {
  const normalized = relPath.toLowerCase();

  // Explicit frontend UI files outside API/server folders are skipped to avoid noisy browser formatting alerts
  const isReactComponentExt = normalized.endsWith(".tsx") || normalized.endsWith(".jsx");
  const serverPathPatterns = [
    /(?:^|\/)app\/api\//,
    /(?:^|\/)pages\/api\//,
    /(?:^|\/)src\/server\//,
    /(?:^|\/)server\//,
    /(?:^|\/)src\/api\//,
    /(?:^|\/)api\//,
    /(?:^|\/)routes\//,
    /(?:^|\/)controllers\//,
    /(?:^|\/)services\//,
    /(?:^|\/)jobs\//,
    /(?:^|\/)workers\//,
    /(?:^|\/)cron\//,
    /\.server\.[mc]?[jt]sx?$/,
    /(?:^|\/)route\.[mc]?[jt]s$/,
    /(?:^|\/)handler\.[mc]?[jt]s$/,
    /(?:^|\/)middleware\.[mc]?[jt]s$/,
  ];

  if (serverPathPatterns.some((re) => re.test(normalized))) {
    return true;
  }

  // Non-JSX files in fixtures/timezone are also analyzed if they look backend-ish,
  // but skip plain UI component directories.
  if (
    /(?:^|\/)(?:components|pages|views|ui)\//.test(normalized) ||
    isReactComponentExt
  ) {
    return false;
  }

  return true;
}

function isDateOnlyNewDate(expr: ts.Expression): string | null {
  const unwrapped = unwrapExpression(expr);
  if (!ts.isNewExpression(unwrapped)) return null;
  if (!ts.isIdentifier(unwrapped.expression) || unwrapped.expression.text !== "Date") {
    return null;
  }
  if (!unwrapped.arguments || unwrapped.arguments.length !== 1) return null;
  const arg = unwrapExpression(unwrapped.arguments[0]);
  if (
    (ts.isStringLiteral(arg) || ts.isNoSubstitutionTemplateLiteral(arg)) &&
    DATE_ONLY_ISO_RE.test(arg.text)
  ) {
    return arg.text;
  }
  return null;
}

function hasExplicitTimeZoneOption(args: ts.NodeArray<ts.Expression>): boolean {
  if (args.length < 2) return false;
  const optionsArg = unwrapExpression(args[1]);
  if (!ts.isObjectLiteralExpression(optionsArg)) return false;

  for (const prop of optionsArg.properties) {
    if (ts.isPropertyAssignment(prop) || ts.isShorthandPropertyAssignment(prop)) {
      const name = getPropName(prop.name);
      if (name === "timeZone") return true;
    }
  }
  return false;
}

export const timezoneRule: Rule = {
  id: "timezone-trap",
  shortAliases: ["timezone", "tz"],
  description: "Flags naive date-only ISO parsing and server-locale-dependent date formatting.",
  defaultSeverity: "warn",

  check(doc: SourceDocument, ctx: ScanContext): Finding[] {
    if (!isServerFile(doc.relPath)) {
      return [];
    }

    const findings: Finding[] = [];
    const severity = effectiveSeverity(ctx, "timezone-trap", "warn");

    // Track variables initialized via `new Date("YYYY-MM-DD")`
    const dateOnlyVars = new Map<string, string>();

    function collectDateVars(node: ts.Node): void {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        const literal = isDateOnlyNewDate(node.initializer);
        if (literal) {
          dateOnlyVars.set(node.name.text, literal);
        }
      }
      ts.forEachChild(node, collectDateVars);
    }

    collectDateVars(doc.sourceFile);

    function visit(node: ts.Node): void {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression)) {
        const methodName = node.expression.name.text;
        const receiver = unwrapExpression(node.expression.expression);

        // 1. .toLocaleString() / .toLocaleDateString() / .toLocaleTimeString() without explicit timeZone
        if (LOCALE_FORMAT_METHODS.has(methodName) && !hasExplicitTimeZoneOption(node.arguments)) {
          // Only flag if called on a Date-like expression (avoid flagging number.toLocaleString() unnecessarily)
          const receiverText = receiver.getText(doc.sourceFile);
          const isDateOnlyReceiver =
            (ts.isIdentifier(receiver) && dateOnlyVars.has(receiver.text)) ||
            isDateOnlyNewDate(receiver) !== null;
          const isDateCall =
            methodName !== "toLocaleString" ||
            isDateOnlyReceiver ||
            /date|time|created|updated|start|end|at$/i.test(receiverText) ||
            ts.isNewExpression(receiver);

          if (isDateCall) {
            findings.push(
              makeFinding(
                doc,
                node,
                "timezone-trap",
                severity,
                `${methodName}() called without an explicit timeZone option in server code — output depends on the host OS timezone.`,
                `Pass an explicit locale and timeZone, e.g. \`.${methodName}("en-US", { timeZone: "UTC" })\`, or return ISO UTC via \`.toISOString()\`.`,
              ),
            );
          }
        }

        // 2. new Date("YYYY-MM-DD").getDate() / varFromDateOnly.getDay()
        if (LOCAL_DATE_METHODS.has(methodName)) {
          const inlineDate = isDateOnlyNewDate(receiver);
          const varDate = ts.isIdentifier(receiver) ? dateOnlyVars.get(receiver.text) : undefined;
          const matchedLiteral = inlineDate ?? varDate;
          if (matchedLiteral) {
            const utcEquivalent = methodName.replace(/^get/, "getUTC").replace(/^set/, "setUTC");
            findings.push(
              makeFinding(
                doc,
                node,
                "timezone-trap",
                severity,
                `Naive date trap: \`new Date("${matchedLiteral}")\` parses as UTC midnight, but \`.${methodName}()\` reads in the server's local timezone (causes off-by-one-day bugs).`,
                `Use \`.${utcEquivalent}()\` instead of \`.${methodName}()\`, or parse with an explicit timezone library.`,
              ),
            );
          }
        }
      }

      ts.forEachChild(node, visit);
    }

    visit(doc.sourceFile);
    return findings;
  },
};
