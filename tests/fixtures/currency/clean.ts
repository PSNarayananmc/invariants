// Clean currency cases (zero false positives)
declare const stripe: {
  paymentIntents: { create(arg: Record<string, unknown>): Promise<unknown> };
  charges: { create(arg: Record<string, unknown>): Promise<unknown> };
};
declare function toCents(dollars: number): number;
declare function calculateOrderCents(cart: unknown): number;

export async function cleanCurrencyCases(
  cart: unknown,
  priceDollars: number,
  totalCents: number,
  discountCents: number,
  amount: number,
  tax: number,
) {
  // 1. Minor units passed directly to Stripe
  const orderCents = calculateOrderCents(cart);
  await stripe.paymentIntents.create({
    amount: orderCents,
    currency: "usd",
  });

  // 2. Major units explicitly multiplied by 100
  await stripe.charges.create({
    amount: priceDollars * 100,
    currency: "usd",
  });

  // 3. Conversion helper wrapper
  const amountCents = toCents(priceDollars);

  // 4. Same-unit arithmetic
  const finalCents = totalCents - discountCents;

  // 5. Generic untyped names should never be guessed/flagged
  const grandTotal = amount + tax;
  const scaled = amount * 100;

  // 6. Explicit cents -> dollars division
  const displayDollars = totalCents / 100;

  return { amountCents, finalCents, grandTotal, scaled, displayDollars };
}
