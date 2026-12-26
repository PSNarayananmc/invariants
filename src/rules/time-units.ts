import ts from "typescript";
import type { Finding, Rule, ScanContext, SourceDocument } from "../types.js";
import {
  effectiveSeverity,
  getExprName,
  getFullCallName,
  getNumericLiteralValue,
  getPropName,
  makeFinding,
  splitIdentifierTokens,
  unwrapExpression,
} from "./helpers.js";

type TimeUnit = "ms" | "sec" | "min";

const MS_TOKENS = new Set(["ms", "millis", "millisecond", "milliseconds"]);
const SEC_TOKENS = new Set(["sec", "secs", "second", "seconds"]);
const MIN_TOKENS = new Set(["min", "mins", "minute", "minutes"]);

const CONVERSION_HELPERS = new Set([
  "ms",
  "toms",
  "toseconds",
  "tosec",
  "tominutes",
  "secondstoms",
  "sectoms",
  "minutestoms",
  "mintoms",
  "mstoseconds",
  "mstosec",
  "duration",
]);

function detectTimeUnit(name: string | null): TimeUnit | null {
  if (!name || name.length < 2) return null;
  const tokens = splitIdentifierTokens(name);
  if (tokens.length === 0) return null;

  const last = tokens[tokens.length - 1];
  if (MS_TOKENS.has(last)) return "ms";
  if (SEC_TOKENS.has(last)) return "sec";
  if (MIN_TOKENS.has(last)) return "min";

  // Explicitly support `_s` suffix on multi-token snake_case identifiers like `retry_delay_s`
  if (name.includes("_") && last === "s" && tokens.length >= 2) {
    return "sec";
  }

  // Skip conversion function names like `secondsToMs`
  if (tokens.includes("to")) return null;

  // Check earlier tokens only for unambiguous compound names (e.g. `ttlSecondsRemaining` -> skip? no, check `secTimeout`)
  for (const t of tokens) {
    if (MS_TOKENS.has(t)) return "ms";
    if (SEC_TOKENS.has(t)) return "sec";
    if (MIN_TOKENS.has(t)) return "min";
  }

  return null;
}

function isConversionWrapper(expr: ts.Expression): boolean {
  const unwrapped = unwrapExpression(expr);
  if (!ts.isCallExpression(unwrapped)) return false;
  const name = getExprName(unwrapped.expression)?.toLowerCase() ?? "";
  if (CONVERSION_HELPERS.has(name)) return true;
  if (name.includes("toms") || name.includes("tosec") || name.includes("tomin")) return true;
  return false;
}

function inferTimeUnit(expr: ts.Expression): TimeUnit | null {
  const unwrapped = unwrapExpression(expr);

  if (isConversionWrapper(unwrapped)) {
    return null;
  }

  if (ts.isBinaryExpression(unwrapped)) {
    const op = unwrapped.operatorToken.kind;
    if (op === ts.SyntaxKind.AsteriskToken) {
      const leftNum = getNumericLiteralValue(unwrapped.left);
      const rightNum = getNumericLiteralValue(unwrapped.right);
      const num = rightNum ?? leftNum;
      const other = rightNum !== null ? unwrapped.left : unwrapped.right;
      const otherUnit = inferTimeUnit(other);

      if (num === 1000 && otherUnit === "sec") return "ms";
      if ((num === 60000 || num === 60 * 1000) && otherUnit === "min") return "ms";
      if (num === 60 && otherUnit === "min") return "sec";

      // Handle `x * 60 * 1000`
      if (num === 1000 && ts.isBinaryExpression(unwrapExpression(other))) {
        const inner = unwrapExpression(other) as ts.BinaryExpression;
        if (inner.operatorToken.kind === ts.SyntaxKind.AsteriskToken) {
          const innerNum = getNumericLiteralValue(inner.right) ?? getNumericLiteralValue(inner.left);
          if (innerNum === 60) {
            return "ms";
          }
        }
      }
    }

    if (op === ts.SyntaxKind.SlashToken) {
      const rightNum = getNumericLiteralValue(unwrapped.right);
      const leftUnit = inferTimeUnit(unwrapped.left);
      if (rightNum === 1000 && leftUnit === "ms") return "sec";
      if (rightNum === 60000 && leftUnit === "ms") return "min";
      if (rightNum === 60 && leftUnit === "sec") return "min";
    }

    return null;
  }

  if (ts.isCallExpression(unwrapped)) {
    return detectTimeUnit(getExprName(unwrapped.expression));
  }

  return detectTimeUnit(getExprName(unwrapped));
}

function isDateNowCall(expr: ts.Expression): boolean {
  const unwrapped = unwrapExpression(expr);
  return ts.isCallExpression(unwrapped) && getFullCallName(unwrapped.expression) === "Date.now";
}

function formatExpectedHint(expected: TimeUnit, actual: TimeUnit, exprText: string): string {
  if (expected === "ms" && actual === "sec") {
    return `Multiply by 1000: \`${exprText} * 1000\`.`;
  }
  if (expected === "ms" && actual === "min") {
    return `Multiply by 60_000: \`${exprText} * 60_000\`.`;
  }
  if (expected === "sec" && actual === "ms") {
    return `Divide by 1000: \`Math.floor(${exprText} / 1000)\`.`;
  }
  if (expected === "sec" && actual === "min") {
    return `Multiply by 60: \`${exprText} * 60\`.`;
  }
  return `Convert "${exprText}" from ${actual} to ${expected} explicitly.`;
}

