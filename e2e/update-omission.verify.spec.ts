import { test, expect } from "@playwright/test";
import { signUp } from "./helpers";
import { apiGet, apiPost, apiPut, setupClient, setupProduct, setupSupplier } from "./api-helpers";

/**
 * An update writes only the fields the request carries. Zod 4 fills a
 * .default() even when the request leaves the field out, so a "change the due
 * date" request used to zero the shipping and the discounts, reset the
 * shipping VAT to 20 % and wipe the lines it did not resend.
 */

const day = (offset: number) => new Date(Date.now() + offset * 86_400_000).toISOString().slice(0, 10);
const dateOf = (v: unknown) => String(v).slice(0, 10);

const moneyFields = {
  shipping_cost: 500,
  shipping_tax_rate: 9,
  down_payment_percent: 30,
  down_payment_amount: 120,
  discount_percent: 10,
  discount_amount: 50,
};

function expectMoneyKept(body: Record<string, unknown>) {
  expect(Number(body.shipping_cost)).toBe(500);
  expect(Number(body.shipping_tax_rate)).toBe(9);
  expect(Number(body.down_payment_percent)).toBe(30);
  expect(Number(body.down_payment_amount)).toBe(120);
  expect(Number(body.discount_percent)).toBe(10);
  expect(Number(body.discount_amount)).toBe(50);
}

test("an invoice edit carrying only the due date keeps everything else", async ({ page }) => {
  await signUp(page);
  const client = await setupClient(page, "Omission Invoice Client");
  const made = await apiPost(page, "/api/invoices", {
    client_id: client.id,
    issue_date: day(0),
    due_date: day(30),
    notes: "Keep me",
    is_cash_sale: false,
    ...moneyFields,
    lines: [{ description: "Service", quantity: 2, unit_price: 1000, tax_rate: 19, discount_percent: 5 }],
  });
  expect(made.status).toBe(200);

  const upd = await apiPut(page, `/api/invoices/${made.body.id}`, { due_date: day(45) });
  expect(upd.status).toBe(200);

  const after = (await apiGet(page, `/api/invoices/${made.body.id}`)).body;
  expect(dateOf(after.due_date)).toBe(day(45));
  expect(dateOf(after.issue_date)).toBe(day(0));
  expect(after.notes).toBe("Keep me");
  expect(after.is_cash_sale).toBe(false);
  expectMoneyKept(after);
  expect(after.lines).toHaveLength(1);
  expect(Number((after.lines as { discount_percent: number }[])[0].discount_percent)).toBe(5);
  expect(Number(after.total)).toBe(Number(made.body.total));
});

test("an invoice edit carrying only the shipping recomputes totals from the stored lines", async ({ page }) => {
  await signUp(page);
  const client = await setupClient(page, "Omission Totals Client");
  const made = await apiPost(page, "/api/invoices", {
    client_id: client.id,
    issue_date: day(0),
    due_date: day(30),
    lines: [{ description: "Box", quantity: 1, unit_price: 1000, tax_rate: 0 }],
  });
  expect(made.status).toBe(200);
  expect(Number(made.body.total)).toBe(1000);

  const upd = await apiPut(page, `/api/invoices/${made.body.id}`, { shipping_cost: 100, shipping_tax_rate: 0 });
  expect(upd.status).toBe(200);
  expect(upd.body.lines).toHaveLength(1);
  expect(Number(upd.body.total)).toBe(1100);
});

test("a quote edit carrying only the validity date keeps everything else", async ({ page }) => {
  await signUp(page);
  const client = await setupClient(page, "Omission Quote Client");
  const made = await apiPost(page, "/api/quotes", {
    client_id: client.id,
    status: "SENT",
    issue_date: day(0),
    validity_date: day(30),
    notes: "Keep me",
    ...moneyFields,
    lines: [{ description: "Work", quantity: 3, unit_price: 400, tax_rate: 19 }],
  });
  expect(made.status).toBe(200);

  const upd = await apiPut(page, `/api/quotes/${made.body.id}`, { validity_date: day(60) });
  expect(upd.status).toBe(200);

  const after = (await apiGet(page, `/api/quotes/${made.body.id}`)).body;
  expect(dateOf(after.validity_date)).toBe(day(60));
  expect(after.status).toBe("SENT");
  expect(after.notes).toBe("Keep me");
  expectMoneyKept(after);
  expect(after.lines).toHaveLength(1);
  expect(Number(after.total)).toBe(Number(made.body.total));
});

