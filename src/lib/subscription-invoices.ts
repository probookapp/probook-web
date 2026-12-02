import type { Prisma } from "@/generated/prisma/client";

/**
 * Subscription invoice statuses. "void" is an invoice that was never owed: its
 * subscription was cancelled, replaced or turned back into a trial before it
 * was paid. Left "unpaid", those rows kept counting as debts to chase on the
 * admin dashboard long after the subscription was gone.
 */
export const SUBSCRIPTION_INVOICE_STATUSES = ["unpaid", "paid", "refunded", "void"] as const;

/**
 * The day a payment was received, as the admin entered it (YYYY-MM-DD), or now.
 * A payment recorded late still lands in the month it was made, so the revenue
 * chart is right. Returns null for a date that is invalid or in the future.
 */
export function resolvePaidAt(input: unknown, now = new Date()): Date | null {
  if (input == null || input === "") return now;
  const d = new Date(String(input));
  if (Number.isNaN(d.getTime()) || d.getTime() > now.getTime()) return null;
  return d;
}

/** Collision-free subscription invoice number, shared by every route that bills. */
export function generateSubInvoiceNumber(): string {
  const rand = Math.floor(Math.random() * 9000 + 1000);
  return `SINV-${Date.now().toString(36).toUpperCase()}-${rand}`;
}

/** Void the still-unpaid invoices of the subscriptions matching `where`. */
export function voidUnpaidInvoices(
  tx: Prisma.TransactionClient,
  where: Prisma.SubscriptionWhereInput
) {
  return tx.subscriptionInvoice.updateMany({
    where: { status: "unpaid", subscription: where },
    data: { status: "void" },
  });
}

/**
 * Delete the invoices of the matching subscriptions that no money ever moved
 * on: still unpaid, or voided unpaid. For a subscription that turns out to be
 * complimentary, which should never have been billed at all.
 */
export function deleteUnsettledInvoices(
  tx: Prisma.TransactionClient,
  where: Prisma.SubscriptionWhereInput
) {
  return tx.subscriptionInvoice.deleteMany({
    where: { status: { in: [...UNSETTLED_INVOICE_STATUSES] }, subscription: where },
  });
}

/** Statuses of an invoice no money moved on; only those may be deleted. */
export const UNSETTLED_INVOICE_STATUSES = ["unpaid", "void"] as const;

/**
 * A subscription that brings money in: not free, and with no invoice that is
 * still waiting to be paid or was voided unpaid. A complimentary grant (price
 * 0) or an invoice never settled is not revenue, so neither counts towards MRR,
 * paying customers, trial conversion or churn. Combine with a status filter.
 */
export const PAYING_SUBSCRIPTION: Prisma.SubscriptionWhereInput = {
  priceAtPurchase: { gt: 0 },
  invoices: { none: { status: { in: [...UNSETTLED_INVOICE_STATUSES] } } },
};
