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

type CurrencyUnit = "minor" | "major";

const MINOR_TOKENS = new Set(["cents", "cent", "minor", "paise", "pence", "satoshis"]);
const MAJOR_TOKENS = new Set(["dollars", "dollar", "usd", "eur", "gbp", "inr"]);

const STRIPE_MINOR_UNIT_CALLS = [
  "paymentIntents.create",
  "paymentIntents.update",
  "charges.create",
  "prices.create",
  "refunds.create",
  "invoices.create",
  "invoiceItems.create",
  "checkout.sessions.create",
];

const STRIPE_MINOR_PROPS = new Set(["amount", "unit_amount", "unitAmount", "amount_refunded"]);

function detectCurrencyUnit(name: string | null): CurrencyUnit | null {
  if (!name) return null;
  // Avoid flagging generic names like `amount`, `price`, `total`, `value`
  if (name.length < 3) return null;
  const tokens = splitIdentifierTokens(name);
  if (tokens.length === 0) return null;

  // Prefer suffix / last tokens first for precision (e.g. `usdToCents` -> minor)
  const last = tokens[tokens.length - 1];
  if (MINOR_TOKENS.has(last)) return "minor";
  if (MAJOR_TOKENS.has(last)) return "major";

  // Check remaining tokens if there is no explicit "to" conversion name
  if (tokens.includes("to")) return null;

  let hasMinor = false;
  let hasMajor = false;
  for (const t of tokens) {
    if (MINOR_TOKENS.has(t)) hasMinor = true;
    if (MAJOR_TOKENS.has(t)) hasMajor = true;
  }

  // Ambiguous identifier mentioning both (e.g. `dollarsToCents`) -> ignore
  if (hasMinor && hasMajor) return null;
  if (hasMinor) return "minor";
  if (hasMajor) return "major";
  return null;
}

function isConversionBy100(expr: ts.Expression): {
  op: "*" | "/";
  inner: ts.Expression;
  innerUnit: CurrencyUnit | null;
} | null {
  const unwrapped = unwrapExpression(expr);
  if (!ts.isBinaryExpression(unwrapped)) return null;

  const opToken = unwrapped.operatorToken.kind;
  if (opToken !== ts.SyntaxKind.AsteriskToken && opToken !== ts.SyntaxKind.SlashToken) {
    return null;
  }

  const leftNum = getNumericLiteralValue(unwrapped.left);
  const rightNum = getNumericLiteralValue(unwrapped.right);

  if (rightNum === 100) {
    const inner = unwrapExpression(unwrapped.left);
    return {
      op: opToken === ts.SyntaxKind.AsteriskToken ? "*" : "/",
      inner,
      innerUnit: inferExprUnit(inner),
    };
  }

  if (opToken === ts.SyntaxKind.AsteriskToken && leftNum === 100) {
    const inner = unwrapExpression(unwrapped.right);
    return {
      op: "*",
      inner,
      innerUnit: inferExprUnit(inner),
    };
  }

  return null;
}

function inferExprUnit(expr: ts.Expression): CurrencyUnit | null {
  const unwrapped = unwrapExpression(expr);

  // Explicit `dollars * 100` -> minor, `cents / 100` -> major
  if (ts.isBinaryExpression(unwrapped)) {
    const op = unwrapped.operatorToken.kind;
    if (op === ts.SyntaxKind.AsteriskToken) {
      const rightNum = getNumericLiteralValue(unwrapped.right);
      const leftNum = getNumericLiteralValue(unwrapped.left);
      if (rightNum === 100 && inferExprUnit(unwrapped.left) === "major") return "minor";
      if (leftNum === 100 && inferExprUnit(unwrapped.right) === "major") return "minor";
    }
    if (op === ts.SyntaxKind.SlashToken) {
      const rightNum = getNumericLiteralValue(unwrapped.right);
      if (rightNum === 100 && inferExprUnit(unwrapped.left) === "minor") return "major";
    }
    return null;
  }

  // Call expression like calculateOrderCents(cart)
  if (ts.isCallExpression(unwrapped)) {
    const name = getExprName(unwrapped.expression);
    return detectCurrencyUnit(name);
  }

  // Identifier or property access like totalCents, order.price_cents
  return detectCurrencyUnit(getExprName(unwrapped));
}

function isStripeMinorCall(callName: string | null): boolean {
  if (!callName) return false;
  return STRIPE_MINOR_UNIT_CALLS.some((suffix) => callName.endsWith(suffix));
}

function hasConversionCall(expr: ts.Expression): boolean {
  const unwrapped = unwrapExpression(expr);
  if (!ts.isCallExpression(unwrapped)) return false;
  const name = getExprName(unwrapped.expression)?.toLowerCase() ?? "";
  return (
    name.includes("tocents") ||
    name.includes("todollars") ||
    name.includes("tominor") ||
    name.includes("tomajor") ||
    name.includes("round")
  );
}

