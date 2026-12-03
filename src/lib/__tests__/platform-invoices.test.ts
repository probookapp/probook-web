import { describe, it, expect } from "vitest";
import { splitVat, stampDutyMinor, missingSellerFields } from "../platform-invoices";

describe("platform invoices", () => {
  it("splits a VAT-inclusive price into HT and VAT", () => {
    // 16 000 DA TTC at 19 %: 13 445.38 HT + 2 554.62 VAT.
    expect(splitVat(1_600_000, { vatRate: 19, vatExempt: false, pricesIncludeVat: true })).toEqual({
      ht: 1_344_538,
      vat: 255_462,
      ttc: 1_600_000,
    });
  });

  it("adds VAT on top of a net price", () => {
    expect(splitVat(1_000_000, { vatRate: 19, vatExempt: false, pricesIncludeVat: false })).toEqual({
      ht: 1_000_000,
      vat: 190_000,
      ttc: 1_190_000,
    });
  });

  it("carries no VAT when exempt", () => {
    expect(splitVat(1_600_000, { vatRate: 19, vatExempt: true, pricesIncludeVat: true })).toEqual({
      ht: 1_600_000,
      vat: 0,
      ttc: 1_600_000,
    });
  });

  it("charges stamp duty only on a cash payment in dinars", () => {
    // 16 000 DA: 160 started hundreds at 1 DA = 160 DA.
    expect(stampDutyMinor(1_600_000, "DZD", "cash", true)).toBe(16_000);
    expect(stampDutyMinor(1_600_000, "DZD", "bank_transfer", true)).toBe(0);
    expect(stampDutyMinor(1_600_000, "EUR", "cash", true)).toBe(0);
    expect(stampDutyMinor(1_600_000, "DZD", "cash", false)).toBe(0);
  });

  it("lists the seller fields still missing", () => {
    expect(missingSellerFields(null)).toEqual(["companyName", "address", "nif", "rc", "nis"]);
    expect(missingSellerFields({ companyName: "Probook", address: "Alger", nif: "1", rc: " ", nis: "2" })).toEqual(["rc"]);
  });
});
