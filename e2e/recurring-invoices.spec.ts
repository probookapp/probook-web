import { test, expect, type Page } from "@playwright/test";
import { Pool } from "pg";
import { signUp } from "./helpers";
import { apiGet, apiPost, apiPut, apiDelete, setupClient, setupProduct } from "./api-helpers";
import { assertTestDatabase } from "./assert-test-db";

/**
 * Recurring invoices, through the API and the scheduler, on the real database.
 *
 * What matters is money and stock: an invoice produced twice is a client billed
 * twice, an invoice issued without its stock movement is an inventory that lies.
 * So these tests look at the invoices a schedule leaves behind — their number,
 * date, status, signature — and at the shelf, not only at the schedule.
 *
 * Dates in the past are set straight in the database: the API refuses them, and
 * waiting a month is not an option.
 */

assertTestDatabase(process.env.DATABASE_URL);
const pool = new Pool({ connectionString: process.env.DATABASE_URL });
test.afterAll(async () => {
  await pool.end();
});

const asScheduler = {
  headers: { Authorization: `Bearer ${process.env.CRON_SECRET ?? ""}` },
};

const isoDay = (date: Date) => date.toISOString().slice(0, 10);
const today = () => isoDay(new Date());
function monthsFromToday(months: number): string {
  const now = new Date();
  // The 1st, so no month is clamped and the expected dates stay obvious.
  return isoDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + months, 1)));
}

/** Today plus one month, on the last day of a shorter month (as the schedule does). */
function oneMonthAfterToday(): string {
  const now = new Date();
  const lastDay = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 2, 0)).getUTCDate();
  return isoDay(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, Math.min(now.getUTCDate(), lastDay))));
}

interface InvoiceRow {
  id: string;
  invoice_number: string;
  status: string;
  issue_date: string;
  due_date: string;
  total: number;
  integrity_hash: string | null;
  recurring_invoice_id: string | null;
  lines: { unit_price: number; quantity: number }[];
}

interface ScheduleRow {
  id: string;
  status: string;
  generated_count: number;
  invoice_count: number;
  next_run_date: string | null;
  last_error: string | null;
  code?: string;
}

/** The API helpers type every body loosely; these tests read known shapes. */
function typed<T>(res: { status: number; body: Record<string, unknown> }) {
  return { status: res.status, body: res.body as unknown as T };
}
const createSeries = async (p: Page, body: Record<string, unknown>) =>
  typed<ScheduleRow>(await apiPost(p, "/api/recurring-invoices", body));
const updateSeries = async (p: Page, id: string, body: Record<string, unknown>) =>
  typed<ScheduleRow>(await apiPut(p, `/api/recurring-invoices/${id}`, body));

/** Every invoice of a series, oldest first, read back from the database. */
async function seriesOf(page: Page, scheduleId: string): Promise<InvoiceRow[]> {
  const ids = await pool.query<{ id: string }>(
    `SELECT id FROM invoices WHERE recurring_invoice_id = $1 ORDER BY issue_date, created_at`,
    [scheduleId]
  );
  const rows: InvoiceRow[] = [];
  for (const { id } of ids.rows) rows.push(typed<InvoiceRow>(await apiGet(page, `/api/invoices/${id}`)).body);
  return rows;
}

async function makeInvoice(page: Page, opts: { issueDate: string; dueDate: string; productId?: string; price?: number }) {
  const client = await setupClient(page, `Client ${Date.now()}`);
  const res = await apiPost(page, "/api/invoices", {
    client_id: client.id,
    issue_date: opts.issueDate,
    due_date: opts.dueDate,
    lines: [
      opts.productId
        ? { product_id: opts.productId, description: "Box", quantity: 2, unit_price: opts.price ?? 100, tax_rate: 20 }
        : { description: "Monthly maintenance", quantity: 1, unit_price: opts.price ?? 100, tax_rate: 20 },
    ],
  });
  expect(res.status, JSON.stringify(res.body)).toBe(200);
  return res.body as unknown as InvoiceRow;
}

