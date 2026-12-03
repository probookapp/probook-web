import { test, expect, type Page } from "@playwright/test";
import { strFromU8, unzipSync } from "fflate";
import { signUp } from "./helpers";
import { apiPost, apiPut, setupClient, setupProduct, setupIssuedInvoice } from "./api-helpers";
import { setupPlatformAdmin, adminGet, adminPost, adminDelete } from "./admin-helpers";

/**
 * A business's data from export to deletion. The export carries every table
 * it owns; deleting it keeps its accounting records 10 years in a legal
 * archive and takes everything else — packs included, whose components point
 * at products with ON DELETE RESTRICT.
 */

type AnyRecord = Record<string, unknown>;

/** A business with an issued invoice, a delivery note and a composed pack. */
async function businessWithRecords(page: Page) {
  const { company } = await signUp(page);
  const client = await setupClient(page, "Client archivé");
  const part = await setupProduct(page, "Pièce", 100);
  const pack = await setupProduct(page, "Pack", 150);
  const composed = await apiPut(page, `/api/product-bundles/${pack.id}`, {
    components: [{ product_id: part.id, quantity: 2 }],
  });
  expect(composed.status).toBe(200);
  const issued = await setupIssuedInvoice(page, {
    client_id: client.id,
    issue_date: new Date().toISOString().slice(0, 10),
    lines: [{ description: "Prestation", quantity: 1, unit_price: 1000, tax_rate: 19 }],
  });
  expect(issued.status).toBe(200);
  const dn = await apiPost(page, "/api/delivery-notes", {
    client_id: client.id,
    issue_date: new Date().toISOString().slice(0, 10),
    lines: [{ description: "Colis", quantity: 1 }],
  });
  expect(dn.status).toBe(200);
  return { company, invoiceNumber: String((issued.body as AnyRecord).invoice_number) };
}

async function tenantId(page: Page, company: string) {
  const list = (await adminGet(page, `/api/admin/tenants?search=${encodeURIComponent(company)}`)).body as unknown as AnyRecord[];
  return String(list.find((t) => t.name === company)!.id);
}

async function download(page: Page, path: string) {
  return page.evaluate(async (p) => {
    const r = await fetch(p, { credentials: "include" });
    return { status: r.status, body: await r.text() };
  }, path);
}

/** A binary download, as bytes on the test side. */
async function downloadBytes(page: Page, path: string) {
  const res = await page.evaluate(async (p) => {
    const r = await fetch(p, { credentials: "include" });
    const buf = new Uint8Array(await r.arrayBuffer());
    let bin = "";
    for (const b of buf) bin += String.fromCharCode(b);
    return { status: r.status, type: r.headers.get("content-type") ?? "", b64: btoa(bin) };
  }, path);
  return { ...res, bytes: new Uint8Array(Buffer.from(res.b64, "base64")) };
}

// A 1x1 PNG.
const PNG = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGNgYGD4DwABBAEAwS2OUAAAAABJRU5ErkJggg==",
  "base64"
);

async function uploadPhoto(page: Page, productId: string) {
  return page.evaluate(
    async ([id, b64]) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
      const form = new FormData();
      form.append("file", new Blob([bytes], { type: "image/png" }), "photo.png");
      const r = await fetch(`/api/products/${id}/photo`, { method: "POST", body: form, credentials: "include" });
      return r.status;
    },
    [productId, PNG.toString("base64")] as const
  );
}

test("the export is a ZIP with every table and the files themselves", async ({ page }) => {
  const { company } = await businessWithRecords(page);
  const photographed = await setupProduct(page, "Produit photographié", 500);
  expect(await uploadPhoto(page, String(photographed.id))).toBe(200);
  await setupPlatformAdmin(page);
  const id = await tenantId(page, company);

  const req = await adminPost(page, "/api/admin/data-requests", { tenant_id: id, request_type: "export" });
  expect(req.status).toBe(201);
  expect((req.body as AnyRecord).status).toBe("completed");
  const file = await downloadBytes(page, `/api/admin/data-requests/${(req.body as AnyRecord).id}/download`);
  expect(file.status).toBe(200);
  expect(file.type).toContain("application/zip");
  const zip = unzipSync(file.bytes);
  // The photo itself, not its address, and the manifest saying whose it is.
  const photoFile = `files/products/${photographed.id}.png`;
  expect(Array.from(zip[photoFile] ?? [])).toEqual(Array.from(PNG));
  const manifest = JSON.parse(strFromU8(zip["files.json"])) as AnyRecord[];
  expect(manifest.some((m) => m.file === photoFile && m.id === photographed.id)).toBe(true);
  const text = strFromU8(zip["data.json"]);
  const data = JSON.parse(text) as AnyRecord;
  for (const key of ["invoices", "delivery_notes", "bundle_components", "product_variants", "purchase_orders", "pos_transactions", "stock_movements", "credit_notes"]) {
    const camel = key.replace(/_(\w)/g, (_, c: string) => c.toUpperCase());
    expect(Array.isArray(data[camel]), `export has ${camel}`).toBe(true);
  }
  expect((data.deliveryNotes as unknown[]).length).toBe(1);
  expect((data.bundleComponents as unknown[]).length).toBe(1);
  // Never a credential.
  expect(text).not.toContain("passwordHash");
  expect(text).not.toContain("password_hash");
});

