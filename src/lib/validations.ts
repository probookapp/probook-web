import { z } from "zod";
import { FISCAL_PROFILE_IDS } from "./fiscal-profiles";
import { REFERENCE_CURRENCY } from "./currencies";
import { EXPENSE_CATEGORY_MAX_LENGTH } from "./expense-categories";
import { POS_PAYMENT_METHODS } from "./pos-payment-methods";
import { EXPENSE_PAYMENT_METHODS, PAYMENT_METHODS, STAFF_REPAYMENT_METHODS, toPaymentMethod } from "./payment-methods";
import { INVOICE_PAYMENT_METHODS, OPERATION_NATURES, VAT_EXEMPTIONS } from "./legal-mentions";
import { CASH_MOVEMENT_TYPES } from "./pos-cash-movements";
import { TAG_COLORS, TAG_MAX_LENGTH, normalizeTagName } from "./tag-colors";
import { MAX_RECURRING_INTERVAL, RECURRING_FREQUENCIES } from "./recurring-schedule";

// ─── Shared helpers ─────────────────────────────────────────────────────────

const optionalString = z.string().nullable().optional();
const optionalEmail = z
  .string()
  .nullable()
  .optional()
  .refine(
    (val) => !val || val.length === 0 || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val),
    { message: "Invalid email format" }
  );
const requiredString = (field: string) => z.string().min(1, `${field} is required`);
// Usernames are handed over by word of mouth and typed on phones: a stray space
// copied along with them must not make an account unreachable. Case is handled
// at lookup (see src/lib/usernames.ts), so what the admin typed is kept as is.
const username = (min = 1) =>
  z.string().trim().min(min, min > 1 ? `Username must be at least ${min} characters` : "Username is required");
// Operational money is Decimal(16,3) (13 integer digits). Cap inputs well below
// that ceiling so an absurd amount returns a clean 400 instead of a Postgres
// numeric-overflow 500 (audit CFG-V1).
const MONEY_MAX = 9_999_999_999;
const positiveNumber = z.coerce.number().min(0, "Must be non-negative").max(MONEY_MAX, "Value is too large");
const percent = z.coerce.number().min(0).max(100, "Must be between 0 and 100");

// ─── Auth ───────────────────────────────────────────────────────────────────

const requiredEmail = z
  .string()
  .min(1, "Email is required")
  .refine((val) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val), {
    message: "Invalid email format",
  });

