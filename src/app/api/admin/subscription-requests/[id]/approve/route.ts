import { NextRequest, NextResponse } from "next/server";
import { normalizeCouponCode } from "@/lib/coupon-code";
import { prisma } from "@/lib/db";
import { toSnakeCase } from "@/lib/api-utils";
import { withSuperAdmin, logAuditEvent, getClientIp } from "@/lib/admin-api-utils";
import { checkSeatCeiling, seatCeilingError } from "@/lib/plan-downgrade";
import { readRate } from "@/lib/alacarte-server";
import { couponDiscount, resolvePlanPrice } from "@/lib/plan-pricing";
import { generateSubInvoiceNumber, voidUnpaidInvoices } from "@/lib/subscription-invoices";

const COUPON_EXHAUSTED = "COUPON_EXHAUSTED";
const ALREADY_REVIEWED = "ALREADY_REVIEWED";

export const POST = withSuperAdmin(async (req: NextRequest, ctx) => {
  const id = ctx.params?.id;
  if (!id) {
    return NextResponse.json({ error: "Missing request ID" }, { status: 400 });
  }

  const body = await req.json().catch(() => ({})) as {
    admin_notes?: string;
    /** When the coupon was switched off since the request: honour it or not. */
    coupon_decision?: "apply" | "drop";
  };
  const adminNotes = body.admin_notes || null;
  const couponDecision = body.coupon_decision === "apply" || body.coupon_decision === "drop" ? body.coupon_decision : null;

  const request = await prisma.subscriptionRequest.findUnique({
    where: { id },
  });

  if (!request) {
    return NextResponse.json({ error: "Subscription request not found" }, { status: 404 });
  }

  if (request.status !== "pending") {
    return NextResponse.json({ error: "Request has already been reviewed" }, { status: 400 });
  }

  // Look up the target plan with prices
  const plan = await prisma.plan.findUnique({
    where: { id: request.targetPlanId },
    include: { prices: true },
  });

  if (!plan) {
    return NextResponse.json({ error: "Target plan not found" }, { status: 400 });
  }

  // Re-checked at approval: the request passed this when it was filed, and the
  // business may have hired since. Approving anyway would put a paying customer
  // over a ceiling nothing else would ever bring them back under.
  const seatCheck = await checkSeatCeiling(request.tenantId, plan.id);
  if (seatCheck) {
    return NextResponse.json(seatCeilingError(seatCheck), { status: 409 });
  }

  // Resolve the price in the currency the request was quoted in, exactly as
  // the price list did: a row typed by hand, the rate, or the catalogue. Billing
  // the catalogue's dinars for an offer the customer was shown in euros is a
  // price nobody agreed to.
  const requestCurrency = request.currency || plan.currency;
  const rate = await readRate(requestCurrency);
  const resolved = resolvePlanPrice(plan, requestCurrency, rate);
  const monthlyPrice = resolved.monthly;
  const yearlyPrice = resolved.yearly;
  const resolvedCurrency = resolved.currency;

  // Calculate price based on billing cycle. Coupon redemption happens inside
  // the transaction below so a failed approval never consumes a use.
  const basePrice = request.billingCycle === "monthly" ? monthlyPrice : yearlyPrice;
  let price = basePrice;
  let discountAmount = 0;
  let couponId: string | null = null;

  // The request froze the coupon's terms and reserved a use when it was filed
  // (requests from before that only carry the code: see below). Expiry or the
  // use limit no longer matter here. The one thing that does is the admin
  // having switched the coupon off since: that is a decision to confirm, not
  // to guess.
  const frozen = request.couponDiscountType !== null && request.couponDiscountValue !== null;
  if (frozen) {
    const current = request.couponId
      ? await prisma.coupon.findUnique({ where: { id: request.couponId }, select: { isActive: true, updatedAt: true } })
      : null;
    if (!current?.isActive && !couponDecision) {
      return NextResponse.json(
        {
          error: "The coupon on this request has been disabled since it was filed",
          code: "COUPON_DISABLED",
          coupon_code: request.couponCode,
          disabled_at: current?.updatedAt ?? null,
        },
        { status: 409 }
      );
    }
    if (couponDecision !== "drop") {
      const discount = couponDiscount(
        {
          discountType: request.couponDiscountType!,
          discountValue: request.couponDiscountValue!,
          currency: request.couponCurrency ?? resolvedCurrency,
        },
        basePrice,
        resolvedCurrency,
        rate
      );
      discountAmount = discount ?? 0;
      price = basePrice - discountAmount;
      couponId = request.couponId;
    }
  }

  const now = new Date();
  const periodEnd = new Date(now);
  if (request.billingCycle === "monthly") {
    periodEnd.setMonth(periodEnd.getMonth() + 1);
  } else {
    periodEnd.setFullYear(periodEnd.getFullYear() + 1);
  }

  let result;
  try {
    result = await prisma.$transaction(async (tx) => {
      // Claimed while still pending: two approvals at once (a double click, two
      // admins) would otherwise both create a subscription and an invoice.
      const claimed = await tx.subscriptionRequest.updateMany({
        where: { id, status: "pending" },
        data: { status: "approved" },
      });
      if (claimed.count === 0) throw new Error(ALREADY_REVIEWED);
      // Billed without the coupon: the use reserved at request goes back.
      if (frozen && couponDecision === "drop" && request.couponId) {
        await tx.coupon.updateMany({
          where: { id: request.couponId, currentUses: { gt: 0 } },
          data: { currentUses: { decrement: 1 } },
        });
      }
      // A request from before the terms were frozen: redeemed now, atomically
      // — the conditional updateMany guard prevents concurrent approvals from
      // over-redeeming.
      if (!frozen && request.couponCode) {
        const coupon = await tx.coupon.findUnique({
          where: { code: normalizeCouponCode(request.couponCode) },
          include: {
            planRestrictions: true,
          },
        });

        if (coupon && coupon.isActive && (!coupon.expiresAt || coupon.expiresAt > new Date()) && (coupon.maxUses === null || coupon.currentUses < coupon.maxUses)) {
          // Check plan restrictions
          const hasRestrictions = coupon.planRestrictions.length > 0;
          const planAllowed = !hasRestrictions || coupon.planRestrictions.some((r) => r.planId === plan.id);

          // A fixed amount the billing currency cannot express is not applied:
          // subtracting dinars from euros is not a discount, it is noise.
          const discount = couponDiscount(coupon, basePrice, resolvedCurrency, rate);

          if (planAllowed && discount !== null) {
            // Increment coupon uses only while uses remain
            const redeemed = await tx.coupon.updateMany({
              where: {
                id: coupon.id,
                ...(coupon.maxUses !== null ? { currentUses: { lt: coupon.maxUses } } : {}),
              },
              data: { currentUses: { increment: 1 } },
            });

            if (redeemed.count === 0) {
              throw new Error(COUPON_EXHAUSTED);
            }

            discountAmount = discount;
            price = basePrice - discountAmount;
            couponId = coupon.id;
          }
        }
      }

      // Update the request
      const updatedRequest = await tx.subscriptionRequest.update({
        where: { id },
        data: {
          status: "approved",
          reviewedBy: ctx.adminId,
          reviewedAt: now,
          adminNotes,
        },
      });

      let subscription;

      if (request.requestType === "new") {
        // Supersede any prior active subscription so we never leave two active
        // rows for one tenant (current() would then pick one arbitrarily).
        // What the replaced row still owed is void.
        await voidUnpaidInvoices(tx, { tenantId: request.tenantId, status: "active" });
        await tx.subscription.updateMany({
          where: { tenantId: request.tenantId, status: "active" },
          data: { status: "cancelled", cancelledAt: now },
        });
        subscription = await tx.subscription.create({
          data: {
            tenantId: request.tenantId,
            planId: plan.id,
            status: "active",
            billingCycle: request.billingCycle,
            priceAtPurchase: price,
            currency: resolvedCurrency,
            couponId,
            discountAmount,
            currentPeriodStart: now,
            currentPeriodEnd: periodEnd,
            approvedAt: now,
            approvedBy: ctx.adminId,
          },
          include: { plan: true },
        });
      } else if (request.requestType === "upgrade" || request.requestType === "downgrade") {
        const activeSubscription = await tx.subscription.findFirst({
          where: { tenantId: request.tenantId, status: "active" },
          orderBy: { createdAt: "desc" },
        });

        if (activeSubscription) {
          // The plan and price change in place and a new invoice follows:
          // the old plan's unpaid invoice is no longer owed.
          await voidUnpaidInvoices(tx, { id: activeSubscription.id });
          subscription = await tx.subscription.update({
            where: { id: activeSubscription.id },
            data: {
              planId: plan.id,
              priceAtPurchase: price,
              discountAmount,
              couponId,
              currentPeriodStart: now,
              currentPeriodEnd: periodEnd,
              approvedAt: now,
              approvedBy: ctx.adminId,
            },
            include: { plan: true },
          });
        } else {
          // Fallback: create new subscription
          subscription = await tx.subscription.create({
            data: {
              tenantId: request.tenantId,
              planId: plan.id,
              status: "active",
              billingCycle: request.billingCycle,
              priceAtPurchase: price,
              currency: resolvedCurrency,
              couponId,
              discountAmount,
              currentPeriodStart: now,
              currentPeriodEnd: periodEnd,
              approvedAt: now,
              approvedBy: ctx.adminId,
            },
            include: { plan: true },
          });
        }
      } else if (request.requestType === "renewal") {
        const latestSubscription = await tx.subscription.findFirst({
          where: { tenantId: request.tenantId },
          orderBy: { createdAt: "desc" },
        });

        if (latestSubscription) {
          subscription = await tx.subscription.update({
            where: { id: latestSubscription.id },
            data: {
              status: "active",
              priceAtPurchase: price,
              discountAmount,
              couponId,
              currentPeriodStart: now,
              currentPeriodEnd: periodEnd,
              approvedAt: now,
              approvedBy: ctx.adminId,
            },
            include: { plan: true },
          });
        } else {
          subscription = await tx.subscription.create({
            data: {
              tenantId: request.tenantId,
              planId: plan.id,
              status: "active",
              billingCycle: request.billingCycle,
              priceAtPurchase: price,
              currency: resolvedCurrency,
              couponId,
              discountAmount,
              currentPeriodStart: now,
              currentPeriodEnd: periodEnd,
              approvedAt: now,
              approvedBy: ctx.adminId,
            },
            include: { plan: true },
          });
        }
      } else {
        throw new Error(`Unknown request type: ${request.requestType}`);
      }

      // Activate the tenant and clear any stale signup trial — otherwise a
      // lapsed trialEndsAt would later hijack the wall messaging after this
      // subscription ends (showing "trial ended" instead of "expired").
      await tx.tenant.update({
        where: { id: request.tenantId },
        data: { status: "active", trialEndsAt: null },
      });

      // Create subscription invoice — none when nothing is owed (a 100 %
      // coupon brings the price to 0).
      if (price > 0) await tx.subscriptionInvoice.create({
        data: {
          subscriptionId: subscription.id,
          invoiceNumber: generateSubInvoiceNumber(),
          tenantId: request.tenantId,
          amount: price,
          currency: resolvedCurrency,
          status: "unpaid",
          periodStart: now,
          periodEnd: periodEnd,
        },
      });

      return { ...updatedRequest, subscription };
    });
  } catch (error) {
    if (error instanceof Error && error.message === COUPON_EXHAUSTED) {
      return NextResponse.json({ error: "Coupon exhausted" }, { status: 409 });
    }
    if (error instanceof Error && error.message === ALREADY_REVIEWED) {
      return NextResponse.json({ error: "Request has already been reviewed" }, { status: 400 });
    }
    throw error;
  }

  await logAuditEvent({
    actorType: "platform_admin",
    actorId: ctx.adminId,
    action: "subscription_request.approve",
    targetType: "subscription_request",
    targetId: id,
    tenantId: request.tenantId,
    metadata: {
      planName: plan.name,
      price,
      discountAmount,
      requestType: request.requestType,
      billingCycle: request.billingCycle,
      ...(frozen ? { couponCode: request.couponCode, couponDecision: couponDecision ?? "apply" } : {}),
    },
    ipAddress: getClientIp(req),
  });

  return NextResponse.json(toSnakeCase(result));
});
