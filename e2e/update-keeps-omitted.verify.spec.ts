import { test, expect } from "@playwright/test";
import { signUp } from "./helpers";
import { apiGet, apiPost, apiPut, setupClient, setupProduct } from "./api-helpers";

/**
 * An update writes what it is sent and keeps the rest. Zod 4 fills a field's
 * default even when the request leaves it out, and several handlers wrote
 * `|| null` over fields the screen never sends: marking a delivery note
 * delivered wiped its formatting, editing a variant reactivated it.
 */

test("marking a delivery note delivered keeps its formatted notes and lines", async ({ page }) => {
  await signUp(page);
  const client = await setupClient(page, "DN Rich Client");
  const dn = await apiPost(page, "/api/delivery-notes", {
    client_id: client.id,
    issue_date: new Date().toISOString().slice(0, 10),
    notes: "Fragile",
    notes_html: "<p><strong>Fragile</strong></p>",
    lines: [{ description: "Vase", description_html: "<p><em>Vase</em> bleu</p>", quantity: 2 }],
  });
  expect(dn.status).toBe(200);

  await page.goto(`/en/delivery-notes/${dn.body.id}`);
  const [res] = await Promise.all([
    page.waitForResponse((r) => r.url().includes(`/api/delivery-notes/${dn.body.id}`) && r.request().method() === "PUT"),
    page.getByRole("button", { name: "Mark as Delivered" }).first().click(),
  ]);
  expect(res.ok()).toBe(true);

  const after = await apiGet(page, `/api/delivery-notes/${dn.body.id}`);
  expect(after.body.status).toBe("DELIVERED");
  expect(after.body.notes_html).toBe("<p><strong>Fragile</strong></p>");
  expect((after.body.lines as { description_html: string }[])[0].description_html).toBe("<p><em>Vase</em> bleu</p>");
});

test("a variant edit that leaves fields out keeps them", async ({ page }) => {
  await signUp(page);
  const product = await setupProduct(page, "Chemise", 2000, { has_variants: true });
  const made = await apiPost(page, `/api/products/${product.id}/variants`, {
    name: "Rouge",
    sku: "CH-R",
    attributes: { couleur: "rouge" },
    quantity: 7,
    price_override: 2500,
    is_active: false,
  });
  expect(made.status).toBe(200);

  const upd = await apiPut(page, `/api/products/${product.id}/variants/${made.body.id}`, { name: "Rouge vif" });
  expect(upd.status).toBe(200);
  expect(upd.body.name).toBe("Rouge vif");
  expect(upd.body.is_active).toBe(false);
  expect(upd.body.sku).toBe("CH-R");
  expect(upd.body.attributes).toEqual({ couleur: "rouge" });
  expect(Number(upd.body.price_override)).toBe(2500);
  // No quantity sent: no stock adjustment to zero.
  expect(Number(upd.body.quantity)).toBe(7);
});
