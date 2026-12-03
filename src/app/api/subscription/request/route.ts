import { NextRequest, NextResponse } from "next/server";
import { normalizeCouponCode } from "@/lib/coupon-code";
import { prisma } from "@/lib/db";
import { toSnakeCase, withAuth } from "@/lib/api-utils";
import { validateBody, isValidationError } from "@/lib/validate";
import { subscriptionRequestSchema } from "@/lib/validations";
import { checkSeatCeiling, checkSeatCount, seatCeilingError } from "@/lib/plan-downgrade";
import { priceComposition, createComposedPlan, readRate } from "@/lib/alacarte-server";
import { couponValueIn, type CouponTerms } from "@/lib/plan-pricing";

const COUPON_TAKEN = "COUPON_TAKEN";

function couponInvalid() {
  return NextResponse.json({ error: "This coupon code is not valid", code: "COUPON_INVALID" }, { status: 400 });
}

/** A fixed amount must be expressible in the billing currency to mean anything. */
async function couponFits(coupon: CouponTerms, billingCurrency: string) {
  if (coupon.discountType === "percentage") return true;
  return couponValueIn(coupon, billingCurrency, await readRate(billingCurrency)) !== null;
}

export const POST = withAuth(async (req: NextRequest, ctx) => {
  // Only tenant admins can submit subscription requests
  if (ctx.session.role !== "admin") {
    return NextResponse.json(
      { error: "Forbidden: only tenant admins can submit subscription requests" },
      { status: 403 }
    );
  }

  // Require a verified email before a subscription can be requested. This is
  // where account ownership is confirmed (the trial itself starts unverified).
  const requester = await prisma.user.findUnique({
    where: { id: ctx.session.userId },
    select: { emailVerified: true },
  });
  if (!requester?.emailVerified) {
    return NextResponse.json(
      {
        error: "Please verify your email address before subscribing.",
        code: "EMAIL_NOT_VERIFIED",
      },
      { status: 403 }
    );
  }

  const body = await validateBody(req, subscriptionRequestSchema);
  if (isValidationError(body)) return body;
  const { plan_id, billing_cycle, coupon_code, request_type, currency, custom } = body;

  // A composed offer covers exactly the seats it was composed for, so that
  // figure is the ceiling to check against; a listed offer carries its own.
  const composition = custom
    ? { moduleKeys: custom.feature_keys, seats: custom.seats }
    : null;

  // A change the team does not fit into is refused here, where the person
  // asking still has the context to act on it — not silently at approval time,
  // days later, in a panel they cannot see.
  const seatCheck = composition
    ? await checkSeatCount(ctx.tenantId, composition.seats)
    : await checkSeatCeiling(ctx.tenantId, plan_id!);
  if (seatCheck) {
    return NextResponse.json(seatCeilingError(seatCheck), { status: 409 });
  }

  // Check for existing pending request
  const existingPending = await prisma.subscriptionRequest.findFirst({
    where: {
      tenantId: ctx.tenantId,
      status: "pending",
    },
  });

  if (existingPending) {
    return NextResponse.json(
      {
        error: "A pending subscription request already exists for this tenant",
        code: "PENDING_REQUEST_EXISTS",
      },
      { status: 409 }
    );
  }

  // A code that cannot apply is refused now, while the customer is on the
  // screen: stored as typed, it used to be dropped silently at approval and
  // the request billed at full price with nobody told. Checked before a
  // composed offer is minted, so a refusal leaves nothing behind.
  const couponCode = coupon_code ? normalizeCouponCode(coupon_code) : null;
  const coupon = couponCode
    ? await prisma.coupon.findUnique({ where: { code: couponCode }, include: { planRestrictions: true } })
    : null;
  if (couponCode) {
    const usable =
      coupon &&
      coupon.isActive &&
      (!coupon.expiresAt || coupon.expiresAt > new Date()) &&
      (coupon.maxUses === null || coupon.currentUses < coupon.maxUses) &&
      // A composed offer is a plan of its own: no restriction can name it.
      (coupon.planRestrictions.length === 0 ||
        (!composition && coupon.planRestrictions.some((r) => r.planId === plan_id)));
    if (!usable) return couponInvalid();
  }

  let targetPlanId: string;
  // The currency the offer was quoted in, or the offer's own when the page did
  // not say — never a currency assumed on the customer's behalf.
  let quotedCurrency: string;

  if (composition) {
    // Priced from the catalogue, never from the figure the page sent: the total
    // arrives from a screen the customer can edit.
    const priced = await priceComposition(composition, currency ?? undefined);
    if ("error" in priced) {
      return NextResponse.json(priced, { status: 400 });
    }
    if (coupon && !(await couponFits(coupon, priced.currency))) return couponInvalid();
    const plan = await createComposedPlan(
      ctx.tenantId,
      composition,
      priced.quote,
      priced.currency
    );
    targetPlanId = plan.id;
    quotedCurrency = priced.currency;
  } else {
    // Validate plan exists and is active
    const plan = await prisma.plan.findUnique({
      where: { id: plan_id! },
    });

    if (!plan || !plan.isActive) {
      return NextResponse.json(
        { error: "Plan not found or is not active" },
        { status: 400 }
      );
    }
    targetPlanId = plan.id;
    quotedCurrency = currency || plan.currency;
    if (coupon && !(await couponFits(coupon, quotedCurrency))) return couponInvalid();
  }

  // The coupon's terms are frozen on the request and one use is reserved now:
  // what the customer was promised on this screen is what the approval gives,
  // even if the code expires or runs out in between. A rejection gives the use
  // back.
  let request;
  try {
    request = await prisma.$transaction(async (tx) => {
      if (coupon) {
        const reserved = await tx.coupon.updateMany({
          where: {
            id: coupon.id,
            isActive: true,
            ...(coupon.maxUses !== null ? { currentUses: { lt: coupon.maxUses } } : {}),
          },
          data: { currentUses: { increment: 1 } },
        });
        if (reserved.count === 0) throw new Error(COUPON_TAKEN);
      }
      return tx.subscriptionRequest.create({
        data: {
          tenantId: ctx.tenantId,
          requestType: request_type,
          targetPlanId,
          billingCycle: billing_cycle,
          currency: quotedCurrency,
          couponCode,
          ...(coupon
            ? {
                couponId: coupon.id,
                couponDiscountType: coupon.discountType,
                couponDiscountValue: coupon.discountValue,
                couponCurrency: coupon.currency,
              }
            : {}),
        },
      });
    });
  } catch (error) {
    // The last use went to someone else between the check and now.
    if (error instanceof Error && error.message === COUPON_TAKEN) return couponInvalid();
    throw error;
  }

  return NextResponse.json(toSnakeCase(request), { status: 201 });
});
