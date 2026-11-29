import { test, expect, type Page } from "@playwright/test";
import { apiGet, apiPost, apiDelete, setupRegister, openSession } from "./api-helpers";
import { signUp } from "./helpers";

/**
 * The till's history in the office, and what becomes of a shortage at closing:
 * charged to an employee (who pays it back, in cash or from wages) or written
 * off as an expense — each reflected in the cash journal, each undoable.
 */

const today = () => new Date().toISOString().slice(0, 10);

/** A closed session that came up `short` below its float. */
async function shortSession(page: Page, float: number, short: number) {
  const register = await setupRegister(page, `Till ${Date.now()}`);
  const session = await openSession(page, register.id as string, float);
  const closed = await apiPost(page, "/api/pos/sessions/close", {
    session_id: session.id,
    actual_cash: float - short,
  });
  expect(closed.status).toBe(200);
  expect(closed.body.cash_difference).toBe(-short);
  return session.id as string;
}

async function journalRows(page: Page) {
  const res = await apiGet(page, `/api/reports/cash-journal?startDate=${today()}&endDate=${today()}`);
  expect(res.status).toBe(200);
  return (res.body as { rows: Array<{ kind: string; amount: number; bucket: string | null }> }).rows;
}

test.describe("Till session history and shortages", () => {
  test.beforeEach(async ({ page }) => {
    await signUp(page);
  });

  test("a shortage charged to an employee, repaid, undone, then written off", async ({ page }) => {
    const sessionId = await shortSession(page, 5000, 1500);

    const employee = await apiPost(page, "/api/auth/users", {
      username: `cashier_${Date.now()}`,
      display_name: "Cashier One",
      password: "Cashier123!",
      role: "employee",
      permissions: ["pos"],
    });
    expect(employee.status).toBe(200);
    const employeeId = employee.body.id as string;

    // The history lists it, and the "to settle" filter finds it.
    const unsettled = await apiGet(page, "/api/pos/sessions?limit=50&status=unsettled");
    expect(unsettled.status).toBe(200);
    const row = (unsettled.body.data as Array<Record<string, unknown>>).find((s) => s.id === sessionId);
    expect(row?.shortage).toBe(1500);
    expect(row?.settlement).toBeNull();

    // Charged to the employee.
    const charge = await apiPost(page, `/api/pos/sessions/${sessionId}/shortage`, {
      mode: "staff",
      user_id: employeeId,
      reason: "Missing at closing",
    });
    expect(charge.status).toBe(200);
    // Only once, and not also as an expense.
    const again = await apiPost(page, `/api/pos/sessions/${sessionId}/shortage`, { mode: "expense", name: "Loss" });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe("ALREADY_SETTLED");

    const settledList = await apiGet(page, "/api/pos/sessions?limit=50&status=unsettled");
    expect((settledList.body.data as Array<{ id: string }>).some((s) => s.id === sessionId)).toBe(false);

    const summary = await apiGet(page, `/api/pos/sessions/${sessionId}/summary`);
    expect(summary.body.settlement).toEqual({ kind: "staff", employee_id: employeeId, employee_name: "Cashier One" });

    // It left the drawer in cash.
    let rows = await journalRows(page);
    expect(rows.filter((r) => r.kind === "staff_debt").map((r) => [r.amount, r.bucket])).toEqual([[-1500, "cash"]]);

    let balances = await apiGet(page, "/api/pos/staff-balances");
    expect(balances.body).toEqual([
      expect.objectContaining({ user_id: employeeId, charged: 1500, repaid: 0, balance: 1500 }),
    ]);

    // The employee now has a history: deleting the account is refused cleanly.
    const del = await apiDelete(page, `/api/auth/users/${employeeId}`);
    expect(del.status).toBe(409);
    expect(del.body.code).toBe("USER_HAS_HISTORY");

    // More than is owed is refused; 500 in cash, the rest from wages.
    const over = await apiPost(page, "/api/pos/staff-repayments", {
      user_id: employeeId,
      amount: 2000,
      date: today(),
      method: "especes",
    });
    expect(over.status).toBe(409);
    expect(
      (await apiPost(page, "/api/pos/staff-repayments", { user_id: employeeId, amount: 500, date: today(), method: "especes" }))
        .status
    ).toBe(200);
    const wages = await apiPost(page, "/api/pos/staff-repayments", {
      user_id: employeeId,
      amount: 1000,
      date: today(),
      method: "retenue",
    });
    expect(wages.status).toBe(200);

    // Cash came back; the wage deduction moved no money.
    rows = await journalRows(page);
    expect(rows.filter((r) => r.kind === "staff_repayment").map((r) => r.amount)).toEqual([500]);

    const ledger = await apiGet(page, `/api/pos/staff-balances/${employeeId}`);
    expect(ledger.body.balance).toBe(0);
    expect((ledger.body.entries as Array<{ balance: number }>).map((e) => e.balance)).toEqual([1500, 1000, 0]);

    // The accountant's FEC: charged out of the till onto 425, back into the
    // till in cash, and against wages owed (421) for the deduction. 425 nets
    // to zero, like the employee's balance.
    const fec = await page.request.get(`/api/reports/fec?startDate=${today()}&endDate=${today()}`);
    expect(fec.status()).toBe(200);
    const fecRows = Buffer.from(await fec.body())
      .toString("latin1")
      .split("\r\n")
      .filter(Boolean)
      .slice(1)
      .map((r) => r.split("\t"));
    const amount = (s: string) => Math.round(Number(s.replace(",", ".")) * 100) / 100;
    const staffLines = (account: string) =>
      fecRows.filter((c) => c[4] === account).map((c) => [c[0], amount(c[11]), amount(c[12])]);
    expect(staffLines("425000")).toEqual(
      expect.arrayContaining([
        ["CA", 1500, 0],
        ["CA", 0, 500],
        ["OD", 0, 1000],
      ])
    );
    expect(staffLines("425000")).toHaveLength(3);
    expect(staffLines("421000")).toEqual([["OD", 1000, 0]]);
    const byEcriture = new Map<string, number>();
    for (const c of fecRows) byEcriture.set(c[2], (byEcriture.get(c[2]) ?? 0) + amount(c[11]) * 100 - amount(c[12]) * 100);
    for (const [num, diff] of byEcriture) expect(Math.round(diff), `écriture ${num}`).toBe(0);

    // A repaid charge cannot be taken back until the repayments are.
    const undoRefused = await apiDelete(page, `/api/pos/sessions/${sessionId}/shortage`);
    expect(undoRefused.status).toBe(409);
    expect(undoRefused.body.code).toBe("ALREADY_REPAID");
    expect((await apiDelete(page, `/api/pos/staff-repayments/${wages.body.id}`)).status).toBe(204);
    const cashRepayment = (ledger.body.entries as Array<{ id: string; kind: string; method: string | null }>).find(
      (e) => e.kind === "repayment" && e.method === "especes"
    );
    expect((await apiDelete(page, `/api/pos/staff-repayments/${cashRepayment!.id}`)).status).toBe(204);
    expect((await apiDelete(page, `/api/pos/sessions/${sessionId}/shortage`)).status).toBe(204);

    balances = await apiGet(page, "/api/pos/staff-balances");
    expect(balances.body).toEqual([]);

    // Written off instead: a cash expense carrying the session.
    const writeOff = await apiPost(page, `/api/pos/sessions/${sessionId}/shortage`, {
      mode: "expense",
      name: "Till shortage",
      category_name: "Losses",
    });
    expect(writeOff.status).toBe(200);
    const expenses = await apiGet(page, "/api/expenses");
    const expense = (expenses.body as unknown as Array<Record<string, unknown>>).find((e) => e.name === "Till shortage");
    expect(expense?.amount).toBe(1500);
    expect(expense?.payment_method).toBe("especes");
    expect(expense?.pos_session_id).toBe(sessionId);

    rows = await journalRows(page);
    expect(rows.filter((r) => r.kind === "staff_debt")).toEqual([]);
    expect(rows.filter((r) => r.kind === "expense").map((r) => r.amount)).toEqual([-1500]);

    // Deleting the expense leaves the shortage to settle again.
    expect((await apiDelete(page, `/api/expenses/${expense!.id}`)).status).toBeLessThan(300);
    const back = await apiGet(page, `/api/pos/sessions/${sessionId}/summary`);
    expect(back.body.settlement).toBeNull();
    expect(back.body.shortage).toBe(1500);
  });

  test("nothing to settle on an open session or a drawer that matched", async ({ page }) => {
    const register = await setupRegister(page, `Till ${Date.now()}`);
    const open = await openSession(page, register.id as string, 1000);
    const refusedOpen = await apiPost(page, `/api/pos/sessions/${open.id}/shortage`, { mode: "expense", name: "x" });
    expect(refusedOpen.body.code).toBe("SESSION_OPEN");

    await apiPost(page, "/api/pos/sessions/close", { session_id: open.id, actual_cash: 1000 });
    const refusedEven = await apiPost(page, `/api/pos/sessions/${open.id}/shortage`, { mode: "expense", name: "x" });
    expect(refusedEven.body.code).toBe("NO_SHORTAGE");
  });

  test("an employee without the reports permission cannot read the history", async ({ page }) => {
    const name = `till_${Date.now()}`;
    await apiPost(page, "/api/auth/users", {
      username: name,
      display_name: "Till only",
      password: "TillOnly123!",
      role: "employee",
      permissions: ["pos"],
    });
    const { logOut, logIn } = await import("./helpers");
    await logOut(page);
    await logIn(page, name, "TillOnly123!");
    expect((await apiGet(page, "/api/pos/sessions?limit=10")).status).toBe(403);
    expect((await apiGet(page, "/api/pos/staff-balances")).status).toBe(403);
  });
});
