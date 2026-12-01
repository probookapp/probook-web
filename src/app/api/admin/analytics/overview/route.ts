import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { withPlatformAdmin } from "@/lib/admin-api-utils";
import { PAYING_SUBSCRIPTION } from "@/lib/subscription-invoices";

export const GET = withPlatformAdmin(async () => {
  const now = new Date();
  const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1);

  // Run all counts in parallel
  // "Soon" for the attention list: a week out.
  const inSevenDays = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);
  // Last month up to today's day, so signups on the 10th are not compared
  // with a whole month.
  const startOfLastMonth = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const sameDayLastMonth = new Date(
    now.getFullYear(),
    now.getMonth() - 1,
    Math.min(now.getDate(), new Date(now.getFullYear(), now.getMonth(), 0).getDate()),
    23, 59, 59, 999
  );

  const [
    totalTenants,
    activeTenants,
    pendingTenants,
    payingTenants,
    totalUsers,
    newSignupsThisMonth,
    activeSubscriptions,
    paidInvoices,
    subscriptionBreakdown,
    trialsRunning,
    trialsEndingSoon,
    trialsConverted,
    pendingRequests,
    unpaidInvoices,
    subscriptionsExpiringSoon,
    signupsLastMonthToDate,
    trialsConcluded,
    churnedLast30Days,
  ] = await Promise.all([
    prisma.tenant.count(),
    // "Active" is use, not the status column: a tenant whose subscription was
    // cancelled keeps status "active" (demo mode), so that column counted
    // every account that ever subscribed.
    prisma.tenant.count({ where: { lastActiveAt: { gte: thirtyDaysAgo } } }),
    prisma.tenant.count({ where: { status: "pending" } }),
    prisma.tenant.count({
      where: { subscriptions: { some: { status: "active", ...PAYING_SUBSCRIPTION } } },
    }),
    prisma.user.count(),
    prisma.tenant.count({
      where: { createdAt: { gte: startOfMonth } },
    }),
    // Only subscriptions that bring money in: a complimentary grant or one
    // whose invoice was never paid is not recurring revenue.
    prisma.subscription.findMany({
      where: { status: "active", ...PAYING_SUBSCRIPTION },
      select: {
        billingCycle: true,
        priceAtPurchase: true,
        currency: true,
      },
    }),
    prisma.subscriptionInvoice.groupBy({
      by: ["currency"],
      where: { status: "paid" },
      _sum: { amount: true },
    }),
    prisma.subscription.groupBy({
      by: ["status"],
      _count: { id: true },
    }),
    // Trial funnel: running now, ending within the week, and how many tenants
    // that started a trial ended up with a subscription.
    prisma.tenant.count({ where: { trialEndsAt: { gt: now } } }),
    prisma.tenant.count({ where: { trialEndsAt: { gt: now, lte: inSevenDays } } }),
    prisma.tenant.count({
      where: { trialStartedAt: { not: null }, subscriptions: { some: PAYING_SUBSCRIPTION } },
    }),
    // The three queues that need someone to act.
    prisma.subscriptionRequest.count({ where: { status: "pending" } }),
    prisma.subscriptionInvoice.count({ where: { status: "unpaid" } }),
    prisma.subscription.count({
      where: { status: "active", currentPeriodEnd: { gt: now, lte: inSevenDays } },
    }),
    prisma.tenant.count({
      where: { createdAt: { gte: startOfLastMonth, lte: sameDayLastMonth } },
    }),
    // Trials with an outcome: ended, or turned into a subscription early.
    prisma.tenant.count({
      where: {
        trialStartedAt: { not: null },
        OR: [{ trialEndsAt: { lte: now } }, { subscriptions: { some: PAYING_SUBSCRIPTION } }],
      },
    }),
    // Paying subscriptions lost in the last 30 days: cancelled, or expired
    // unrenewed. A row replaced by an upgrade is cancelled too, so a tenant
    // that still has an active subscription has not churned.
    prisma.subscription.count({
      where: {
        ...PAYING_SUBSCRIPTION,
        tenant: { subscriptions: { none: { status: "active" } } },
        OR: [
          { status: "cancelled", cancelledAt: { gte: thirtyDaysAgo } },
          { status: "expired", currentPeriodEnd: { gte: thirtyDaysAgo, lte: now } },
        ],
      },
    }),
  ]);

  // MRR per currency (mixed-currency amounts must never be summed into one
  // number): monthly subs contribute priceAtPurchase, yearly ones a twelfth.
  // Yearly totals are summed first and divided once, so three 16 000 DZD
  // yearly plans give 4 000,00 and not 3 999,99.
  const yearlyByCurrency: Record<string, number> = {};
  for (const sub of activeSubscriptions) {
    const yearly = sub.billingCycle === "monthly" ? sub.priceAtPurchase * 12 : sub.priceAtPurchase;
    yearlyByCurrency[sub.currency] = (yearlyByCurrency[sub.currency] || 0) + yearly;
  }
  const mrr = Object.entries(yearlyByCurrency)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([currency, amount]) => ({ currency, amount: Math.round(amount / 12) }));

  // Paid revenue per currency (centimes)
  const totalRevenue = paidInvoices
    .map((group) => ({
      currency: group.currency,
      amount: group._sum.amount || 0,
    }))
    .sort((a, b) => a.currency.localeCompare(b.currency));

  // Build subscription breakdown
  const breakdown: Record<string, number> = {
    active: 0,
    pending: 0,
    expired: 0,
    suspended: 0,
    cancelled: 0,
  };
  for (const group of subscriptionBreakdown) {
    breakdown[group.status] = group._count.id;
  }

  return NextResponse.json({
    total_tenants: totalTenants,
    active_tenants: activeTenants,
    pending_tenants: pendingTenants,
    // Tenants on an active subscription that is paid for (see PAYING_SUBSCRIPTION).
    paying_tenants: payingTenants,
    total_users: totalUsers,
    new_signups_this_month: newSignupsThisMonth,
    // Per-currency money figures: [{ currency: "DZD", amount: 1600000 }, ...]
    mrr,
    total_revenue: totalRevenue,
    subscription_breakdown: breakdown,
    trials_running: trialsRunning,
    trials_ending_soon: trialsEndingSoon,
    trials_converted: trialsConverted,
    // Share of trials with an outcome that became a subscription (0 to 1).
    trial_conversion_rate: trialsConcluded > 0 ? trialsConverted / trialsConcluded : null,
    new_signups_last_month_to_date: signupsLastMonthToDate,
    // Paying lost in 30 days over paying now plus lost (0 to 1).
    churn_rate_30d:
      activeSubscriptions.length + churnedLast30Days > 0
        ? churnedLast30Days / (activeSubscriptions.length + churnedLast30Days)
        : null,
    churned_last_30_days: churnedLast30Days,
    needs_attention: {
      pending_requests: pendingRequests,
      unpaid_invoices: unpaidInvoices,
      subscriptions_expiring_soon: subscriptionsExpiringSoon,
      trials_ending_soon: trialsEndingSoon,
    },
  });
});