export const signupSchema = z.object({
  company_name: requiredString("Company name"),
  username: username(3),
  display_name: requiredString("Display name"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  email: requiredEmail,
  // The username was filled in from the email and never touched: a free
  // variant may replace it when it is taken.
  username_auto: z.boolean().optional(),
  // The country the business is in, which sets its VAT scale, identifiers and
  // currency from the first screen. Older clients send nothing (Algeria).
  fiscal_profile: z.enum(FISCAL_PROFILE_IDS).optional(),
  // The code of the referral link the person arrived through, if any.
  referral_code: z.string().trim().max(40).optional(),
});

// Self-service: a logged-in user sets/updates their own email (triggers a fresh
// verification email). Used by accounts created before email was collected.
export const setEmailSchema = z.object({
  email: requiredEmail,
});

// Admin grants or extends a free trial for a tenant, choosing the duration.
export const grantTrialSchema = z.object({
  days: z.coerce.number().int().min(1, "At least 1 day").max(365, "At most 365 days"),
});

// Admin creates a subscription outright for a tenant that never submitted a
// request (manual/offline sale). Prices are centimes, like everywhere else in
// the billing tables.
export const createSubscriptionSchema = z.object({
  tenant_id: requiredString("Tenant"),
  plan_id: requiredString("Plan"),
  billing_cycle: z.enum(["monthly", "yearly"]).default("yearly"),
  currency: optionalString,
  // Optional override of the plan's list price (0 = comped).
  price: z.coerce.number().int().min(0).max(MONEY_MAX).optional(),
  current_period_end: optionalString,
  // Seats bought on this subscription, overriding the plan's max_users quota.
  // Omitted, the offer's own figure applies — the ordinary case.
  seats: z.coerce.number().int().min(1).max(10_000).optional(),
  // Offline sales sometimes need no invoice row (already paid elsewhere).
  create_invoice: z.boolean().optional().default(true),
});

export const loginSchema = z.object({
  username: username(),
  password: requiredString("Password"),
});

const permissionDetailSchema = z.object({
  key: z.string().min(1),
  can_view: z.boolean(),
  can_create: z.boolean(),
  can_edit: z.boolean(),
  can_delete: z.boolean(),
});

export const createUserSchema = z.object({
  username: username(),
  display_name: requiredString("Display name"),
  password: z.string().min(8, "Password must be at least 8 characters"),
  role: z.enum(["admin", "employee"]).default("employee"),
  permissions: z.array(z.string()).optional(),
  permission_details: z.array(permissionDetailSchema).optional(),
});

export const updateUserSchema = z.object({
  username: username(),
  display_name: requiredString("Display name"),
  password: z.string().min(8).optional().or(z.literal("")),
  role: z.enum(["admin", "employee"]),
  is_active: z.boolean(),
  permissions: z.array(z.string()).optional(),
  permission_details: z.array(permissionDetailSchema).optional(),
});

/** A client's, supplier's or the business's usual payment method; "" clears it. */
const optionalDefaultPaymentMethod = z
  .enum(PAYMENT_METHODS)
  .or(z.literal(""))
  .nullable()
  .optional()
  .transform((v) => (v === "" ? null : v));

/**
 * A payment's method. Any vocabulary the app ever wrote (CASH, CHECK, …) is
 * read into the payments' own; "autre"/"other" is refused, since no treasury
 * balance would count the money.
 */
const paymentMethodField = z.preprocess(
  (v) => (typeof v === "string" ? (toPaymentMethod(v) ?? v) : v),
  z.enum(PAYMENT_METHODS, { message: "Payment method is required" })
);

// ─── Clients ────────────────────────────────────────────────────────────────

export const clientSchema = z.object({
  name: requiredString("Name"),
  email: optionalEmail,
  phone: optionalString,
  address: optionalString,
  city: optionalString,
  postal_code: optionalString,
  country: optionalString,
  // Company identifiers: shared storage, labelled per the tenant's fiscal
  // profile (siret -> RC/SIRET, vat_number -> NIF/N° TVA). nis + art are
  // Algeria-only. See src/lib/fiscal-profiles.ts.
  siret: optionalString,
  vat_number: optionalString,
  nis: optionalString,
  art: optionalString,
  // A private individual: decides which legal mentions the invoice owes.
  is_consumer: z.boolean().optional(),
  legal_form: optionalString,
  activity: optionalString,
  notes: optionalString,
  default_payment_method: optionalDefaultPaymentMethod,
});

// ─── Products ───────────────────────────────────────────────────────────────

const productPriceSchema = z.object({
  label: z.string().min(1, "Label is required"),
  price: positiveNumber,
});

export const productSchema = z.object({
  designation: requiredString("Designation"),
  description: optionalString,
  description_html: optionalString,
  unit_price: positiveNumber,
  tax_rate: z.coerce.number().min(0).max(100, "Tax rate must be 0-100"),
  unit: z.string().default("unit"),
  reference: optionalString,
  barcode: optionalString,
  is_service: z.boolean().default(false),
  category_id: optionalString,
  quantity: z.coerce.number().int().min(0).default(0),
  purchase_price: positiveNumber.default(0),
  prices: z.array(productPriceSchema).optional(),
  has_variants: z.boolean().default(false),
});

// An edit writes only what it carries (zod 4 fills a .default() even under
// .partial(), so each defaulted field is redeclared without one). quantity is
// nullable: null, like absent, means "no stock adjustment" — a bare coerce
// would read it as 0 and empty the shelf.
export const updateProductSchema = productSchema.partial().extend({
  unit: z.string().optional(),
  is_service: z.boolean().optional(),
  quantity: z.coerce.number().int().min(0).nullable().optional(),
  purchase_price: positiveNumber.optional(),
  has_variants: z.boolean().optional(),
});

// ─── Product Variants ──────────────────────────────────────────────────────

export const productVariantSchema = z.object({
  name: requiredString("Name"),
  sku: optionalString,
  barcode: optionalString,
  attributes: z.record(z.string(), z.string()).default({}),
  quantity: z.coerce.number().int().min(0).default(0),
  price_override: z.coerce.number().min(0).nullable().optional(),
  is_active: z.boolean().default(true),
});

// Zod 4 keeps defaults on fields left out, so the edit must not reuse the
// create schema: a PUT without quantity would zero the stock, and one without
// is_active (every edit from the variant manager) reactivated the variant.
export const updateProductVariantSchema = productVariantSchema.extend({
  quantity: z.coerce.number().int().min(0).optional(),
  is_active: z.boolean().optional(),
  attributes: z.record(z.string(), z.string()).optional(),
});

// ─── Packs ──────────────────────────────────────────────────────────────────

const bundleComponentSchema = z.object({
  // The pack's own variant this component belongs to; absent means every variant.
  bundle_variant_id: optionalString,
  product_id: requiredString("Product ID"),
  variant_id: optionalString,
  quantity: z.coerce.number().positive("Quantity must be positive"),
});

export const productBundleSchema = z.object({
  components: z.array(bundleComponentSchema).max(100, "A pack holds at most 100 components"),
});

// A pack on a document: the header line and its components share bundle_key.
// See src/lib/bundles.ts.
const bundleLineFields = {
  is_bundle_header: z.boolean().default(false),
  bundle_key: optionalString,
};

// ─── Purchase Orders ───────────────────────────────────────────────────────

const purchaseOrderLineSchema = z.object({
  product_id: requiredString("Product ID"),
  variant_id: optionalString,
  quantity: z.coerce.number().min(0.01, "Quantity must be positive"),
  unit_price: positiveNumber,
  previous_price: z.coerce.number().min(0).nullable().optional(),
  use_average_price: z.boolean().default(false),
  tax_rate: z.coerce.number().min(0).max(100).default(0),
});

export const purchaseOrderSchema = z.object({
  supplier_id: requiredString("Supplier ID"),
  order_date: z.string().optional(),
  location_id: optionalString,
  notes: optionalString,
  lines: z.array(purchaseOrderLineSchema).min(1, "At least one line is required"),
});

// Absent fields keep their stored value; lines, when sent, are the full set.
export const updatePurchaseOrderSchema = purchaseOrderSchema.partial();

export const confirmPurchaseOrderSchema = z.object({
  paid_from_register: z.boolean(),
  register_id: optionalString,
  session_id: optionalString,
});

// ─── Supplier Payments ─────────────────────────────────────────────────────

export const supplierPaymentSchema = z.object({
  amount: z.coerce.number().min(0.01, "Amount must be positive"),
  payment_date: requiredString("Payment date"),
  // Omitted: the supplier's usual method, then the business's (see the route).
  payment_method: z.string().optional(),
  purchase_order_id: optionalString,
  reference: optionalString,
  notes: optionalString,
});

// Signed like the supplier balance: positive adds to what the business owes,
// negative is credit in its favour.
const signedMoney = z.coerce.number().min(-MONEY_MAX, "Value is too large").max(MONEY_MAX, "Value is too large");

export const supplierAdjustmentSchema = z.object({
  amount: signedMoney.refine((v) => Math.abs(v) >= 0.01, "Amount must not be zero"),
  adjustment_date: requiredString("Adjustment date"),
  reason: requiredString("Reason").max(500),
});

const supplierReturnLineSchema = z.object({
  product_id: requiredString("Product ID"),
  variant_id: optionalString,
  purchase_order_line_id: optionalString,
  quantity: z.coerce.number().min(0.01, "Quantity must be positive"),
  unit_price: positiveNumber,
  tax_rate: z.coerce.number().min(0).max(100).default(0),
});

export const supplierReturnSchema = z.object({
  supplier_id: requiredString("Supplier ID"),
  purchase_order_id: optionalString,
  location_id: optionalString,
  return_date: requiredString("Return date"),
  reason: optionalString,
  notes: optionalString,
  lines: z.array(supplierReturnLineSchema).min(1, "At least one line is required"),
});

// ─── Categories ─────────────────────────────────────────────────────────────

export const categorySchema = z.object({
  name: requiredString("Name"),
  description: optionalString,
  parent_id: optionalString,
});

// ─── Tags ───────────────────────────────────────────────────────────────────

// A free label the business invents for itself, on a second axis from the
// document's status. The colour is a key from the fixed palette, never a hex:
// a freely chosen colour has no dark-theme counterpart (src/lib/tag-colors.ts).
export const tagSchema = z.object({
  name: z
    .string()
    .transform(normalizeTagName)
    .refine((v) => v.length > 0, "Tag name is required")
    .refine((v) => v.length <= TAG_MAX_LENGTH, "Tag name is too long"),
  color: z.enum(TAG_COLORS).default("gray"),
});

// A rename must not repaint the tag grey, nor a recolour need the name.
export const updateTagSchema = tagSchema.partial().extend({
  color: z.enum(TAG_COLORS).optional(),
});

// ─── Suppliers ──────────────────────────────────────────────────────────────

export const supplierSchema = z.object({
  name: requiredString("Name"),
  email: optionalEmail,
  phone: optionalString,
  address: optionalString,
  notes: optionalString,
  // Positive when the business owed the supplier before using the app,
  // negative when the supplier owed the business. Omitted keeps the stored one.
  opening_balance: signedMoney.optional(),
  default_payment_method: optionalDefaultPaymentMethod,
});

// ─── Product Suppliers ──────────────────────────────────────────────────────

export const productSupplierSchema = z.object({
  product_id: requiredString("Product ID"),
  supplier_id: requiredString("Supplier ID"),
  purchase_price: positiveNumber.default(0),
});

// ─── Contacts ───────────────────────────────────────────────────────────────

export const contactSchema = z.object({
  client_id: requiredString("Client ID"),
  name: requiredString("Name"),
  role: optionalString,
  email: optionalEmail,
  phone: optionalString,
  is_primary: z.boolean().default(false),
});

export const updateContactSchema = contactSchema.partial().extend({
  is_primary: z.boolean().optional(),
});

// ─── Expenses ───────────────────────────────────────────────────────────────

export const expenseSchema = z.object({
  name: requiredString("Name"),
  amount: positiveNumber,
  date: requiredString("Date"),
  notes: optionalString,
  // Two ways to file an expense under a heading: an existing category, or a
  // name that the server turns into one. The form offers suggestions and free
  // text through the same field, so it sends the name and lets the server
  // decide whether that heading already exists.
  category_id: optionalString,
  category_name: z.string().max(EXPENSE_CATEGORY_MAX_LENGTH, "Category name is too long").nullable().optional(),
  // Optional for older clients (an offline queue replaying an expense made
  // before the field existed); the form always sends it.
  payment_method: z.enum(EXPENSE_PAYMENT_METHODS).nullable().optional(),
});

export const expenseCategorySchema = z.object({
  name: z
    .string()
    .min(1, "Name is required")
    .max(EXPENSE_CATEGORY_MAX_LENGTH, "Category name is too long"),
});

// ─── Document Lines (shared for invoices & quotes) ──────────────────────────

const documentLineSchema = z.object({
  product_id: optionalString,
  // The variant sold, for a product with variants: stock is kept per variant.
  variant_id: optionalString,
  description: requiredString("Line description"),
  description_html: optionalString,
  quantity: z.coerce.number().min(0.01, "Quantity must be positive"),
  unit_price: z.coerce.number().min(0, "Unit price must be non-negative"),
  tax_rate: z.coerce.number().min(0).max(100),
  position: z.number().int().optional(),
  group_name: optionalString,
  is_subtotal_line: z.boolean().default(false),
  // Commercial discount off this line's pre-tax base. See src/lib/document-totals.ts.
  discount_percent: percent.default(0),
  ...bundleLineFields,
});

// The money fields a quote or an invoice edit may carry. No defaults: an edit
// that leaves one out (a "change the due date" action) keeps the stored value
// instead of zeroing the shipping and the discounts.
const documentMoneyUpdateFields = {
  shipping_cost: positiveNumber.optional(),
  shipping_tax_rate: z.coerce.number().min(0).max(100).optional(),
  down_payment_percent: percent.optional(),
  down_payment_amount: positiveNumber.optional(),
  discount_percent: percent.optional(),
  discount_amount: positiveNumber.optional(),
};

// ─── Invoices ───────────────────────────────────────────────────────────────

// Statuses actually used by the app (audit SALE-13). PAID is deliberately NOT
// accepted on create: it only ever comes from the payment/mark-paid endpoints.
const invoiceStatusEnum = z.enum(["DRAFT", "ISSUED", "PAID"]);
const quoteStatusEnum = z.enum(["DRAFT", "SENT", "ACCEPTED", "REFUSED", "EXPIRED"]);
const deliveryNoteStatusEnum = z.enum(["DRAFT", "DELIVERED", "CANCELLED"]);

export const createInvoiceSchema = z.object({
  client_id: requiredString("Client ID"),
  quote_id: optionalString,
  // Creation makes a draft, full stop. Issuing goes through /issue, which is
  // where the integrity hash, the stamp-duty snapshot, the COGS snapshot and
  // the stock decrement happen — all four were silently skipped by an invoice
  // that arrived already "ISSUED" through this door.
  status: z.enum(["DRAFT"]).default("DRAFT"),
  issue_date: requiredString("Issue date"),
  due_date: optionalString,
  notes: optionalString,
  notes_html: optionalString,
  shipping_cost: positiveNumber.default(0),
  shipping_tax_rate: z.coerce.number().min(0).max(100).default(20),
  down_payment_percent: percent.default(0),
  down_payment_amount: positiveNumber.default(0),
  discount_percent: percent.default(0),
  discount_amount: positiveNumber.default(0),
  is_down_payment_invoice: z.boolean().default(false),
  is_cash_sale: z.boolean().optional(),
  stamp_duty_exempt: z.boolean().optional(),
  // Mandatory mention in Algeria (decree 05-468 art. 3); empty means not stated.
  payment_method: z.enum(INVOICE_PAYMENT_METHODS).or(z.literal("")).nullable().optional(),
  // French e-invoicing mentions; empty means "not stated" (nature: derived).
  delivery_address: optionalString,
  operation_nature: z.enum(OPERATION_NATURES).or(z.literal("")).nullable().optional(),
  vat_exemption: z.enum(VAT_EXEMPTIONS).or(z.literal("")).nullable().optional(),
  vat_exemption_note: optionalString,
  parent_quote_id: optionalString,
  // Client-minted dedupe key: offline replays / lost-response retries send the
  // same key and get the already-created invoice back instead of a duplicate.
  idempotency_key: optionalString,
  // Free labels, resolved against the tenant's own tags by the route. Only on
  // create: afterwards they change through PUT /api/<document>/[id]/tags, which
  // works at any status — an issued invoice is immutable, and a document you
  // cannot file is a document you cannot find.
  tag_ids: z.array(z.string()).optional(),
  lines: z.array(documentLineSchema).min(1, "At least one line is required"),
});

// Every field may be left out and then keeps its stored value; lines, when
// sent, are the invoice's full set (each new line takes the line defaults).
export const updateInvoiceSchema = z.object({
  client_id: requiredString("Client ID").optional(),
  // Accepted for backwards compatibility but ignored server-side: only DRAFT
  // invoices are editable and transitions happen via issue/mark-paid.
  status: invoiceStatusEnum.optional(),
  issue_date: requiredString("Issue date").optional(),
  due_date: requiredString("Due date").optional(),
  notes: optionalString,
  notes_html: optionalString,
  ...documentMoneyUpdateFields,
  // No default: the invoice form never sends it, and a default here turned a
  // down-payment invoice (Factur-X 386) back into a plain one on every edit.
  is_down_payment_invoice: z.boolean().optional(),
  is_cash_sale: z.boolean().optional(),
  stamp_duty_exempt: z.boolean().optional(),
  // Mandatory mention in Algeria (decree 05-468 art. 3); empty means not stated.
  payment_method: z.enum(INVOICE_PAYMENT_METHODS).or(z.literal("")).nullable().optional(),
  // French e-invoicing mentions; empty means "not stated" (nature: derived).
  delivery_address: optionalString,
  operation_nature: z.enum(OPERATION_NATURES).or(z.literal("")).nullable().optional(),
  vat_exemption: z.enum(VAT_EXEMPTIONS).or(z.literal("")).nullable().optional(),
  vat_exemption_note: optionalString,
  parent_quote_id: optionalString,
  lines: z.array(documentLineSchema).min(1, "At least one line is required").optional(),
});

// ─── Quotes ─────────────────────────────────────────────────────────────────

export const createQuoteSchema = z.object({
  client_id: requiredString("Client ID"),
  status: quoteStatusEnum.default("DRAFT"),
  // Free labels, resolved against the tenant's own tags by the route. Absent
  // and empty mean different things on update: absent leaves the labels alone,
  // [] clears them.
  tag_ids: z.array(z.string()).optional(),
  issue_date: requiredString("Issue date"),
  validity_date: requiredString("Validity date"),
  notes: optionalString,
  notes_html: optionalString,
  shipping_cost: positiveNumber.default(0),
  shipping_tax_rate: z.coerce.number().min(0).max(100).default(20),
  down_payment_percent: percent.default(0),
  down_payment_amount: positiveNumber.default(0),
  discount_percent: percent.default(0),
  discount_amount: positiveNumber.default(0),
  lines: z.array(documentLineSchema).min(1, "At least one line is required"),
});

// Same rule as updateInvoiceSchema: absent keeps the stored value.
export const updateQuoteSchema = createQuoteSchema.extend({
  client_id: requiredString("Client ID").optional(),
  status: quoteStatusEnum.optional(),
  issue_date: requiredString("Issue date").optional(),
  validity_date: requiredString("Validity date").optional(),
  ...documentMoneyUpdateFields,
  lines: z.array(documentLineSchema).min(1, "At least one line is required").optional(),
});

// ─── Payments ───────────────────────────────────────────────────────────────

export const paymentSchema = z.object({
  invoice_id: requiredString("Invoice ID"),
  amount: z.coerce.number().min(0.01, "Amount must be positive"),
  payment_date: requiredString("Payment date"),
  // "autre" is no longer accepted: no treasury balance would count it.
  payment_method: paymentMethodField,
  reference: optionalString,
  // Article 258 of the Algerian Code du timbre exempts a cheque-settled receipt
  // only if the quittance states the cheque's date, its number and the drawee.
  // Optional here on purpose: whether they are *required* depends on the
  // tenant's fiscal regime, which a schema cannot see. The routes enforce it.
  cheque_date: optionalString,
  cheque_number: optionalString,
  cheque_bank: optionalString,
  notes: optionalString,
  // Client-minted dedupe key: replays of the same recorded payment return the
  // existing row instead of double-crediting the invoice.
  idempotency_key: optionalString,
});

/** A deposit on a quote: a payment without an invoice yet (the quote is in the URL). */
export const quoteDepositSchema = paymentSchema.omit({ invoice_id: true });

// ─── Delivery Notes ─────────────────────────────────────────────────────────

const deliveryNoteLineSchema = z.object({
  product_id: optionalString,
  variant_id: optionalString,
  description: requiredString("Line description"),
  description_html: optionalString,
  quantity: z.coerce.number().min(0.01, "Quantity must be positive"),
  unit: z.string().default("unit"),
  position: z.number().int().optional(),
  ...bundleLineFields,
});

export const createDeliveryNoteSchema = z.object({
  client_id: requiredString("Client ID"),
  quote_id: optionalString,
  invoice_id: optionalString,
  status: deliveryNoteStatusEnum.default("DRAFT"),
  issue_date: requiredString("Issue date"),
  delivery_date: optionalString,
  delivery_address: optionalString,
  notes: optionalString,
  notes_html: optionalString,
  // See createInvoiceSchema: labels on create, then through the tags route.
  tag_ids: z.array(z.string()).optional(),
  lines: z.array(deliveryNoteLineSchema).min(1, "At least one line is required"),
});

// Same rule as updateInvoiceSchema: absent keeps the stored value.
export const updateDeliveryNoteSchema = createDeliveryNoteSchema.extend({
  client_id: requiredString("Client ID").optional(),
  status: deliveryNoteStatusEnum.optional(),
  issue_date: requiredString("Issue date").optional(),
  lines: z.array(deliveryNoteLineSchema).min(1, "At least one line is required").optional(),
});

// ─── POS ────────────────────────────────────────────────────────────────────

const posLineSchema = z.object({
  product_id: optionalString,
  variant_id: optionalString,
  barcode: optionalString,
  designation: requiredString("Designation"),
  quantity: z.coerce.number().min(0.01, "Quantity must be positive"),
  unit_price: positiveNumber,
  tax_rate: z.coerce.number().min(0).max(100).default(0),
  discount_percent: z.coerce.number().min(0).max(100).default(0),
  position: z.number().int().optional(),
  ...bundleLineFields,
});

const posPaymentSchema = z.object({
  payment_method: z.enum(POS_PAYMENT_METHODS, {
    message: `Must be one of ${POS_PAYMENT_METHODS.join(", ")}`,
  }),
  // Zero is allowed: a sale handed over entirely on the client's account
  // records a CREDIT line worth nothing yet.
  amount: z.coerce.number().min(0, "Amount must be non-negative"),
  cash_given: z.coerce.number().nullable().optional(),
  change_given: z.coerce.number().nullable().optional(),
  card_reference: optionalString,
  // Article 258 of the Algerian Code du timbre exempts a cheque-settled receipt
  // only if the quittance states the cheque's date, its number and the drawee.
  // Optional here on purpose: whether they are *required* depends on the
  // tenant's fiscal regime, which a schema cannot see. The routes enforce it.
  cheque_date: optionalString,
  cheque_number: optionalString,
  cheque_bank: optionalString,
});

export const posTransactionSchema = z.object({
  register_id: requiredString("Register ID"),
  session_id: requiredString("Session ID"),
  client_id: optionalString,
  discount_percent: percent.default(0),
  discount_amount: positiveNumber.default(0),
  notes: optionalString,
  idempotency_key: optionalString,
  lines: z.array(posLineSchema).min(1, "At least one line is required"),
  payments: z.array(posPaymentSchema).min(1, "At least one payment is required"),
});

export const posSessionCloseSchema = z.object({
  session_id: requiredString("Session ID"),
  actual_cash: z.coerce.number().optional(),
  notes: optionalString,
});

export const posCashMovementSchema = z.object({
  session_id: requiredString("Session ID"),
  movement_type: z.enum(CASH_MOVEMENT_TYPES, { message: "Must be IN or OUT" }),
  amount: z.coerce.number().min(0.01, "Amount must be positive"),
  reason: requiredString("Reason"),
  reference: optionalString,
  // The owner taking cash from (or putting cash into) the drawer: recorded as
  // a treasury movement as well, never as an expense. Admin only.
  owner: z.boolean().optional(),
});

/** Giving an operation recorded with no known method ("autre") a real one. */
export const UNCLASSIFIED_KINDS = ["payment", "expense", "supplier_payment"] as const;
export const reclassifyMethodSchema = z.object({
  kind: z.enum(UNCLASSIFIED_KINDS),
  id: z.string().min(1),
  method: z.enum(PAYMENT_METHODS),
});

/** An owner's drawing (OUT) or contribution (IN): moves the treasury, not the profit. */
export const treasuryMovementSchema = z.object({
  direction: z.enum(CASH_MOVEMENT_TYPES, { message: "Must be IN or OUT" }),
  amount: z.coerce.number().min(0.01, "Amount must be positive"),
  date: requiredString("Date").refine((v) => /^\d{4}-\d{2}-\d{2}$/.test(v), "Date must be YYYY-MM-DD"),
  reason: requiredString("Reason"),
  method: z.enum(PAYMENT_METHODS, { message: "Payment method is required" }),
  notes: optionalString,
});

/** Settling a closed session's shortage: written off, or charged to someone. */
export const posShortageSchema = z.discriminatedUnion("mode", [
  z.object({
    mode: z.literal("expense"),
    name: requiredString("Name").max(200, "Name is too long"),
    category_name: z.string().max(EXPENSE_CATEGORY_MAX_LENGTH, "Category name is too long").nullable().optional(),
  }),
  z.object({
    mode: z.literal("staff"),
    user_id: requiredString("Employee"),
    reason: z.string().max(500, "Reason is too long").nullable().optional(),
  }),
]);

export const staffRepaymentSchema = z.object({
  user_id: requiredString("Employee"),
  amount: z.coerce.number().min(0.01, "Amount must be positive").max(MONEY_MAX, "Value is too large"),
  date: requiredString("Date"),
  method: z.enum(STAFF_REPAYMENT_METHODS),
  notes: z.string().max(500, "Notes are too long").nullable().optional(),
});

// ─── Settings ───────────────────────────────────────────────────────────────

export const settingsSchema = z.object({
  company_name: optionalString,
  address: optionalString,
  city: optionalString,
  postal_code: optionalString,
  country: optionalString,
  phone: optionalString,
  email: optionalEmail,
  website: optionalString,
  siret: optionalString,
  vat_number: optionalString,
  nis: optionalString,
  art: optionalString,
  fiscal_profile: z.enum(FISCAL_PROFILE_IDS).optional(),
  logo_path: optionalString,
  default_tax_rate: z.coerce.number().min(0).max(100).optional(),
  default_payment_terms: z.coerce.number().int().min(0).optional(),
  default_payment_method: z.enum(PAYMENT_METHODS).optional(),
  invoice_prefix: optionalString,
  quote_prefix: optionalString,
  next_invoice_number: z.coerce.number().int().min(1).optional(),
  next_quote_number: z.coerce.number().int().min(1).optional(),
  legal_mentions: optionalString,
  legal_mentions_html: optionalString,
  bank_details: optionalString,
  delivery_note_prefix: optionalString,
  next_delivery_note_number: z.coerce.number().int().min(1).optional(),
  currency: optionalString,
  // Point of Sale
  pos_ticket_prefix: optionalString,
  pos_auto_print_receipt: z.boolean().optional(),
  pos_show_stock_warning: z.boolean().optional(),
  pos_low_stock_threshold: z.coerce.number().int().min(0).optional(),
  // Taxes: stamp duty (droit de timbre) — rate and threshold are configurable
  stamp_duty_enabled: z.boolean().optional(),
  stamp_duty_rate: z.coerce.number().min(0).max(100).optional(),
  stamp_duty_threshold: z.coerce.number().min(0).optional(),
  // Whether a pack lists its components on quote and invoice PDFs.
  print_bundle_detail: z.boolean().optional(),
  // Legal identity and invoice mentions (src/lib/legal-mentions.ts).
  legal_form: optionalString,
  share_capital: z.coerce.number().min(0).max(MONEY_MAX).nullable().optional(),
  activity: optionalString,
  vat_franchise: z.boolean().optional(),
  late_penalty_rate: optionalString,
  early_payment_discount: optionalString,
  vat_on_debits: z.boolean().optional(),
  // Payment reminders: "1,15,30" (days after the due date) and automatic sending.
  reminder_steps: z.string().regex(/^\s*\d{1,3}(\s*[,;]\s*\d{1,3})*\s*$/).optional(),
  auto_send_reminders: z.boolean().optional(),
  // Owner's dashboard card order/visibility (persisted cross-device).
  dashboard_layout: z.record(z.string(), z.unknown()).nullable().optional(),
}).partial();

// ─── Admin: Plans ───────────────────────────────────────────────────────────

const planPriceSchema = z.object({
  currency: requiredString("Currency"),
  monthly_price: z.coerce.number().int().min(0),
  yearly_price: z.coerce.number().int().min(0),
});

export const createPlanSchema = z.object({
  slug: requiredString("Slug"),
  name: requiredString("Name"),
  description: optionalString,
  name_translations: z.any().optional(),
  description_translations: z.any().optional(),
  monthly_price: z.coerce.number().int().min(0, "Monthly price must be non-negative"),
  yearly_price: z.coerce.number().int().min(0, "Yearly price must be non-negative"),
  currency: z.string().default(REFERENCE_CURRENCY),
  sort_order: z.coerce.number().int().default(0),
  // Archiving a plan is a deactivation, never a delete: subscriptions and
  // invoices keep pointing at it. The dashboard toggle used to send this field
  // into a schema that dropped it, so deactivating silently did nothing.
  is_active: z.boolean().optional(),
  prices: z.array(planPriceSchema).optional(),
  quotas: z.array(z.object({
    quota_key: z.string().min(1),
    limit_value: z.coerce.number().int().min(0),
  })).optional(),
  // Which feature flags this plan includes (the entitlement map).
  feature_ids: z.array(z.string()).optional(),
});

// Zod 4 keeps a field's .default() under .partial(): an update that leaves the
// field out would get the default written back. Each defaulted field is made
// plainly optional here, so an update only ever touches what it sends.
export const updatePlanSchema = createPlanSchema.partial().extend({
  currency: z.string().optional(),
  sort_order: z.coerce.number().int().optional(),
});

// ─── Admin: Coupons ─────────────────────────────────────────────────────────

const couponFields = z.object({
  code: requiredString("Code"),
  discount_type: z.enum(["percentage", "fixed"], { message: "Must be 'percentage' or 'fixed'" }),
  discount_value: z.coerce.number().int().min(1, "Discount value must be positive"),
  currency: z.string().default(REFERENCE_CURRENCY),
  max_uses: z.coerce.number().int().min(1).nullable().optional(),
  expires_at: optionalString,
  is_active: z.boolean().default(true),
  plan_ids: z.array(z.string()).optional(),
});

// A percentage coupon's value is a percent, so it can't exceed 100 (audit CFG-V3).
const couponPercentWithinBounds = (v: { discount_type?: string; discount_value?: number }) =>
  v.discount_type !== "percentage" || v.discount_value === undefined || v.discount_value <= 100;
const couponPercentMsg = {
  message: "A percentage discount cannot exceed 100",
  path: ["discount_value"] as string[],
};

export const createCouponSchema = couponFields.refine(couponPercentWithinBounds, couponPercentMsg);
// Same zod 4 trap as updatePlanSchema: no default may fill a field left out.
export const updateCouponSchema = couponFields
  .partial()
  .extend({ currency: z.string().optional(), is_active: z.boolean().optional() })
  .refine(couponPercentWithinBounds, couponPercentMsg);

// ─── Admin: Feature Flags ───────────────────────────────────────────────────

export const createFeatureSchema = z.object({
  key: requiredString("Key"),
  name: requiredString("Name"),
  description: optionalString,
  name_translations: z.any().optional(),
  description_translations: z.any().optional(),
  is_global: z.boolean().default(true),
  // What this module costs on its own, per month, in centimes. Null keeps it
  // out of the à la carte composer entirely — a module nobody priced must not
  // appear there at zero. See src/lib/alacarte.ts.
  unit_price: z.coerce.number().int().min(0).max(MONEY_MAX).nullable().optional(),
  plan_ids: z.array(z.string()).optional(),
});

// Same zod 4 trap as updatePlanSchema: a PUT carrying only plan_ids used to
// reset is_global to true and open a restricted module to every client.
export const updateFeatureSchema = createFeatureSchema.partial().extend({
  is_global: z.boolean().optional(),
});

/**
 * A currency the catalogue can be published in.
 *
 * `per_dzd` is how much of it one dinar buys — a small positive number for a
 * stronger currency. `round_to` is the step converted prices land on, in minor
 * units: 100 rounds to a whole euro, 50 to fifty cents.
 */
export const currencyRateSchema = z.object({
  code: z
    .string()
    .trim()
    .regex(/^[A-Za-z]{3}$/, "Use a three-letter ISO 4217 code, e.g. EUR"),
  // Bounded on both sides: a zero rate would publish everything free, and an
  // absurd one would publish a price nobody could read as a mistake.
  per_dzd: z.coerce.number().positive().max(1000),
  round_to: z.coerce.number().int().min(1).max(100_000).optional(),
});

// ─── Admin: Announcements ───────────────────────────────────────────────────

export const createAnnouncementSchema = z.object({
  title: requiredString("Title"),
  body: requiredString("Body"),
  body_html: optionalString,
  target_type: z.enum(["all", "plan", "tenant", "trial"]).default("all"),
  target_id: optionalString,
  published_at: optionalString,
  expires_at: optionalString,
});

// Same zod 4 trap as updatePlanSchema: an edit leaving target_type out used to
// send a tenant-targeted announcement to everyone.
export const updateAnnouncementSchema = createAnnouncementSchema.partial().extend({
  target_type: z.enum(["all", "plan", "tenant", "trial"]).optional(),
});

// ─── Admin: Tenants ─────────────────────────────────────────────────────────

export const updateTenantSchema = z.object({
  name: optionalString,
  slug: optionalString,
}).refine((data) => data.name || data.slug, {
  message: "At least one field (name or slug) must be provided",
});

// ─── Auth: Additional ──────────────────────────────────────────────────────

export const changePasswordSchema = z.object({
  current_password: requiredString("Current password"),
  new_password: z.string().min(8, "Password must be at least 8 characters"),
});

export const forgotPasswordSchema = z.object({
  email: z.string().min(1, "Email is required").refine(
    (val) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val),
    { message: "Invalid email format" }
  ),
});

