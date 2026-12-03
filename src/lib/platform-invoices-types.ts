// The frozen content of an issued Probook invoice (lib/platform-invoices.ts),
// shared with the PDF drawn in the browser: types only, no imports.

export interface IssuedInvoiceData {
  /** "credit_note" for an avoir cancelling `cancels`; absent on invoices. */
  kind?: "invoice" | "credit_note";
  /** The invoice a credit note cancels. */
  cancels?: { legalNumber: string; issuedAt: string } | null;
  reason?: string | null;
  legalNumber: string;
  issuedAt: string;
  currency: string;
  seller: Record<string, string | null>;
  buyer: {
    name: string;
    legalForm: string | null;
    address: string | null;
    city: string | null;
    postalCode: string | null;
    country: string | null;
    email: string | null;
    fiscalProfile: string;
    siret: string | null;
    vatNumber: string | null;
    nis: string | null;
    art: string | null;
  };
  line: {
    planName: string;
    planNameTranslations: Record<string, string> | null;
    billingCycle: string;
    periodStart: string;
    periodEnd: string;
    /** Price before the coupon, in minor units, same basis as `amount`. */
    gross: number;
    discount: number;
    couponCode: string | null;
  };
  /** Minor units. */
  ht: number;
  vat: number;
  vatRate: number;
  vatExempt: boolean;
  vatExemptionMention: string | null;
  ttc: number;
  stampDuty: number;
  totalToPay: number;
  paymentMethod: string | null;
  paidAt: string | null;
  footerNote: string | null;
}
