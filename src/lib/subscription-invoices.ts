import type { Prisma } from "@/generated/prisma/client";

/**
 * Subscription invoice statuses. "void" is an invoice that was never owed: its
 * subscription was cancelled, replaced or turned back into a trial before it
 * was paid. Left "unpaid", those rows kept counting as debts to chase on the
 * admin dashboard long after the subscription was gone.
 */
export const SUBSCRIPTION_INVOICE_STATUSES = ["unpaid", "paid", "refunded", "void"] as const;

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
 * A subscription that brings money in: not free, and with no invoice that is
 * still waiting to be paid or was voided unpaid. A complimentary grant (price
 * 0) or an invoice never settled is not revenue, so neither counts towards MRR,
 * paying customers, trial conversion or churn. Combine with a status filter.
 */
export const PAYING_SUBSCRIPTION: Prisma.SubscriptionWhereInput = {
  priceAtPurchase: { gt: 0 },
  invoices: { none: { status: { in: ["unpaid", "void"] } } },
};