export const resetPasswordSchema = z.object({
  token: requiredString("Token"),
  password: z.string().min(8, "Password must be at least 8 characters"),
});

export const verifyEmailSchema = z.object({
  token: requiredString("Token"),
});

export const totpDisableSchema = z.object({
  password: requiredString("Password"),
});

export const totpVerifySchema = z.object({
  challenge_token: requiredString("Challenge token"),
  code: requiredString("Code"),
});

export const totpVerifySetupSchema = z.object({
  code: requiredString("Code"),
});

// ─── Admin: Additional ─────────────────────────────────────────────────────

export const adminLoginSchema = z.object({
  username: requiredString("Username"),
  password: requiredString("Password"),
});

export const createPlatformAdminSchema = z.object({
  username: requiredString("Username"),
  email: z.string().min(1, "Email is required").refine(
    (val) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val),
    { message: "Invalid email format" }
  ),
  password: z.string().min(6, "Password must be at least 6 characters"),
  display_name: optionalString,
  role: z.enum(["super_admin", "support_agent"]).default("support_agent"),
});

export const updatePlatformAdminSchema = z.object({
  username: optionalString,
  display_name: optionalString,
  email: optionalEmail,
  role: z.enum(["super_admin", "support_agent"]).optional(),
  is_active: z.boolean().optional(),
  password: z.string().min(6).optional(),
}).partial();

