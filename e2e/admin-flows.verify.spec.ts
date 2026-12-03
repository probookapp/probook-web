import { test, expect } from "@playwright/test";
import { signUp } from "./helpers";
import { apiGet } from "./api-helpers";
import { setupPlatformAdmin, adminGet, adminPost, adminPut, adminDelete } from "./admin-helpers";

type AnyRecord = Record<string, unknown>;

async function tenantOf(page: import("@playwright/test").Page, company: string) {
  const list = (await adminGet(page, `/api/admin/tenants?search=${encodeURIComponent(company)}`)).body as unknown as AnyRecord[];
  return list.find((t) => t.name === company)!;
}

test("an announcement with no publish date goes out right away", async ({ page }) => {
  const { company } = await signUp(page);
  await setupPlatformAdmin(page);
  const tenant = await tenantOf(page, company);
  const title = `Now ${Date.now()}`;
  const made = await adminPost(page, "/api/admin/announcements", {
    title,
    body: "Visible tout de suite.",
    target_type: "tenant",
    target_id: tenant.id,
  });
  expect(made.status).toBe(201);
  expect((made.body as AnyRecord).published_at).toBeTruthy();

  // The business sees it in its banner feed.
  const active = (await apiGet(page, "/api/announcements/active")).body as unknown as AnyRecord[];
  expect(active.some((a) => a.title === title)).toBe(true);

  // Emptying the date on edit keeps it out, not hidden.
  const id = String((made.body as AnyRecord).id);
  const edited = await adminPut(page, `/api/admin/announcements/${id}`, { published_at: null });
  expect((edited.body as AnyRecord).published_at).toBeTruthy();
  await adminDelete(page, `/api/admin/announcements/${id}`);
});

test("a deletion request cannot be marked completed by hand", async ({ page }) => {
  const { company } = await signUp(page);
  await setupPlatformAdmin(page);
  const tenant = await tenantOf(page, company);
  const req = await adminPost(page, "/api/admin/data-requests", {
    tenant_id: tenant.id,
    request_type: "deletion",
  });
  expect(req.status).toBe(201);
  const id = String((req.body as AnyRecord).id);
  const marked = await adminPut(page, `/api/admin/data-requests/${id}`, { status: "completed" });
  expect(marked.status).toBe(409);
  // Still there, still open: nothing pretends the data was erased.
  const list = (await adminGet(page, "/api/admin/data-requests")).body as unknown as AnyRecord[];
  expect(list.find((r) => r.id === id)?.status).toBe("processing");
});

test("an announcement for accounts on trial reaches a business on its trial, formatted", async ({ page }) => {
  await signUp(page);
  await setupPlatformAdmin(page);
  const title = `Trial ${Date.now()}`;
  const made = await adminPost(page, "/api/admin/announcements", {
    title,
    body: "Bienvenue",
    body_html: "<p><strong>Bienvenue</strong> dans votre essai</p>",
    target_type: "trial",
  });
  expect(made.status).toBe(201);
  const active = (await apiGet(page, "/api/announcements")).body as unknown as AnyRecord[];
  expect(active.some((a) => a.title === title)).toBe(true);

  await page.goto("/fr/dashboard");
  await expect(page.locator("strong", { hasText: "Bienvenue" }).first()).toBeVisible({ timeout: 30_000 });
  await adminDelete(page, `/api/admin/announcements/${String((made.body as AnyRecord).id)}`);
});
