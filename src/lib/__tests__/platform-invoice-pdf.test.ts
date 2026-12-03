import { describe, it, expect } from "vitest";
import { renderPlatformDocument } from "../platform-invoice-pdf";
import type { IssuedInvoiceData } from "../platform-invoices-types";

const DATA: IssuedInvoiceData = {
  legalNumber: "PB-2026-0001",
  issuedAt: "2026-12-03T10:00:00.000Z",
  currency: "DZD",
  seller: { companyName: "Probook SARL", address: "1 rue", nif: "1", rc: "2", nis: "3", art: null, rib: null, bankName: null },
  buyer: {
    name: "Client", legalForm: null, address: null, city: null, postalCode: null, country: null, email: null,
    fiscalProfile: "DZ", siret: null, vatNumber: null, nis: null, art: null,
  },
  line: {
    planName: "Entreprise", planNameTranslations: null, billingCycle: "yearly",
    periodStart: "2026-12-03T00:00:00.000Z", periodEnd: "2027-12-03T00:00:00.000Z",
    gross: 1_600_000, discount: 0, couponCode: null,
  },
  ht: 1_344_538, vat: 255_462, vatRate: 19, vatExempt: false, vatExemptionMention: null,
  ttc: 1_600_000, stampDuty: 0, totalToPay: 1_600_000,
  paymentMethod: "bank_transfer", paidAt: "2026-12-03T00:00:00.000Z", footerNote: null,
};

describe("platform invoice PDF on the server", () => {
  // The e-mail attaches it: drawing it must work in Node, not only in a browser.
  it("renders an invoice and a credit note to PDF bytes", async () => {
    const invoice = await renderPlatformDocument(DATA);
    expect(invoice.subarray(0, 4).toString()).toBe("%PDF");
    const credit = await renderPlatformDocument({
      ...DATA,
      kind: "credit_note",
      legalNumber: "PB-AV-2026-0001",
      cancels: { legalNumber: "PB-2026-0001", issuedAt: DATA.issuedAt },
      reason: "Erreur de facturation",
    });
    expect(credit.subarray(0, 4).toString()).toBe("%PDF");
  }, 30_000);
});