export const timeUnitsRule: Rule = {
  id: "time-unit-mismatch",
  shortAliases: ["time", "time-units"],
  description: "Detects seconds/minutes passed where milliseconds are expected (and vice versa).",
  defaultSeverity: "warn",

  check(doc: SourceDocument, ctx: ScanContext): Finding[] {
    const findings: Finding[] = [];
    const severity = effectiveSeverity(ctx, "time-unit-mismatch", "warn");

    function checkSink(
      node: ts.Node,
      sinkLabel: string,
      expected: TimeUnit,
      arg: ts.Expression,
    ): void {
      if (isConversionWrapper(arg)) return;
      const actual = inferTimeUnit(arg);
      if (actual && actual !== expected) {
        const exprText = arg.getText(doc.sourceFile);
        findings.push(
          makeFinding(
            doc,
            node,
            "time-unit-mismatch",
            severity,
            `Time unit mismatch: ${sinkLabel} expects ${expected}, but "${exprText}" appears to be in ${actual}.`,
            formatExpectedHint(expected, actual, exprText),
          ),
        );
      }
    }

    function visit(node: ts.Node): void {
      // 1. setTimeout(fn, delay) / setInterval(fn, delay) -> expects ms
      if (ts.isCallExpression(node)) {
        const fullName = getFullCallName(node.expression);
        if (
          fullName === "setTimeout" ||
          fullName === "setInterval" ||
          fullName === "globalThis.setTimeout" ||
          fullName === "globalThis.setInterval" ||
          fullName === "window.setTimeout" ||
          fullName === "window.setInterval"
        ) {
          if (node.arguments.length >= 2) {
            checkSink(node.arguments[1], `${fullName}()`, "ms", node.arguments[1]);
          }
        }

        // 2. Redis setex / setEx(key, ttlSeconds, value) -> expects sec
        if (
          fullName &&
          (fullName.endsWith(".setex") || fullName.endsWith(".setEx") || fullName.endsWith(".expire"))
        ) {
          if (node.arguments.length >= 2) {
            checkSink(node.arguments[1], `${fullName}()`, "sec", node.arguments[1]);
          }
        }

        // 3. Redis set(key, value, "EX", ttlSeconds) -> expects sec
        if (fullName && fullName.endsWith(".set") && node.arguments.length >= 4) {
          const modeArg = unwrapExpression(node.arguments[2]);
          if (ts.isStringLiteral(modeArg) && modeArg.text.toUpperCase() === "EX") {
            checkSink(node.arguments[3], "Redis EX", "sec", node.arguments[3]);
          }
        }
      }

      // 4. Date.now() + seconds / Date.now() - seconds
      if (ts.isBinaryExpression(node)) {
        const op = node.operatorToken.kind;
        if (op === ts.SyntaxKind.PlusToken || op === ts.SyntaxKind.MinusToken) {
          if (isDateNowCall(node.left)) {
            checkSink(node.right, "Date.now() arithmetic", "ms", node.right);
          } else if (isDateNowCall(node.right) && op === ts.SyntaxKind.PlusToken) {
            checkSink(node.left, "Date.now() arithmetic", "ms", node.left);
          } else {
            const leftUnit = inferTimeUnit(node.left);
            const rightUnit = inferTimeUnit(node.right);
            if (leftUnit && rightUnit && leftUnit !== rightUnit) {
              findings.push(
                makeFinding(
                  doc,
                  node,
                  "time-unit-mismatch",
                  severity,
                  `Time unit mismatch: combining ${leftUnit} ("${node.left.getText(doc.sourceFile)}") with ${rightUnit} ("${node.right.getText(doc.sourceFile)}").`,
                  `Convert both operands to the same unit before arithmetic.`,
                ),
              );
            }
          }
        } else if (
          op === ts.SyntaxKind.LessThanToken ||
          op === ts.SyntaxKind.LessThanEqualsToken ||
          op === ts.SyntaxKind.GreaterThanToken ||
          op === ts.SyntaxKind.GreaterThanEqualsToken ||
          op === ts.SyntaxKind.EqualsEqualsToken ||
          op === ts.SyntaxKind.EqualsEqualsEqualsToken
        ) {
          const leftUnit = inferTimeUnit(node.left);
          const rightUnit = inferTimeUnit(node.right);
          if (leftUnit && rightUnit && leftUnit !== rightUnit) {
            findings.push(
              makeFinding(
                doc,
                node,
                "time-unit-mismatch",
                severity,
                `Time unit mismatch: comparing ${leftUnit} ("${node.left.getText(doc.sourceFile)}") with ${rightUnit} ("${node.right.getText(doc.sourceFile)}").`,
                `Convert both sides to the same time unit before comparing.`,
              ),
            );
          }
        }
      }

      // 5. Property assignments: expiresIn (numeric -> sec), timeoutMs, delayMs, ttlSeconds, maxAgeSeconds
      if (ts.isPropertyAssignment(node)) {
        const propName = getPropName(node.name);
        if (propName === "expiresIn" || propName === "EX") {
          checkSink(node, `"${propName}"`, "sec", node.initializer);
        } else if (propName) {
          const targetUnit = detectTimeUnit(propName);
          if (targetUnit) {
            checkSink(node, `"${propName}"`, targetUnit, node.initializer);
          }
        }
      }

      // 6. Variable declarations: const timeoutMs = delaySec;
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        const targetUnit = detectTimeUnit(node.name.text);
        if (targetUnit) {
          checkSink(node, `"${node.name.text}"`, targetUnit, node.initializer);
        }
      }

      ts.forEachChild(node, visit);
    }

    visit(doc.sourceFile);
    return findings;
  },
};
