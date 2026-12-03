import type { Prisma } from "@/generated/prisma/client";
import { prisma } from "@/lib/db";
import { computeTimbreScale } from "@/lib/stamp-duty";
import { translatedName } from "@/lib/translated-name";
import { sendEmail } from "@/lib/email";
import type { IssuedInvoiceData } from "@/lib/platform-invoices-types";

export type { IssuedInvoiceData };

/**
 * Probook's own invoices to its customers.
 *
 * A subscription invoice starts as a payment request (status "unpaid", an
 * internal SINV- reference, deletable). It becomes a legal invoice when it is
 * issued — on payment — and from then on it is frozen:
 *
 *   - a legal number, continuous per year with no gap ("PB-2026-0001"),
 *     taken from a counter inside the issuing transaction;
 *   - the seller (Probook, from the admin "Facturation" page), the buyer (the
 *     business's own settings), the amounts, VAT and stamp duty, written once
 *     into `issuedData`. The PDF is drawn from that snapshot, never from
 *     today's settings, so it reads the same forever.
 *
 * An invoice cannot be issued while the seller's mandatory identity is
 * missing: an invoice without NIF and RC is not a valid invoice.
 */

type Tx = Prisma.TransactionClient;

/** What the law requires on the seller side before anything is issued. */
export const SELLER_REQUIRED = ["companyName", "address", "nif", "rc", "nis"] as const;

export async function getBillingSettings(db: Tx | typeof prisma = prisma) {
  return db.platformBillingSettings.findUnique({ where: { id: "default" } });
}

export function missingSellerFields(
  settings: Partial<Record<(typeof SELLER_REQUIRED)[number], string | null>> | null
): string[] {
  return SELLER_REQUIRED.filter((k) => !settings?.[k]?.trim());
}


/**
 * HT, VAT and TTC from the amount billed. When plan prices include VAT (the
 * default) the amount is the TTC; otherwise it is the HT and VAT is added.
 */
export function splitVat(
  amount: number,
  opts: { vatRate: number; vatExempt: boolean; pricesIncludeVat: boolean }
): { ht: number; vat: number; ttc: number } {
  if (opts.vatExempt || opts.vatRate <= 0) return { ht: amount, vat: 0, ttc: amount };
  const rate = opts.vatRate / 100;
  if (opts.pricesIncludeVat) {
    const ht = Math.round(amount / (1 + rate));
    return { ht, vat: amount - ht, ttc: amount };
  }
  const vat = Math.round(amount * rate);
  return { ht: amount, vat, ttc: amount + vat };
}

/** Droit de timbre on a cash settlement, in minor units (the scale is in DA). */
export function stampDutyMinor(ttcMinor: number, currency: string, paymentMethod: string | null, enabled: boolean): number {
  if (!enabled || paymentMethod !== "cash" || currency !== "DZD") return 0;
  return Math.round(computeTimbreScale(ttcMinor / 100) * 100);
}

export type IssueResult =
  | { issued: true; legalNumber: string; alreadyIssued?: boolean }
  | { issued: false; reason: "not_paid" | "seller_incomplete" | "not_found"; missing?: string[] };

/**
 * Issue a paid invoice: legal number + frozen snapshot, in the caller's
 * transaction. Idempotent — an issued invoice is returned as is.
 */