export const currencyRule: Rule = {
  id: "currency-unit-mismatch",
  shortAliases: ["currency"],
  description: "Detects cents vs dollars mismatches and double-conversion (* 100) bugs.",
  defaultSeverity: "error",

  check(doc: SourceDocument, ctx: ScanContext): Finding[] {
    const findings: Finding[] = [];
    const severity = effectiveSeverity(ctx, "currency-unit-mismatch", "error");

    function checkTargetAssignment(
      node: ts.Node,
      targetName: string,
      valueExpr: ts.Expression,
      contextLabel?: string,
    ): void {
      const targetUnit = detectCurrencyUnit(targetName);
      if (!targetUnit) return;

      const conv = isConversionBy100(valueExpr);
      if (conv && conv.innerUnit === "minor" && conv.op === "*" && targetUnit === "minor") {
        findings.push(
          makeFinding(
            doc,
            node,
            "currency-unit-mismatch",
            severity,
            `Possible double conversion: "${conv.inner.getText(doc.sourceFile)}" is already in minor units (cents) and is multiplied by 100${contextLabel ? ` in ${contextLabel}` : ""}.`,
            `Remove \`* 100\` — pass \`${conv.inner.getText(doc.sourceFile)}\` directly as minor units.`,
          ),
        );
        return;
      }

      if (conv && conv.innerUnit === "major" && conv.op === "/" && targetUnit === "major") {
        findings.push(
          makeFinding(
            doc,
            node,
            "currency-unit-mismatch",
            severity,
            `Possible double division: "${conv.inner.getText(doc.sourceFile)}" is already in major units and is divided by 100.`,
            `Remove \`/ 100\` — pass \`${conv.inner.getText(doc.sourceFile)}\` directly as major units.`,
          ),
        );
        return;
      }

      const valueUnit = inferExprUnit(valueExpr);
      if (valueUnit && valueUnit !== targetUnit && !hasConversionCall(valueExpr)) {
        const expectedConv = targetUnit === "minor" ? "multiply by 100" : "divide by 100";
        findings.push(
          makeFinding(
            doc,
            node,
            "currency-unit-mismatch",
            severity,
            `Currency unit mismatch: assigning ${valueUnit}-unit expression "${valueExpr.getText(doc.sourceFile)}" to ${targetUnit}-unit "${targetName}".`,
            `Convert explicitly (${expectedConv}) or rename the identifier to match its unit.`,
          ),
        );
      }
    }

    function visitObjectForStripe(obj: ts.ObjectLiteralExpression, callName: string): void {
      for (const prop of obj.properties) {
        if (!ts.isPropertyAssignment(prop)) continue;
        const propName = getPropName(prop.name);
        if (!propName) continue;

        if (STRIPE_MINOR_PROPS.has(propName)) {
          const val = prop.initializer;
          const conv = isConversionBy100(val);
          if (conv && conv.innerUnit === "minor" && conv.op === "*") {
            findings.push(
              makeFinding(
                doc,
                prop,
                "currency-unit-mismatch",
                severity,
                `Double conversion in ${callName}: "${conv.inner.getText(doc.sourceFile)}" is already in cents/minor units and is multiplied by 100.`,
                `Stripe expects minor units (cents). Remove \`* 100\` and pass \`${conv.inner.getText(doc.sourceFile)}\` directly.`,
              ),
            );
            continue;
          }

          const valUnit = inferExprUnit(val);
          if (valUnit === "major" && !hasConversionCall(val)) {
            findings.push(
              makeFinding(
                doc,
                prop,
                "currency-unit-mismatch",
                severity,
                `Currency unit mismatch in ${callName}: "${val.getText(doc.sourceFile)}" appears to be in major units (dollars) but "${propName}" expects minor units (cents).`,
                `Convert to minor units explicitly: \`Math.round(${val.getText(doc.sourceFile)} * 100)\`.`,
              ),
            );
          }
        } else if (ts.isObjectLiteralExpression(prop.initializer)) {
          visitObjectForStripe(prop.initializer, callName);
        }
      }
    }

    function visit(node: ts.Node): void {
      // 1. Variable declarations: const amountCents = priceDollars;
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        checkTargetAssignment(node, node.name.text, node.initializer);
      }

      // 2. Object literal property assignments: { amountCents: totalCents * 100 }
      if (ts.isPropertyAssignment(node)) {
        const propName = getPropName(node.name);
        if (propName) {
          checkTargetAssignment(node, propName, node.initializer);
        }
      }

      // 3. Stripe-like API calls
      if (ts.isCallExpression(node)) {
        const callName = getFullCallName(node.expression);
        if (isStripeMinorCall(callName) && node.arguments.length >= 1) {
          const firstArg = unwrapExpression(node.arguments[0]);
          if (ts.isObjectLiteralExpression(firstArg)) {
            visitObjectForStripe(firstArg, callName!);
          }
        }
      }

      // 4. Direct assignments & comparisons/arithmetic between minor and major units
      if (ts.isBinaryExpression(node)) {
        const op = node.operatorToken.kind;
        if (op === ts.SyntaxKind.EqualsToken) {
          const targetName = getExprName(node.left);
          if (targetName) {
            checkTargetAssignment(node, targetName, node.right);
          }
        } else if (
          op === ts.SyntaxKind.PlusToken ||
          op === ts.SyntaxKind.MinusToken ||
          op === ts.SyntaxKind.EqualsEqualsToken ||
          op === ts.SyntaxKind.EqualsEqualsEqualsToken ||
          op === ts.SyntaxKind.ExclamationEqualsToken ||
          op === ts.SyntaxKind.ExclamationEqualsEqualsToken ||
          op === ts.SyntaxKind.LessThanToken ||
          op === ts.SyntaxKind.LessThanEqualsToken ||
          op === ts.SyntaxKind.GreaterThanToken ||
          op === ts.SyntaxKind.GreaterThanEqualsToken
        ) {
          const leftUnit = inferExprUnit(node.left);
          const rightUnit = inferExprUnit(node.right);
          if (leftUnit && rightUnit && leftUnit !== rightUnit) {
            findings.push(
              makeFinding(
                doc,
                node,
                "currency-unit-mismatch",
                severity,
                `Currency unit mismatch: combining ${leftUnit}-unit "${node.left.getText(doc.sourceFile)}" with ${rightUnit}-unit "${node.right.getText(doc.sourceFile)}" without conversion.`,
                `Convert both sides to the same unit (prefer integer minor units / cents) before comparing or adding.`,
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