export const adminResetPasswordSchema = z.object({
  new_password: z.string().min(8, "Password must be at least 8 characters"),
});

export const createDataRequestSchema = z.object({
  tenant_id: requiredString("Tenant ID"),
  request_type: z.enum(["export", "deletion"], { message: "Must be 'export' or 'deletion'" }),
  notes: optionalString,
});

export const updateTenantFeaturesSchema = z.object({
  // `enabled: null` means "back to inherit" — the override row is removed so
  // the plan default applies again. Without it, forcing a feature on or off
  // for a tenant was a one-way door.
  features: z.array(z.object({
    feature_id: requiredString("Feature ID"),
    enabled: z.boolean().nullable(),
  })),
});

export const markInvoicePaidSchema = z.object({
  payment_method: optionalString,
}).optional();

export const subscriptionRequestApproveSchema = z.object({
  admin_notes: optionalString,
}).optional();

export const subscriptionRequestRejectSchema = z.object({
  admin_notes: optionalString,
}).optional();

// ─── Subscription ──────────────────────────────────────────────────────────

export const subscriptionRequestSchema = z
  .object({
    // Optional because a composed offer has no plan yet: the server mints one
    // from `custom` below. Exactly one of the two must be present.
    plan_id: optionalString,
    billing_cycle: requiredString("Billing cycle"),
    request_type: z.enum(["new", "upgrade", "downgrade", "renewal"], { message: "Invalid request type" }),
    coupon_code: optionalString,
    /** The currency the offer was quoted in; the offer's own when absent. */
    currency: optionalString,
    /** An offer composed module by module. See lib/alacarte.ts. */
    custom: z
      .object({
        feature_keys: z.array(z.string().min(1)).max(50),
        seats: z.coerce.number().int().min(1).max(10_000),
      })
      .optional(),
  })
  .refine((d) => !!d.plan_id !== !!d.custom, {
    message: "Provide either a plan to subscribe to or a composition, not both",
    path: ["plan_id"],
  });

