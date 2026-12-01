import { revalidateTag, unstable_cache } from "next/cache";
import { headers } from "next/headers";
import { prisma } from "@/lib/db";
import { toSnakeCase } from "@/lib/api-utils";
import { DEFAULT_BASIS } from "@/lib/alacarte";
import { readRate } from "@/lib/alacarte-server";
import { quoteCatalogue } from "@/lib/plan-pricing";
import { currencyForCountry } from "@/lib/currencies";
import type { PlansResponse } from "@/components/public/PlanCards";

/** Cache tag of the public catalogue; plan edits invalidate it. */
export const PUBLIC_PLANS_TAG = "public-plans";

/**
 * Called by the admin routes that change what the catalogue shows (offers,
 * modules, currency rates): the next visitor gets the new offers, not the
 * cached ones.
 */
export function invalidatePublicPlans() {
  revalidateTag(PUBLIC_PLANS_TAG, { expire: 0 });
}

/** Detect the visitor's country from CDN / proxy headers. */
export function detectCountry(headers: Headers): string | null {
  // Vercel
  const vercel = headers.get("x-vercel-ip-country");
  if (vercel) return vercel;
  // Cloudflare
  const cf = headers.get("cf-ipcountry");
  if (cf && cf !== "XX") return cf;
  // AWS CloudFront
  const awsCf = headers.get("cloudfront-viewer-country");
  if (awsCf) return awsCf;
  return null;
}

/**
 * The currency the visitor is quoted in: the one asked for, else the one of
 * the country the CDN places them in, else none (the catalogue as written).
 */
export function resolveVisitor(headers: Headers, requested?: string | null) {
  const country = detectCountry(headers);
  const detected = country ? currencyForCountry(country) : null;
  return { country, currency: requested || detected || null };
}

/** The public catalogue in one currency, shaped as /api/subscription/plans sends it. */
export async function loadPublicPlans(
  currency: string | null
): Promise<Omit<PlansResponse, "detected_country">> {
  // One rate per currency, or none — and none means the visitor is quoted the
  // catalogue as written rather than a figure nobody chose. Explicit
  // per-currency rows below still win: converting is the default, not a rule.
  const rate = await readRate(currency);

  const plans = await prisma.plan.findMany({
    where: { isActive: true },
    include: {
      features: { include: { feature: true } },
      prices: true,
      // The composer needs each offer's seat ceiling to say, honestly, when a
      // bundle covers the same choice for less — a cheaper bundle that would
      // not fit the team is not a better deal.
      quotas: true,
    },
    orderBy: { sortOrder: "asc" },
  });

  // One currency for the whole page — every offer in the visitor's, or every
  // offer in the catalogue's own. The same resolution the coupon check and the
  // approval use, so what is listed is what is billed.
  const quoted = quoteCatalogue(plans, currency, rate);

  const result = plans.map((plan, i) => {
    const snaked = toSnakeCase(plan) as Record<string, unknown>;

    // The currency the catalogue itself is written in, kept even when the
    // price below is resolved into the visitor's.
    snaked.base_currency = plan.currency;

    const resolved = quoted.prices[i];
    snaked.monthly_price = resolved.monthly;
    snaked.yearly_price = resolved.yearly;
    snaked.currency = resolved.currency;

    // The modules travel with the offers, in the same currency or not at all.
    // A module with no honest figure in it is listed without a price, which
    // keeps it off the composer rather than adding dinars to euros.
    const features = snaked.features as
      | { feature?: { unit_price?: number | null } }[]
      | undefined;
    for (const link of features ?? []) {
      if (link.feature?.unit_price != null) {
        link.feature.unit_price = quoted.convert(link.feature.unit_price);
      }
    }

    return snaked;
  });

  // Through JSON, so the pages get exactly what the API route sends (dates
  // and decimals as strings), and the cache stores plain data.
  return JSON.parse(
    JSON.stringify({
      plans: result,
      // In the offers' currency too, or absent when there is no honest figure.
      seat_price: quoted.convert(DEFAULT_BASIS.seatUnitPrice) ?? undefined,
      detected_currency: currency,
    })
  );
}

/**
 * The same catalogue for the server-rendered landing and pricing pages, kept
 * five minutes per currency: those pages render on every request (the CSP
 * nonce), and the offers should not cost a database round trip each time.
 * Plan edits drop it at once through PUBLIC_PLANS_TAG.
 */
const getCachedPublicPlans = unstable_cache(loadPublicPlans, ["public-plans-v1"], {
  revalidate: 300,
  tags: [PUBLIC_PLANS_TAG],
});

/**
 * The catalogue for the page being rendered, in the visitor's currency. Null
 * when it cannot be read: the page still renders, and the cards load in the
 * browser as they did before.
 */
export async function getPublicPlansForRequest(): Promise<PlansResponse | null> {
  // Outside the try: headers() is how Next learns the page is dynamic, and
  // that signal must reach it rather than be logged as a failure.
  const { country, currency } = resolveVisitor(await headers());
  try {
    const body = await getCachedPublicPlans(currency);
    return { ...body, detected_country: country };
  } catch (error) {
    console.error("[public-plans] Server render without plans:", error);
    return null;
  }
}
