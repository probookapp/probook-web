import { test, expect } from "@playwright/test";
import { signUp } from "./helpers";
import { apiPut, setupProduct } from "./api-helpers";
import { setupPlatformAdmin, adminGet, adminDelete } from "./admin-helpers";

/**
 * Deleting a business removes everything it owns, packs included. Pack
 * components point at products with ON DELETE RESTRICT, which could make the
 * cascade refuse to delete a business that ever composed a pack.
 */
test("a business that composed a pack can be deleted", async ({ page }) => {
  const { company } = await signUp(page);
  const part = await setupProduct(page, "Pièce", 100);
  const pack = await setupProduct(page, "Pack", 150);
  const composed = await apiPut(page, `/api/product-bundles/${pack.id}`, {
    components: [{ product_id: part.id, quantity: 2 }],
  });
  expect(composed.status).toBe(200);

  await setupPlatformAdmin(page);
  const list = (await adminGet(page, `/api/admin/tenants?search=${encodeURIComponent(company)}`)).body as unknown as { id: string; name: string }[];
  const tenant = list.find((t) => t.name === company)!;
  const del = await adminDelete(page, `/api/admin/tenants/${tenant.id}`);
  expect(del.status).toBe(204);
});