export const validateCouponSchema = z.object({
  code: requiredString("Coupon code"),
  plan_id: requiredString("Plan ID"),
  billing_cycle: z.enum(["monthly", "yearly"]).default("yearly"),
  /** The currency the offers were quoted in; the catalogue's own when absent. */
  currency: optionalString,
});

// ─── Invoices: Additional ──────────────────────────────────────────────────

// The api-adapter sends a bare array of IDs while older callers send
// { delivery_note_ids: [...] } — accept both, normalized to the object form.
export const invoiceFromDeliveryNotesSchema = z.union([
  z.object({
    delivery_note_ids: z.array(z.string()).min(1, "At least one delivery note ID is required"),
  }),
  z
    .array(z.string())
    .min(1, "At least one delivery note ID is required")
    .transform((ids) => ({ delivery_note_ids: ids })),
]);

export const invoiceMarkPaidSchema = z.object({
  // Omitted: the invoice's own mention, its client's usual method, then the
  // business's — never "autre", which no treasury balance counts.
  payment_method: z.string().optional(),
  reference: optionalString,
  notes: optionalString,
}).optional();

// ─── Payments: Update ──────────────────────────────────────────────────────

export const updatePaymentSchema = z.object({
  amount: z.coerce.number().min(0.01, "Amount must be positive"),
  payment_date: requiredString("Payment date"),
  // "autre" is no longer accepted: no treasury balance would count it.
  payment_method: paymentMethodField,
  reference: optionalString,
  notes: optionalString,
});

