// Intentionally buggy currency cases (should ALL be flagged)
declare const stripe: {
  paymentIntents: { create(arg: Record<string, unknown>): Promise<unknown> };
  charges: { create(arg: Record<string, unknown>): Promise<unknown> };
  prices: { create(arg: Record<string, unknown>): Promise<unknown> };
};
declare function calculateOrderCents(cart: unknown): number;

export async function badCurrencyCases(cart: unknown, priceDollars: number, totalCents: number, discountUsd: number) {
  // 1. Double conversion in Stripe paymentIntents.create
  const orderCents = calculateOrderCents(cart);
  await stripe.paymentIntents.create({
    amount: orderCents * 100,
    currency: "usd",
  });

  // 2. Dollars passed directly into Stripe charges.create
  await stripe.charges.create({
    amount: priceDollars,
    currency: "usd",
  });

  // 3. Double conversion assigned to *_cents variable
  const billedCents = totalCents * 100;

  // 4. Direct assignment of dollars to cents
  const amountCents = priceDollars;

  // 5. Comparing cents directly with dollars
  const isOver = totalCents > discountUsd;

  // 6. Double division of dollars back to dollars
  const refundDollars = priceDollars / 100;

  // 7. Double conversion in Stripe prices.create
  await stripe.prices.create({
    unit_amount: totalCents * 100,
    currency: "usd",
  });

  return { billedCents, amountCents, isOver, refundDollars };
}