export async function issueSubscriptionInvoice(tx: Tx, invoiceId: string): Promise<IssueResult> {
  const invoice = await tx.subscriptionInvoice.findUnique({
    where: { id: invoiceId },
    include: {
      subscription: {
        include: {
          plan: { select: { name: true, nameTranslations: true } },
          coupon: { select: { code: true } },
          tenant: { include: { companySettings: true } },
        },
      },
    },
  });
  if (!invoice) return { issued: false, reason: "not_found" };
  if (invoice.legalNumber) return { issued: true, legalNumber: invoice.legalNumber, alreadyIssued: true };
  if (invoice.status !== "paid") return { issued: false, reason: "not_paid" };

  const settings = await getBillingSettings(tx);
  const missing = missingSellerFields(settings);
  if (!settings || missing.length > 0) return { issued: false, reason: "seller_incomplete", missing };

  const issuedAt = new Date();
  const year = issuedAt.getUTCFullYear();
  const counter = await tx.platformInvoiceCounter.upsert({
    where: { year },
    create: { year, last: 1 },
    update: { last: { increment: 1 } },
  });
  const legalNumber = `${settings.invoicePrefix || "PB"}-${year}-${String(counter.last).padStart(4, "0")}`;

  const sub = invoice.subscription;
  const company = sub.tenant.companySettings;
  const { ht, vat, ttc } = splitVat(invoice.amount, settings);
  const stampDuty = stampDutyMinor(ttc, invoice.currency, invoice.paymentMethod, settings.stampDutyOnCash);
  const data: IssuedInvoiceData = {
    legalNumber,
    issuedAt: issuedAt.toISOString(),
    currency: invoice.currency,
    seller: {
      companyName: settings.companyName,
      legalForm: settings.legalForm,
      capital: settings.capital,
      address: settings.address,
      city: settings.city,
      postalCode: settings.postalCode,
      country: settings.country,
      phone: settings.phone,
      email: settings.email,
      nif: settings.nif,
      rc: settings.rc,
      nis: settings.nis,
      art: settings.art,
      bankName: settings.bankName,
      rib: settings.rib,
    },
    buyer: {
      name: company?.companyName || sub.tenant.name,
      legalForm: company?.legalForm ?? null,
      address: company?.address ?? null,
      city: company?.city ?? null,
      postalCode: company?.postalCode ?? null,
      country: company?.country ?? null,
      email: company?.email ?? null,
      fiscalProfile: company?.fiscalProfile ?? "DZ",
      siret: company?.siret ?? null,
      vatNumber: company?.vatNumber ?? null,
      nis: company?.nis ?? null,
      art: company?.art ?? null,
    },
    line: {
      planName: translatedName(sub.plan.name, sub.plan.nameTranslations as Record<string, string> | null, "fr"),
      planNameTranslations: (sub.plan.nameTranslations as Record<string, string> | null) ?? null,
      billingCycle: sub.billingCycle,
      periodStart: invoice.periodStart.toISOString(),
      periodEnd: invoice.periodEnd.toISOString(),
      gross: invoice.amount + (sub.discountAmount > 0 ? sub.discountAmount : 0),
      discount: sub.discountAmount > 0 ? sub.discountAmount : 0,
      couponCode: sub.coupon?.code ?? null,
    },
    ht,
    vat,
    vatRate: settings.vatExempt ? 0 : settings.vatRate,
    vatExempt: settings.vatExempt,
    vatExemptionMention: settings.vatExempt ? settings.vatExemptionMention : null,
    ttc,
    stampDuty,
    totalToPay: ttc + stampDuty,
    paymentMethod: invoice.paymentMethod,
    paidAt: invoice.paidAt?.toISOString() ?? null,
    footerNote: settings.footerNote,
  };

  await tx.subscriptionInvoice.update({
    where: { id: invoice.id },
    data: { legalNumber, issuedAt, issuedData: data as unknown as Prisma.InputJsonValue },
  });
  return { issued: true, legalNumber };
}

/**
 * Tell the business its invoice is ready, after the issuing transaction has
 * committed. Best effort: a mail failure never undoes an issued invoice.
 */
export async function notifyInvoiceIssued(invoiceId: string): Promise<boolean> {
  try {
    const invoice = await prisma.subscriptionInvoice.findUnique({
      where: { id: invoiceId },
      select: { legalNumber: true, tenantId: true },
    });
    if (!invoice?.legalNumber) return false;
    const tenant = await prisma.tenant.findUnique({
      where: { id: invoice.tenantId },
      select: { ownerUserId: true, companySettings: { select: { email: true } } },
    });
    const owner = tenant?.ownerUserId
      ? await prisma.user.findUnique({ where: { id: tenant.ownerUserId }, select: { email: true } })
      : null;
    const to = owner?.email || tenant?.companySettings?.email;
    if (!to) return false;
    const url = `${process.env.NEXT_PUBLIC_APP_URL ?? ""}/fr/settings#probook-invoices`;
    await sendEmail({
      to,
      subject: `Votre facture Probook ${invoice.legalNumber}`,
      html: `<p>Bonjour,</p>
<p>Votre facture <strong>${invoice.legalNumber}</strong> pour votre abonnement Probook est disponible.</p>
<p>Vous pouvez la télécharger depuis vos réglages : <a href="${url}">Mes factures Probook</a>.</p>
<p>Merci de votre confiance,<br/>L'équipe Probook</p>`,
    });
    return true;
  } catch (error) {
    console.error("Invoice notification failed:", error);
    return false;
  }
}

/**
 * Issue an invoice that just became paid, in its own transaction, and tell
 * the business. Returns why it was not issued (seller identity incomplete)
 * so the admin screen can say so; the payment itself stands either way.
 */
export async function issueIfPossible(
  invoiceId: string,
  opts: { sendEmail?: boolean } = {}
): Promise<IssueResult & { emailed?: boolean }> {
  const result = await prisma.$transaction((tx) => issueSubscriptionInvoice(tx, invoiceId));
  if (!result.issued || result.alreadyIssued) return result;
  // E-mailing is a choice: per invoice when the admin said, else the default
  // set on the billing page. It can be sent later from the invoice's menu.
  const send = opts.sendEmail ?? (await getBillingSettings())?.emailInvoices ?? true;
  return { ...result, emailed: send ? await notifyInvoiceIssued(invoiceId) : false };
}