// ─── Reminders ─────────────────────────────────────────────────────────────

export const reminderSchema = z.object({
  reminder_type: requiredString("Reminder type"),
  document_type: requiredString("Document type"),
  document_id: requiredString("Document ID"),
  scheduled_date: requiredString("Scheduled date"),
  message: optionalString,
});

// ─── Settings: App ─────────────────────────────────────────────────────────

export const appSettingsSchema = z.object({
  app_language: optionalString,
  app_theme: optionalString,
  currency: optionalString,
}).partial();

// ─── Product Suppliers: Update ─────────────────────────────────────────────

// An edit that leaves the price out keeps it rather than zeroing it.
export const updateProductSupplierSchema = z.object({
  product_id: requiredString("Product ID").optional(),
  supplier_id: requiredString("Supplier ID").optional(),
  purchase_price: positiveNumber.optional(),
});

export const updateProductSupplierPriceSchema = z.object({
  purchase_price: positiveNumber,
});

// ─── POS: Registers ────────────────────────────────────────────────────────

export const posRegisterSchema = z.object({
  name: requiredString("Name"),
  location: optionalString,
  location_id: optionalString,
  is_active: z.boolean().default(true),
});

export const updatePosRegisterSchema = z.object({
  name: requiredString("Name"),
  location: optionalString,
  location_id: optionalString,
  is_active: z.boolean(),
});

