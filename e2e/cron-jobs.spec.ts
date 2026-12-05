import { test, expect } from "@playwright/test";
import { signUp } from "./helpers";
import { apiGet, apiPost, setupClient, setupIssuedInvoice } from "./api-helpers";
import vercelConfig from "../vercel.json";
import { Pool } from "pg";
import { assertTestDatabase } from "./assert-test-db";

assertTestDatabase(process.env.DATABASE_URL);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
test.afterAll(() => pool.end());

/**
 * The scheduled jobs.
 *
 * vercel.json schedules them, and the first three had never run: the middleware
 * required a session cookie on every /api/* route, and Vercel Cron sends only a
 * bearer. The 401 came back before the route was reached, so reminders were
 * never created, expired quotes never flipped and old sessions never cleaned.
 * These tests call the jobs the way the scheduler does — no cookie.
 */
// Every job vercel.json schedules: a new one is covered without being listed.
const JOBS = vercelConfig.crons.map((c) => c.path);

/**
 * The header Vercel Cron sends.
 *
 * These tests used to send nothing and lean on `cron-auth` waving anything
 * through outside production. That held under `next dev` and collapsed the
 * moment the suite ran against a production build — which is exactly what CI
 * does, on purpose, to exercise the strict CSP. Worse, it meant the bearer
 * check was never exercised at all: the one line standing between a public URL
 * and every tenant's reminders was covered by nothing.
 */
const asScheduler = {
  headers: { Authorization: `Bearer ${process.env.CRON_SECRET ?? ""}` },
};

