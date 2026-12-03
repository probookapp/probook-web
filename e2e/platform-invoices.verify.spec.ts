import { test, expect } from "@playwright/test";
import { signUp } from "./helpers";
import { apiGet } from "./api-helpers";
import { setupPlatformAdmin, adminGet, adminPost, adminPut, createTestPlan } from "./admin-helpers";

/**
 * Probook's invoices to its customers: a paid subscription invoice becomes a
 * legal one — numbered per year, frozen, listed for the business — once the
 * seller identity is complete; before that the payment stands, unissued.
 *
 * The billing settings are one shared row on the test database: this sets
 * them to a known state and leaves them complete.
 */

type AnyRecord = Record<string, unknown>;

const SELLER = {
  company_name: "Probook SARL",
  legal_form: "SARL",
  address: "1 rue de test",
  city: "Alger",
  country: "Algérie",
  nif: "000016001234567",
  rc: "16/00-1234567B21",
  nis: "000116012345678",
  art: "16012345678",
  rib: "00799999000123456789",
  vat_rate: 19,
  prices_include_vat: true,
  vat_exempt: false,
  stamp_duty_on_cash: true,
  invoice_prefix: "PB",
};

test("a paid invoice is issued once the seller identity is complete, then frozen", async ({ page }) => {
  const { company } = await signUp(page);
  await setupPlatformAdmin(page);
  const tenants = (await adminGet(page, `/api/admin/tenants?search=${encodeURIComponent(company)}`)).body as unknown as AnyRecord[];
  const tenant = tenants.find((t) => t.name === company)!;
  const plan = await createTestPlan(page, {
    slug: `inv-plan-${Date.now()}`,
    name: `Invoice Plan ${Date.now()}`,
    monthly_price: 200_000,
    yearly_price: 1_600_000,
    currency: "DZD",
  });
  const sub = await adminPost(page, "/api/admin/subscriptions", {
    tenant_id: tenant.id,
    plan_id: plan.body.id,
    billing_cycle: "yearly",
  });
  expect(sub.status).toBe(201);

  // Seller incomplete: the payment is recorded, no invoice issued.
  await adminPut(page, "/api/admin/billing-settings", { ...SELLER, nif: "" });
  const settings = (await adminGet(page, "/api/admin/billing-settings")).body as AnyRecord;
  expect(settings.missing).toContain("nif");
  const paid = await adminPost(page, "/api/admin/subscription-invoices", {
    subscription_id: sub.body.id,
    amount: 1_600_000,
    status: "paid",
    payment_method: "cash",
  });
  expect(paid.status).toBe(201);
  expect(paid.body.legal_number ?? null).toBeNull();
  expect((paid.body.issue as AnyRecord).reason).toBe("seller_incomplete");

  // Complete it, then issue: a continuous yearly number and a frozen snapshot.
  await adminPut(page, "/api/admin/billing-settings", SELLER);
  // Issued without the e-mail: the admin chose not to send it…
  const issued = await adminPost(page, `/api/admin/subscription-invoices/${paid.body.id}/issue`, { send_email: false });
  expect(issued.status).toBe(200);
  expect((issued.body.issue as AnyRecord).emailed).toBe(false);
  // …and sends it later from the invoice's menu.
  const sent = await adminPost(page, `/api/admin/subscription-invoices/${paid.body.id}/send`);
  expect(sent.status).toBe(200);
  const legal = String(issued.body.legal_number);
  expect(legal).toMatch(new RegExp(`^PB-${new Date().getUTCFullYear()}-\\d{4,}$`));
  const data = issued.body.issued_data as AnyRecord;
  expect((data.seller as AnyRecord).nif).toBe(SELLER.nif);
  expect(data.ttc).toBe(1_600_000);
  expect(data.ht).toBe(1_344_538);
  // Cash: stamp duty on top.
  expect(data.stamp_duty).toBe(16_000);
  expect(data.total_to_pay).toBe(1_616_000);

  // Issued is final: no edit, no delete, only a refund.
  const edit = await adminPut(page, `/api/admin/subscription-invoices/${paid.body.id}`, { amount: 1 });
  expect(edit.status).toBe(409);
  // Changing the settings later does not change the issued invoice.
  await adminPut(page, "/api/admin/billing-settings", { ...SELLER, company_name: "Autre nom" });
  const again = (await adminGet(page, `/api/admin/subscription-invoices/${paid.body.id}`)).body as AnyRecord;
  expect(((again.issued_data as AnyRecord).seller as AnyRecord).company_name).toBe("Probook SARL");
  await adminPut(page, "/api/admin/billing-settings", SELLER);

  // The business sees it in its settings and downloads the PDF.
  const mine = (await apiGet(page, "/api/subscription/invoices")).body as unknown as AnyRecord[];
  expect(mine.map((i) => i.legal_number)).toContain(legal);
  await page.goto("/fr/settings");
  const row = page.locator("#probook-invoices li", { hasText: legal });
  await expect(row).toBeVisible({ timeout: 30_000 });
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    row.getByRole("button", { name: "Télécharger" }).click(),
  ]);
  expect(download.suggestedFilename()).toBe(`Facture-${legal}.pdf`);

  // A second paid invoice takes the next number.
  const next = await adminPost(page, "/api/admin/subscription-invoices", {
    subscription_id: sub.body.id,
    amount: 1_600_000,
    status: "paid",
    payment_method: "bank_transfer",
    send_email: true,
  });
  expect((next.body.issue as AnyRecord).emailed).toBe(true);
  const n1 = Number(legal.split("-").pop());
  const n2 = Number(String(next.body.legal_number).split("-").pop());
  expect(n2).toBeGreaterThan(n1);

  const request = await adminPost(page, "/api/admin/subscription-invoices", { subscription_id: sub.body.id, amount: 1 });
  expect((await adminPost(page, `/api/admin/subscription-invoices/${request.body.id}/send`)).status).toBe(409);

  // Refunding an issued invoice cancels it with a credit note: its own
  // number, naming the invoice, listed for the business. Once only.
  const refund = await adminPut(page, `/api/admin/subscription-invoices/${next.body.id}`, {
    status: "refunded",
    reason: "Erreur de facturation",
    send_email: false,
  });
  expect(refund.status).toBe(200);
  const note = refund.body.credit_note as AnyRecord;
  expect(String(note.legal_number)).toMatch(new RegExp(`^PB-AV-${new Date().getUTCFullYear()}-\\d{4,}$`));
  expect(refund.body.status).toBe("refunded");
  // The invoice itself keeps its number and content.
  expect(refund.body.legal_number).toBe(next.body.legal_number);
  const twice = await adminPut(page, `/api/admin/subscription-invoices/${next.body.id}`, { status: "refunded" });
  expect(twice.status).toBe(409);
  const listed = (await apiGet(page, "/api/subscription/invoices")).body as unknown as AnyRecord[];
  const credit = listed.find((d) => d.legal_number === note.legal_number)!;
  expect(credit.kind).toBe("credit_note");
  const snap = credit.issued_data as AnyRecord;
  expect((snap.cancels as AnyRecord).legal_number).toBe(next.body.legal_number);
  expect(snap.reason).toBe("Erreur de facturation");
  // Sent on request, PDF attached server-side.
  expect((await adminPost(page, `/api/admin/subscription-invoices/${next.body.id}/send`)).status).toBe(200);
});