// ─── POS: Printers ─────────────────────────────────────────────────────────

export const posPrinterSchema = z.object({
  printer_name: requiredString("Printer name"),
  connection_type: requiredString("Connection type"),
  connection_address: requiredString("Connection address"),
  register_id: optionalString,
  paper_width: z.coerce.number().int().default(80),
  is_default: z.boolean().default(false),
  is_active: z.boolean().default(true),
});

// Absent keeps the stored value: a toggle need not resend the whole printer.
export const updatePosPrinterSchema = posPrinterSchema.partial().extend({
  paper_width: z.coerce.number().int().optional(),
  is_default: z.boolean().optional(),
  is_active: z.boolean().optional(),
});

// ─── POS: Sessions ─────────────────────────────────────────────────────────

export const posSessionOpenSchema = z.object({
  register_id: requiredString("Register ID"),
  opening_float: z.coerce.number().min(0).default(0),
  notes: optionalString,
});

// ─── POS: Transaction Cancel ───────────────────────────────────────────────

export const posTransactionCancelSchema = z.object({
  reason: optionalString,
}).optional();

// ─── Batch Delete ──────────────────────────────────────────────────────────

export const batchDeleteSchema = z.array(z.string().min(1)).min(1, "At least one ID is required");

// ─── Credit Notes ──────────────────────────────────────────────────────────