test.describe("Recurring invoices", () => {
  test.beforeEach(async ({ page }) => {
    await signUp(page);
  });

  test("a series due today issues its invoice at once, signed, dated today, stock taken out", async ({ page }) => {
    const product = await setupProduct(page, "Recurring box", 100, { quantity: 10 });
    const model = await makeInvoice(page, {
      issueDate: monthsFromToday(-1),
      dueDate: isoDay(new Date(Date.parse(monthsFromToday(-1)) + 30 * 86_400_000)),
      productId: product.id as string,
    });

    const created = await createSeries(page, {
      invoice_id: model.id,
      frequency: "MONTHLY",
      interval: 1,
      next_run_date: today(),
      auto_issue: true,
    });
    expect(created.status, JSON.stringify(created.body)).toBe(201);
    expect(created.body.generated_count).toBe(1);
    expect(created.body.invoice_count).toBe(2);
    expect(created.body.status).toBe("ACTIVE");
    expect(created.body.last_error).toBeNull();

    const [first, second] = await seriesOf(page, created.body.id);
    expect(first.id).toBe(model.id);
    expect(second.status).toBe("ISSUED");
    expect(second.integrity_hash).toMatch(/^v2:[0-9a-f]{64}$/);
    expect(second.issue_date.slice(0, 10)).toBe(today());
    // Same 30 days to pay as the model.
    expect((Date.parse(second.due_date) - Date.parse(second.issue_date)) / 86_400_000).toBe(30);
    expect(second.invoice_number).not.toBe(first.invoice_number);
    expect(second.total).toBe(first.total);

    // The model was a draft (no stock out); the issued copy took 2 boxes.
    const stock = await apiGet(page, `/api/products/${product.id}`);
    expect(stock.body.quantity).toBe(8);

    // The next date moved one month on, and the invoice page shows the series.
    expect(created.body.next_run_date?.slice(0, 10)).toBe(oneMonthAfterToday());
    const view = await apiGet(page, `/api/invoices/${second.id}`);
    expect((view.body.recurring_invoice as { id: string }).id).toBe(created.body.id);
  });

  test("the scheduler catches up missed dates once, and never twice", async ({ page }) => {
    const model = await makeInvoice(page, { issueDate: monthsFromToday(-3), dueDate: monthsFromToday(-3) });
    const created = await createSeries(page, {
      invoice_id: model.id,
      frequency: "MONTHLY",
      next_run_date: monthsFromToday(1),
    });
    expect(created.status).toBe(201);
    expect(created.body.generated_count).toBe(0);

    // Pretend the job has not run for two months.
    await pool.query(
      `UPDATE recurring_invoices SET anchor_date = $2, next_run_date = $2 WHERE id = $1`,
      [created.body.id, monthsFromToday(-2)]
    );

    const run = await page.request.get("/api/cron/recurring-invoices", asScheduler);
    expect(run.status(), await run.text()).toBe(200);

    const series = await seriesOf(page, created.body.id);
    // The model, then the 1st of each month since: two months ago, last month,
    // and this month's (the 1st is never after today). Each dated on the day it
    // was due, not on the day the job ran.
    const expected = [monthsFromToday(-2), monthsFromToday(-1), monthsFromToday(0)];
    expect(series.slice(1).map((i) => i.issue_date.slice(0, 10))).toEqual(expected);
    // Drafts by default: nothing issued behind the user's back.
    expect(series.slice(1).every((i) => i.status === "DRAFT")).toBe(true);

    // A second run the same day produces nothing more.
    await page.request.get("/api/cron/recurring-invoices", asScheduler);
    expect(await seriesOf(page, created.body.id)).toHaveLength(series.length);
  });

  test("the next invoice copies the latest one, so a corrected draft carries over", async ({ page }) => {
    const model = await makeInvoice(page, { issueDate: monthsFromToday(-1), dueDate: monthsFromToday(-1), price: 100 });
    const created = await createSeries(page, {
      invoice_id: model.id,
      frequency: "MONTHLY",
      next_run_date: today(),
    });
    const [, draft] = await seriesOf(page, created.body.id);
    expect(draft.status).toBe("DRAFT");

    // New price on the produced draft.
    const edited = await apiPut(page, `/api/invoices/${draft.id}`, {
      lines: [{ description: "Monthly maintenance", quantity: 1, unit_price: 150, tax_rate: 20 }],
    });
    expect(edited.status, JSON.stringify(edited.body)).toBe(200);

    // Next occurrence due now.
    await pool.query(
      `UPDATE recurring_invoices SET anchor_date = $2, anchor_count = generated_count, next_run_date = $2 WHERE id = $1`,
      [created.body.id, today()]
    );
    await page.request.get("/api/cron/recurring-invoices", asScheduler);

    const series = await seriesOf(page, created.body.id);
    expect(series).toHaveLength(3);
    expect(series[2].lines[0].unit_price).toBe(150);
  });

  test("a limit ends the series, and pausing then resuming skips what the pause covered", async ({ page }) => {
    const model = await makeInvoice(page, { issueDate: monthsFromToday(-1), dueDate: monthsFromToday(-1) });
    const limited = await createSeries(page, {
      invoice_id: model.id,
      frequency: "WEEKLY",
      next_run_date: today(),
      max_occurrences: 1,
    });
    expect(limited.body.generated_count).toBe(1);
    expect(limited.body.status).toBe("ENDED");
    expect(limited.body.next_run_date).toBeNull();

    const other = await makeInvoice(page, { issueDate: monthsFromToday(-1), dueDate: monthsFromToday(-1) });
    const weekly = await createSeries(page, {
      invoice_id: other.id,
      frequency: "WEEKLY",
      next_run_date: monthsFromToday(1),
    });
    const paused = await updateSeries(page, weekly.body.id, { status: "PAUSED" });
    expect(paused.body.status).toBe("PAUSED");

    // Five weeks of pause: nothing is produced while it lasts.
    const fiveWeeksAgo = isoDay(new Date(Date.now() - 35 * 86_400_000));
    await pool.query(
      `UPDATE recurring_invoices SET anchor_date = $2, next_run_date = $2 WHERE id = $1`,
      [weekly.body.id, fiveWeeksAgo]
    );
    await page.request.get("/api/cron/recurring-invoices", asScheduler);
    expect(await seriesOf(page, weekly.body.id)).toHaveLength(1);

    // Resuming does not print the five missed weeks: exactly five weeks on is
    // today, so today's invoice is produced, and only that one.
    const resumed = await updateSeries(page, weekly.body.id, { status: "ACTIVE" });
    expect(resumed.body.status).toBe("ACTIVE");
    expect(resumed.body.generated_count).toBe(1);
    expect(resumed.body.next_run_date?.slice(0, 10)).toBe(isoDay(new Date(Date.parse(today()) + 7 * 86_400_000)));
    const series = await seriesOf(page, weekly.body.id);
    expect(series.map((i) => i.issue_date.slice(0, 10))).toEqual([other.issue_date.slice(0, 10), today()]);
  });

  test("refuses what makes no sense", async ({ page }) => {
    const model = await makeInvoice(page, { issueDate: today(), dueDate: today() });

    const past = await createSeries(page, {
      invoice_id: model.id,
      frequency: "MONTHLY",
      next_run_date: monthsFromToday(-1),
    });
    expect(past.status).toBe(400);
    expect(past.body.code).toBe("DATE_IN_PAST");

    const endsFirst = await createSeries(page, {
      invoice_id: model.id,
      frequency: "MONTHLY",
      next_run_date: monthsFromToday(2),
      end_date: monthsFromToday(1),
    });
    expect(endsFirst.status).toBe(400);
    expect(endsFirst.body.code).toBe("END_BEFORE_START");

    const badFrequency = await createSeries(page, {
      invoice_id: model.id,
      frequency: "DAILY",
      next_run_date: monthsFromToday(1),
    });
    expect(badFrequency.status).toBe(400);

    const ok = await createSeries(page, {
      invoice_id: model.id,
      frequency: "MONTHLY",
      next_run_date: monthsFromToday(1),
    });
    expect(ok.status).toBe(201);
    const twice = await createSeries(page, {
      invoice_id: model.id,
      frequency: "MONTHLY",
      next_run_date: monthsFromToday(1),
    });
    expect(twice.status).toBe(409);
    expect(twice.body.code).toBe("ALREADY_RECURRING");
  });

  test("stopping a series keeps its invoices", async ({ page }) => {
    const model = await makeInvoice(page, { issueDate: monthsFromToday(-1), dueDate: monthsFromToday(-1) });
    const created = await createSeries(page, {
      invoice_id: model.id,
      frequency: "MONTHLY",
      next_run_date: today(),
    });
    const series = await seriesOf(page, created.body.id);
    expect(series).toHaveLength(2);

    const stopped = await apiDelete(page, `/api/recurring-invoices/${created.body.id}`);
    expect(stopped.status).toBe(200);
    for (const invoice of series) {
      const still = await apiGet(page, `/api/invoices/${invoice.id}`);
      expect(still.status).toBe(200);
      expect(still.body.recurring_invoice_id).toBeNull();
    }
    const list = await apiGet(page, "/api/recurring-invoices");
    expect(list.body).toEqual([]);
  });

  test("a backup brings a series back paused, with its invoices still attached", async ({ page }) => {
    const model = await makeInvoice(page, { issueDate: monthsFromToday(-1), dueDate: monthsFromToday(-1) });
    const created = await createSeries(page, {
      invoice_id: model.id,
      frequency: "MONTHLY",
      next_run_date: today(),
    });
    expect(created.body.generated_count).toBe(1);

    const exported = await apiGet(page, "/api/export");
    expect(exported.status).toBe(200);
    expect(exported.body.recurring_invoices).toHaveLength(1);

    const restored = await apiPost(page, "/api/import/backup", exported.body);
    expect(restored.status, JSON.stringify(restored.body)).toBe(200);

    // Paused: a restore must not print the dates that passed since the backup.
    const back = typed<ScheduleRow>(await apiGet(page, `/api/recurring-invoices/${created.body.id}`));
    expect(back.status).toBe(200);
    expect(back.body.status).toBe("PAUSED");
    expect(back.body.generated_count).toBe(1);
    expect(back.body.invoice_count).toBe(2);
  });

  test("another business can neither see, change, stop nor start a series on someone else's invoice", async ({
    page,
    browser,
  }) => {
    const model = await makeInvoice(page, { issueDate: monthsFromToday(-1), dueDate: monthsFromToday(-1) });
    const created = await createSeries(page, {
      invoice_id: model.id,
      frequency: "MONTHLY",
      next_run_date: monthsFromToday(1),
    });
    expect(created.status).toBe(201);

    const otherContext = await browser.newContext();
    const other = await otherContext.newPage();
    try {
      await signUp(other);
      expect((await apiGet(other, "/api/recurring-invoices")).body).toEqual([]);
      expect((await apiGet(other, `/api/recurring-invoices/${created.body.id}`)).status).toBe(404);
      expect(
        (await updateSeries(other, created.body.id, { status: "PAUSED" })).status
      ).toBe(404);
      expect((await apiDelete(other, `/api/recurring-invoices/${created.body.id}`)).status).toBe(404);

      const foreignModel = await makeInvoice(page, { issueDate: today(), dueDate: today() });
      const hijack = await createSeries(other, {
        invoice_id: foreignModel.id,
        frequency: "MONTHLY",
        next_run_date: monthsFromToday(1),
      });
      expect(hijack.status).toBe(404);
    } finally {
      await otherContext.close();
    }

    // Untouched on the owner's side.
    const mine = typed<ScheduleRow>(await apiGet(page, `/api/recurring-invoices/${created.body.id}`));
    expect(mine.body.status).toBe("ACTIVE");
  });
});