test("a delivery note edit carrying only the delivery date keeps everything else", async ({ page }) => {
  await signUp(page);
  const client = await setupClient(page, "Omission DN Client");
  const made = await apiPost(page, "/api/delivery-notes", {
    client_id: client.id,
    issue_date: day(0),
    delivery_address: "12 rue des Oliviers",
    notes: "Keep me",
    lines: [{ description: "Crate", quantity: 4, unit: "box" }],
  });
  expect(made.status).toBe(200);

  const upd = await apiPut(page, `/api/delivery-notes/${made.body.id}`, { delivery_date: day(2) });
  expect(upd.status).toBe(200);

  const after = (await apiGet(page, `/api/delivery-notes/${made.body.id}`)).body;
  expect(dateOf(after.delivery_date)).toBe(day(2));
  expect(after.status).toBe("DRAFT");
  expect(after.delivery_address).toBe("12 rue des Oliviers");
  expect(after.notes).toBe("Keep me");
  expect(after.lines).toHaveLength(1);
  expect((after.lines as { unit: string }[])[0].unit).toBe("box");
});

test("a product edit carrying only the price keeps everything else", async ({ page }) => {
  await signUp(page);
  const product = await setupProduct(page, "Omission Product", 1000, {
    tax_rate: 9,
    unit: "kg",
    reference: "OM-1",
    quantity: 5,
    purchase_price: 700,
    prices: [{ label: "Wholesale", price: 900 }],
  });
  expect(product.id).toBeTruthy();

  const upd = await apiPut(page, `/api/products/${product.id}`, { unit_price: 1500 });
  expect(upd.status).toBe(200);

  const after = (await apiGet(page, `/api/products/${product.id}`)).body;
  expect(Number(after.unit_price)).toBe(1500);
  expect(after.designation).toBe("Omission Product");
  expect(Number(after.tax_rate)).toBe(9);
  expect(after.unit).toBe("kg");
  expect(after.reference).toBe("OM-1");
  expect(Number(after.purchase_price)).toBe(700);
  expect(Number(after.quantity)).toBe(5);
  expect(after.prices).toHaveLength(1);
});

test("tag, contact and purchase edits keep what they leave out", async ({ page }) => {
  await signUp(page);

  const tag = await apiPost(page, "/api/tags", { name: "Urgent", color: "red" });
  expect(tag.status).toBe(200);
  const renamed = await apiPut(page, `/api/tags/${tag.body.id}`, { name: "Very urgent" });
  expect(renamed.status).toBe(200);
  expect(renamed.body.color).toBe("red");

  const client = await setupClient(page, "Omission Contact Client");
  const contact = await apiPost(page, "/api/contacts", {
    client_id: client.id,
    name: "Amina",
    email: "amina@example.com",
    is_primary: true,
  });
  expect(contact.status).toBe(200);
  const contactUpd = await apiPut(page, `/api/contacts/${contact.body.id}`, { phone: "0550000000" });
  expect(contactUpd.status).toBe(200);
  expect(contactUpd.body.is_primary).toBe(true);
  expect(contactUpd.body.email).toBe("amina@example.com");
  expect(contactUpd.body.name).toBe("Amina");

  const supplier = await setupSupplier(page, "Omission Supplier");
  const product = await setupProduct(page, "Omission Stock", 100);
  const order = await apiPost(page, "/api/purchases", {
    supplier_id: supplier.id,
    notes: "Keep me",
    lines: [{ product_id: product.id, quantity: 3, unit_price: 50, tax_rate: 19 }],
  });
  expect(order.status).toBe(200);
  const orderUpd = await apiPut(page, `/api/purchases/${order.body.id}`, { order_date: day(-1) });
  expect(orderUpd.status).toBe(200);
  const orderAfter = (await apiGet(page, `/api/purchases/${order.body.id}`)).body;
  expect(orderAfter.notes).toBe("Keep me");
  expect(orderAfter.lines).toHaveLength(1);
  expect(Number(orderAfter.total)).toBe(Number(order.body.total));
});