const creditNoteLineSchema = z.object({
  product_id: optionalString,
  variant_id: optionalString,
  description: requiredString("Line description"),
  quantity: z.coerce.number().min(0.01, "Quantity must be positive"),
  unit_price: z.coerce.number().min(0, "Unit price must be non-negative"),
  tax_rate: z.coerce.number().min(0).max(100).default(0),
});

export const createCreditNoteSchema = z.object({
  client_id: requiredString("Client ID"),
  invoice_id: optionalString,
  issue_date: requiredString("Issue date"),
  reason: optionalString,
  notes: optionalString,
  restock: z.boolean().default(false),
  lines: z.array(creditNoteLineSchema).min(1, "At least one line is required"),
});

export const posRefundSchema = z.object({
  transaction_id: requiredString("Transaction ID"),
  session_id: optionalString,
  reason: optionalString,
  notes: optionalString,
  restock: z.boolean().default(false),
  lines: z.array(creditNoteLineSchema).min(1, "At least one line is required"),
});

// ─── Import Backup ─────────────────────────────────────────────────────────

export const importBackupSchema = z.object({
  version: z.any(),
  // Whether the payload is authoritative about product photos (?include_photos=1).
  // MUST be declared: Zod strips undeclared keys, which would silently make every
  // restore look photo-less and skip the "don't destroy existing photos" guard.
  includes_photos: z.any().optional(),
  locations: z.array(z.any()).optional(),
  product_categories: z.array(z.any()).optional(),
  products: z.array(z.any()).optional(),
  product_variants: z.array(z.any()).optional(),
  product_prices: z.array(z.any()).optional(),
  clients: z.array(z.any()).optional(),
  client_contacts: z.array(z.any()).optional(),
  suppliers: z.array(z.any()).optional(),
  product_suppliers: z.array(z.any()).optional(),
  pos_registers: z.array(z.any()).optional(),
  pos_printer_configs: z.array(z.any()).optional(),
  pos_sessions: z.array(z.any()).optional(),
  pos_transactions: z.array(z.any()).optional(),
  pos_cash_movements: z.array(z.any()).optional(),
  quotes: z.array(z.any()).optional(),
  invoices: z.array(z.any()).optional(),
  payments: z.array(z.any()).optional(),
  delivery_notes: z.array(z.any()).optional(),
  credit_notes: z.array(z.any()).optional(),
  purchase_orders: z.array(z.any()).optional(),
  supplier_payments: z.array(z.any()).optional(),
  supplier_adjustments: z.array(z.any()).optional(),
  supplier_returns: z.array(z.any()).optional(),
  stock_levels: z.array(z.any()).optional(),
  stock_movements: z.array(z.any()).optional(),
  stock_transfers: z.array(z.any()).optional(),
  expenses: z.array(z.any()).optional(),
  reminders: z.array(z.any()).optional(),
  // EVERY key the restore reads must be declared here: zod STRIPS undeclared
  // keys, so a missing entry does not error — it silently yields an empty list
  // and the table restores as nothing. That has bitten us once already.
  users: z.array(z.any()).optional(),
  user_permissions: z.array(z.any()).optional(),
  settings: z.any().optional(),
  // v3.1 content-addressed media: { "<sha256hex>": "<base64>" }.
  assets: z.any().optional(),
});

// Recurring invoices. Dates are calendar days ("YYYY-MM-DD"); the end
// conditions are optional and may both be set (whichever comes first).
const calendarDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Expected a date (YYYY-MM-DD)");
const recurringRhythm = {
  frequency: z.enum(RECURRING_FREQUENCIES),
  interval: z.coerce.number().int().min(1).max(MAX_RECURRING_INTERVAL).optional(),
  next_run_date: calendarDay,
  end_date: calendarDay.nullable().optional(),
  max_occurrences: z.coerce.number().int().min(1).max(1000).nullable().optional(),
  auto_issue: z.boolean().optional(),
};

export const createRecurringInvoiceSchema = z.object({
  invoice_id: requiredString("Invoice ID"),
  ...recurringRhythm,
});

// Absent keeps the stored value. Changing the rhythm or the next date
// re-anchors the series; status pauses or resumes it.
export const updateRecurringInvoiceSchema = z.object({
  frequency: recurringRhythm.frequency.optional(),
  interval: recurringRhythm.interval,
  next_run_date: calendarDay.optional(),
  end_date: recurringRhythm.end_date,
  max_occurrences: recurringRhythm.max_occurrences,
  auto_issue: recurringRhythm.auto_issue,
  status: z.enum(["ACTIVE", "PAUSED"]).optional(),
});
