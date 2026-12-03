import type { Prisma } from "@/generated/prisma/client";
import { PAYING_SUBSCRIPTION, UNSETTLED_INVOICE_STATUSES } from "@/lib/subscription-invoices";

/**
 * Where a business stands commercially, derived from its subscriptions and
 * trial rather than stored. The `status` column cannot say it: "active" only
 * means "was activated once", so a business whose subscription was cancelled
 * months ago still read "Active", and nothing ever set "expired".
 *
 * - suspended: blocked by an admin (abuse); outranks everything else.
 * - paying: an active subscription that brings money in (see PAYING_SUBSCRIPTION).
 * - unpaid: an active paid subscription whose invoice is not settled yet.
 * - comp: an active subscription granted at no charge.
 * - trial: no active subscription, free trial still running.
 * - churned: no active subscription, trial over, subscribed at some point.
 * - trial_ended: no active subscription, trial over, never subscribed.
 */
export const TENANT_SITUATIONS = [
  "paying",
  "unpaid",
  "comp",
  "trial",
  "trial_ended",
  "churned",
  "suspended",
] as const;

export type TenantSituation = (typeof TENANT_SITUATIONS)[number];

export function isTenantSituation(value: unknown): value is TenantSituation {
  return typeof value === "string" && (TENANT_SITUATIONS as readonly string[]).includes(value);
}

const NOT_SUSPENDED: Prisma.TenantWhereInput = { status: { not: "suspended" } };
const NO_ACTIVE: Prisma.TenantWhereInput = { subscriptions: { none: { status: "active" } } };

/** The Prisma filter matching exactly the tenants `situationOf` puts in `situation`. */
export function situationWhere(situation: TenantSituation, now = new Date()): Prisma.TenantWhereInput {
  const trialOver: Prisma.TenantWhereInput = {
    OR: [{ trialEndsAt: null }, { trialEndsAt: { lte: now } }],
  };
  switch (situation) {
    case "suspended":
      return { status: "suspended" };
    case "paying":
      return { ...NOT_SUSPENDED, subscriptions: { some: { status: "active", ...PAYING_SUBSCRIPTION } } };
    case "unpaid":
      return {
        ...NOT_SUSPENDED,
        subscriptions: {
          some: {
            status: "active",
            priceAtPurchase: { gt: 0 },
            invoices: { some: { status: { in: [...UNSETTLED_INVOICE_STATUSES] } } },
          },
        },
      };
    case "comp":
      return { ...NOT_SUSPENDED, subscriptions: { some: { status: "active", priceAtPurchase: { lte: 0 } } } };
    case "trial":
      return { AND: [NOT_SUSPENDED, NO_ACTIVE, { trialEndsAt: { gt: now } }] };
    case "churned":
      return { AND: [NOT_SUSPENDED, NO_ACTIVE, trialOver, { subscriptions: { some: {} } }] };
    case "trial_ended":
      return { AND: [NOT_SUSPENDED, trialOver, { subscriptions: { none: {} } }] };
  }
}

export interface SituationInput {
  status: string;
  trialEndsAt: Date | null;
  subscriptionCount: number;
  /** The active subscription, if any, with whether it has an unsettled invoice. */
  active: { priceAtPurchase: number; hasUnsettledInvoice: boolean } | null;
}

export function situationOf(t: SituationInput, now = new Date()): TenantSituation {
  if (t.status === "suspended") return "suspended";
  if (t.active) {
    if (t.active.priceAtPurchase <= 0) return "comp";
    return t.active.hasUnsettledInvoice ? "unpaid" : "paying";
  }
  if (t.trialEndsAt && t.trialEndsAt > now) return "trial";
  return t.subscriptionCount > 0 ? "churned" : "trial_ended";
}