test.describe("Scheduled jobs", () => {
  for (const job of JOBS) {
    test(`${job} is reachable without a session`, async ({ request }) => {
      // A bare request fixture carries no cookies, exactly like the scheduler —
      // only the bearer. Reaching 200 proves both halves: the middleware let a
      // cookieless request through, and the route accepted the secret.
      const res = await request.get(job, asScheduler);
      expect(res.status(), await res.text()).toBe(200);
    });
  }

  test("a run is recorded, for the health check to notice a job that stopped", async ({ request }) => {
    const before = Date.now();
    const res = await request.get("/api/cron/cleanup", asScheduler);
    expect(res.status(), await res.text()).toBe(200);
    // Prisma writes these timestamp-without-zone columns in UTC; read them so.
    const { rows } = await pool.query(
      `SELECT EXTRACT(EPOCH FROM last_started_at AT TIME ZONE 'UTC') * 1000 AS started,
              EXTRACT(EPOCH FROM last_succeeded_at AT TIME ZONE 'UTC') * 1000 AS succeeded,
              last_duration_ms
         FROM cron_runs WHERE job = 'cleanup'`
    );
    expect(rows).toHaveLength(1);
    expect(Number(rows[0].succeeded)).toBeGreaterThanOrEqual(before - 1000);
    expect(Number(rows[0].started)).toBeLessThanOrEqual(Number(rows[0].succeeded));
    expect(rows[0].last_duration_ms).toBeGreaterThanOrEqual(0);
  });

  test("the uptime check answers without a session", async ({ request }) => {
    const health = await request.get("/api/health");
    expect(health.status(), await health.text()).toBe(200);
    expect(await health.json()).toEqual({ status: "ok" });
    expect(health.headers()["cache-control"]).toContain("no-store");
  });

  test("a wrong secret is refused wherever the check is on", async ({ request }) => {
    // `cron-auth` waves everything through when NODE_ENV is not production, so
    // under `next dev` there is nothing to assert. Detected rather than assumed:
    // if a bare call already succeeds, the check is off and the refusal cannot
    // be observed here. CI builds for production, so it runs there.
    const bare = await request.get("/api/cron/cleanup");
    test.skip(
      bare.status() === 200,
      "the server is running with the development bypass on"
    );

    const wrong = await request.get("/api/cron/cleanup", {
      headers: { Authorization: "Bearer not-the-secret" },
    });
    expect(wrong.status(), await wrong.text()).toBe(401);

    // And the real one still gets in, so the refusal is about the secret and
    // not about the route being broken.
    const right = await request.get("/api/cron/cleanup", asScheduler);
    expect(right.status(), await right.text()).toBe(200);
  });

  test("the reminders job raises a reminder for an overdue invoice", async ({ page, request }) => {
    await signUp(page);
    const client = await setupClient(page, "Relance Automatique");
    const invoice = await setupIssuedInvoice(page, {
      client_id: client.id,
      issue_date: "2026-01-01",
      due_date: "2026-01-31", // long past
      lines: [{ description: "Prestation", quantity: 1, unit_price: 10000, tax_rate: 19 }],
    });

    // No assertion that the list starts empty: signUp lands on the dashboard,
    // whose reminders widget raises the same reminder on its own. What the job
    // has to guarantee is the end state, for a tenant nobody has visited.
    const res = await request.get("/api/cron/reminders", asScheduler);
    expect(res.status()).toBe(200);

    // The sweep isolates each tenant: one account's error used to abort the
    // loop, so whoever came after it silently got no reminders that day. The
    // job reports its casualties instead of throwing them away.
    const summary = (await res.json()) as { tenants_swept: number; tenants_failed: number };
    expect(summary.tenants_swept).toBeGreaterThan(0);
    expect(summary.tenants_failed).toBe(0);

    const reminders = (await apiGet(page, "/api/reminders")).body as unknown as {
      reminder_type: string;
      document_id: string;
    }[];
    const raised = reminders.filter(
      (r) => r.reminder_type === "payment_overdue" && r.document_id === invoice.body.id
    );
    expect(raised).toHaveLength(1);
  });

  test("running the reminders job twice does not duplicate a reminder", async ({ page, request }) => {
    await signUp(page);
    const client = await setupClient(page, "Relance Idempotente");
    await setupIssuedInvoice(page, {
      client_id: client.id,
      issue_date: "2026-01-01",
      due_date: "2026-01-31",
      lines: [{ description: "Prestation", quantity: 1, unit_price: 10000, tax_rate: 19 }],
    });

    await request.get("/api/cron/reminders", asScheduler);
    const first = ((await apiGet(page, "/api/reminders")).body as unknown as unknown[]).length;
    await request.get("/api/cron/reminders", asScheduler);
    const second = ((await apiGet(page, "/api/reminders")).body as unknown as unknown[]).length;

    // A daily job that piled up a new reminder every morning would be worse
    // than one that never ran.
    expect(second).toBe(first);
  });

  test("the reminders job flips an expired quote", async ({ page, request }) => {
    await signUp(page);
    const client = await setupClient(page, "Devis Périmé");
    const quote = await apiPost(page, "/api/quotes", {
      client_id: client.id,
      issue_date: "2026-01-01",
      validity_date: "2026-01-15", // long past
      status: "SENT",
      lines: [{ description: "Étude", quantity: 1, unit_price: 5000, tax_rate: 19 }],
    });

    await request.get("/api/cron/reminders", asScheduler);

    const reread = await apiGet(page, `/api/quotes/${quote.body.id}`);
    expect(reread.body.status).toBe("EXPIRED");
  });

  test("the reminders job leaves a refused quote alone", async ({ page, request }) => {
    await signUp(page);
    const client = await setupClient(page, "Devis Refusé");
    const past = {
      client_id: client.id,
      issue_date: "2026-01-01",
      validity_date: "2026-01-15", // long past, same as the test above
      lines: [{ description: "Étude", quantity: 1, unit_price: 5000, tax_rate: 19 }],
    };
    const refused = await apiPost(page, "/api/quotes", { ...past, status: "REFUSED" });
    const sent = await apiPost(page, "/api/quotes", { ...past, status: "SENT" });

    await request.get("/api/cron/reminders", asScheduler);

    // A refusal is an answer: the quote has stopped moving, so expiring it on
    // top would overwrite "they said no" with "they never replied".
    expect((await apiGet(page, `/api/quotes/${refused.body.id}`)).body.status).toBe("REFUSED");
    // The control, with identical dates: the sweep did run.
    expect((await apiGet(page, `/api/quotes/${sent.body.id}`)).body.status).toBe("EXPIRED");
  });
});