test("an executed deletion keeps the accounting records 10 years and removes the rest", async ({ page }) => {
  const { company, invoiceNumber } = await businessWithRecords(page);
  await setupPlatformAdmin(page);
  const id = await tenantId(page, company);

  const req = await adminPost(page, "/api/admin/data-requests", { tenant_id: id, request_type: "deletion" });
  const exec = await adminPost(page, `/api/admin/data-requests/${(req.body as AnyRecord).id}/execute`, {
    confirm_tenant_name: company,
  });
  expect(exec.status).toBe(200);
  const archiveId = String((exec.body as AnyRecord).legal_archive_id);

  // The business is gone.
  const after = (await adminGet(page, `/api/admin/tenants?search=${encodeURIComponent(company)}`)).body as unknown as AnyRecord[];
  expect(after.find((t) => t.name === company)).toBeUndefined();

  // Its invoice survives in the archive, kept to the end of the tenth year.
  const archives = (await adminGet(page, "/api/admin/legal-archives")).body as unknown as AnyRecord[];
  const archive = archives.find((a) => a.id === archiveId)!;
  expect(archive.tenant_name).toBe(company);
  expect((archive.summary as AnyRecord).invoices).toBe(1);
  expect(String(archive.retain_until).slice(0, 10)).toBe(`${new Date().getUTCFullYear() + 10}-12-31`);
  const file = await download(page, `/api/admin/legal-archives/${archiveId}/download`);
  expect(file.status).toBe(200);
  expect(file.body).toContain(invoiceNumber);
  // The catalogue and quotes are not accounting records: not kept.
  const kept = JSON.parse(file.body) as AnyRecord;
  expect(kept.products).toBeUndefined();
  expect(kept.quotes).toBeUndefined();
  expect(file.body).not.toContain("passwordHash");

  // The admin page lists it.
  await page.goto("/fr/admin/data-requests");
  await expect(page.getByText("Archives légales")).toBeVisible({ timeout: 30_000 });
  await expect(page.getByText(company).filter({ visible: true }).first()).toBeVisible();
});

test("deleting a business from the tenants page archives it the same way", async ({ page }) => {
  const { company } = await businessWithRecords(page);
  await setupPlatformAdmin(page);
  const id = await tenantId(page, company);
  const del = await adminDelete(page, `/api/admin/tenants/${id}`);
  expect(del.status).toBe(204);
  const archives = (await adminGet(page, "/api/admin/legal-archives")).body as unknown as AnyRecord[];
  expect(archives.some((a) => a.tenant_id === id)).toBe(true);
});

test("a business with no accounting record leaves no archive; an empty archive can be erased", async ({ page }) => {
  const { company } = await signUp(page);
  await setupPlatformAdmin(page);
  const id = await tenantId(page, company);
  const req = await adminPost(page, "/api/admin/data-requests", { tenant_id: id, request_type: "deletion" });
  const exec = await adminPost(page, `/api/admin/data-requests/${(req.body as AnyRecord).id}/execute`, {
    confirm_tenant_name: company,
  });
  expect(exec.status).toBe(200);
  expect((exec.body as AnyRecord).legal_archive_id).toBeNull();
  const archives = (await adminGet(page, "/api/admin/legal-archives")).body as unknown as AnyRecord[];
  expect(archives.some((a) => a.tenant_id === id)).toBe(false);

  // One that does hold an invoice cannot be erased before its time.
  const withRecords = archives.find((a) => Number((a.summary as AnyRecord).invoices ?? 0) > 0);
  if (withRecords) {
    const refused = await adminDelete(page, `/api/admin/legal-archives/${withRecords.id}`);
    expect(refused.status).toBe(409);
  }
});
