import { test, expect } from "@playwright/test";
import { signUp } from "./helpers";
import { setupPlatformAdmin, adminGet, adminPost, adminPut, adminDelete } from "./admin-helpers";

/**
 * The Features page says who each module is open to, in words, and tells a
 * row the code never reads ("quotes" was one) apart from a real restriction.
 * The test database is shared: the only row this creates is open to all and
 * has a key no route gates, so it cannot take anything from anyone.
 */

type AnyRecord = Record<string, unknown>;

test("features page: every gated module is listed, inert rows are flagged and deletable", async ({ page }) => {
  await signUp(page);
  await setupPlatformAdmin(page);

  const key = `inert_${Date.now()}`;
  const made = await adminPost(page, "/api/admin/features", {
    key,
    name: "Inert e2e row",
    is_global: true,
  });
  expect(made.status).toBe(201);

  // The API says which rows the gate reads.
  const list = (await adminGet(page, "/api/admin/features")).body as unknown as AnyRecord[];
  expect(list.find((f) => f.key === key)?.controls_access).toBe(false);
  const pos = list.find((f) => f.key === "pos");
  if (pos) expect(pos.controls_access).toBe(true);

  await page.goto("/en/admin/features");
  await expect(page.getByRole("columnheader", { name: "Access" })).toBeVisible({ timeout: 30_000 });

  // Every module the code gates has a row, configured or not.
  for (const k of ["pos", "purchasing", "delivery_notes", "expenses", "multi_location", "advanced_reports", "reminders", "phonebook", "import_export", "bundles"]) {
    await expect(page.locator("td", { hasText: new RegExp(`^${k}$`) })).toBeVisible();
  }
  // No row says "Enabled"/"Disabled" any more.
  await expect(page.locator("table").getByText(/^(Enabled|Disabled)$/)).toHaveCount(0);

  const row = page.locator("tr", { has: page.locator("td", { hasText: new RegExp(`^${key}$`) }) });
  await expect(row.getByText("Controls nothing")).toBeVisible();

  // Its only action is deletion, and the confirmation says nothing changes.
  await row.getByRole("button", { name: "Delete" }).click();
  await expect(page.getByText(/does not read it: deleting it changes nobody's access/)).toBeVisible();
  const [del] = await Promise.all([
    page.waitForResponse((r) => r.url().includes("/api/admin/features/") && r.request().method() === "DELETE"),
    page.getByRole("dialog").getByRole("button", { name: "Delete" }).click(),
  ]);
  expect(del.status()).toBe(204);
  await expect(row).toHaveCount(0);
});

test("features page: a module open to all with no offer cannot be restricted", async ({ page }) => {
  await signUp(page);
  await setupPlatformAdmin(page);

  // Read-only on the shared database: find a gated module open to all and
  // linked to no offer, if the test data has one.
  const list = (await adminGet(page, "/api/admin/features")).body as unknown as AnyRecord[];
  const lonely = list.find(
    (f) => f.controls_access && f.is_global && !((f.plan_features as unknown[]) || []).length
  );
  test.skip(!lonely, "no gated module open to all without an offer in this database");

  await page.goto("/en/admin/features");
  const row = page.locator("tr", { has: page.locator("td", { hasText: new RegExp(`^${String(lonely!.key)}$`) }) });
  await expect(row.getByRole("button", { name: /All clients/ })).toBeDisabled({ timeout: 30_000 });
});

test("tenant record counts its users; the audit log names what was changed", async ({ page }) => {
  const { company } = await signUp(page);
  await setupPlatformAdmin(page);
  const tenants = (await adminGet(page, `/api/admin/tenants?search=${encodeURIComponent(company)}`)).body as unknown as AnyRecord[];
  const tenant = tenants.find((t) => t.name === company)!;
  const detail = (await adminGet(page, `/api/admin/tenants/${tenant.id}`)).body as AnyRecord;
  expect(detail.user_count).toBe(1);

  const key = `audit_name_${Date.now()}`;
  const made = await adminPost(page, "/api/admin/features", { key, name: "Audit name", is_global: true });
  const id = String((made.body as AnyRecord).id);
  await adminPut(page, `/api/admin/features/${id}`, { description: "x" });
  const logs = (await adminGet(page, "/api/admin/audit-logs?limit=50")).body as AnyRecord;
  const row = (logs.data as AnyRecord[]).find((l) => l.target_id === id && l.action === "feature.update");
  expect(row?.target_name).toBe(key);
  // The PUT above carried no is_global: the row stays as it was.
  const list = (await adminGet(page, "/api/admin/features")).body as unknown as AnyRecord[];
  expect(list.find((f) => f.id === id)?.is_global).toBe(true);

  // Named on screen while the row exists (a deleted one falls back to its id).
  await page.goto("/en/admin/audit-logs");
  await expect(page.getByText(`Module : ${key}`).filter({ visible: true }).first()).toBeVisible({ timeout: 30_000 });
  await adminDelete(page, `/api/admin/features/${id}`);
});

test("tenants list shows a computed situation and filters by it", async ({ page }) => {
  const { company } = await signUp(page);
  await setupPlatformAdmin(page);
  // A fresh signup is on its 10-day trial, with no subscription.
  const res = (await adminGet(page, `/api/admin/tenants?situation=trial&search=${encodeURIComponent(company)}`)).body as unknown as AnyRecord[];
  expect(res.find((t) => t.name === company)?.situation).toBe("trial");
  const none = (await adminGet(page, `/api/admin/tenants?situation=paying&search=${encodeURIComponent(company)}`)).body as unknown as AnyRecord[];
  expect(none.find((t) => t.name === company)).toBeUndefined();
  const tenant = res.find((t) => t.name === company)!;
  expect(((await adminGet(page, `/api/admin/tenants/${tenant.id}`)).body as AnyRecord).situation).toBe("trial");

  await page.goto("/fr/admin/tenants?situation=trial");
  await expect(page.locator('select[name="situation-filter"]')).toHaveValue("trial", { timeout: 30_000 });
  await expect(page.getByText("Essai en cours").filter({ visible: true }).first()).toBeVisible();
});
