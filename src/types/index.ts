import type { CatalogBundleComponent } from "@/lib/bundles";

// Client types
export interface Client {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  postal_code: string | null;
  country: string | null;
  siret: string | null;
  vat_number: string | null;
  nis: string | null;
  art: string | null;
  /** A private individual, not a business (see src/lib/legal-mentions.ts). */
  is_consumer: boolean;
  legal_form: string | null;
  activity: string | null;
  notes: string | null;
  /** How this client usually pays (src/lib/payment-methods.ts PAYMENT_METHODS). */
  default_payment_method?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateClientInput {
  name: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  city?: string | null;
  postal_code?: string | null;
  country?: string | null;
  siret?: string | null;
  vat_number?: string | null;
  nis?: string | null;
  art?: string | null;
  is_consumer?: boolean;
  legal_form?: string | null;
  activity?: string | null;
  notes?: string | null;
  default_payment_method?: string | null;
}

export interface UpdateClientInput extends CreateClientInput {
  id: string;
}

// Client statement / ledger types
export interface StatementEntry {
  date: string;
  type: "invoice" | "payment" | "credit_note";
  reference: string;
  debit: number;
  credit: number;
  running_balance: number;
}

export interface ClientStatement {
  client: { id: string; name: string };
  start_date: string | null;
  end_date: string | null;
  opening_balance: number;
  entries: StatementEntry[];
  totals: {
    total_invoiced: number;
    total_paid: number;
    total_credited: number;
    closing_balance: number;
  };
}

export interface ClientBalance {
  client_id: string;
  balance: number;
}

// Product Category types
export interface ProductCategory {
  id: string;
  name: string;
  description: string | null;
  parent_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateProductCategoryInput {
  name: string;
  description?: string | null;
  parent_id?: string | null;
}

export interface UpdateProductCategoryInput extends CreateProductCategoryInput {
  id: string;
}

// Product types
export interface ProductPrice {
  id: string;
  product_id: string;
  label: string;
  price: number;
  created_at: string;
  updated_at: string;
}

export interface Product {
  id: string;
  designation: string;
  description: string | null;
  description_html: string | null;
  unit_price: number;
  tax_rate: number;
  unit: string;
  reference: string | null;
  barcode: string | null;
  is_service: boolean;
  // Phase 3: Category and photo
  category_id: string | null;
  photo_path: string | null;
  // Stock management
  quantity: number | null;
  purchase_price: number | null;
  // Multi-tier pricing
  prices?: ProductPrice[];
  // Variants
  has_variants: boolean;
  /** With variants, `quantity` is the stock held on none of them; this is the stock on all of them. */
  variants_quantity?: number;
  variants?: ProductVariant[];
  /**
   * A pack: sold as one line, made of the products in bundle_components. Its
   * quantity (and its variants') is what its components can make up, or null
   * when it is made of services only.
   */
  is_bundle?: boolean;
  bundle_components?: CatalogBundleComponent[];
  created_at: string;
  updated_at: string;
}

export interface ProductBundle {
  is_bundle: boolean;
  components: CatalogBundleComponent[];
}

export interface BundleComponentInput {
  bundle_variant_id: string | null;
  product_id: string;
  variant_id: string | null;
  quantity: number;
}

export interface ProductVariant {
  id: string;
  product_id: string;
  name: string;
  sku: string | null;
  barcode: string | null;
  attributes: Record<string, string>;
  quantity: number;
  price_override: number | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CreateProductVariantInput {
  name: string;
  sku?: string | null;
  barcode?: string | null;
  attributes: Record<string, string>;
  quantity?: number;
  price_override?: number | null;
}

export interface UpdateProductVariantInput extends CreateProductVariantInput {
  id: string;
  is_active?: boolean;
}

export interface CreateProductInput {
  designation: string;
  description?: string | null;
  description_html?: string | null;
  unit_price: number;
  tax_rate: number;
  unit: string;
  reference?: string | null;
  barcode?: string | null;
  is_service: boolean;
  category_id?: string | null;
  quantity?: number | null;
  purchase_price?: number | null;
  prices?: { label: string; price: number }[];
  has_variants?: boolean;
}

export interface UpdateProductInput extends CreateProductInput {
  id: string;
}

// Purchase Order types
export type { PurchaseOrderStatus };
export type PurchasePaymentStatus = "UNPAID" | "PARTIAL" | "PAID";

export interface PurchaseOrder {
  id: string;
  order_number: string;
  supplier_id: string;
  supplier?: Supplier;
  status: PurchaseOrderStatus;
  order_date: string;
  confirmed_date: string | null;
  location_id: string | null;
  paid_from_register: boolean;
  register_id: string | null;
  session_id: string | null;
  payment_status: PurchasePaymentStatus;
  subtotal: number;
  tax_amount: number;
  total: number;
  notes: string | null;
  lines: PurchaseOrderLine[];
  payments?: SupplierPayment[];
  created_at: string;
  updated_at: string;
}

export interface PurchaseOrderLine {
  id: string;
  order_id: string;
  product_id: string;
  variant_id: string | null;
  quantity: number;
  received_quantity: number;
  unit_price: number;
  previous_price: number | null;
  use_average_price: boolean;
  subtotal: number;
  tax_rate: number;
  tax_amount: number;
  total: number;
  product?: Product;
  variant?: ProductVariant;
}

export interface CreatePurchaseOrderInput {
  supplier_id: string;
  order_date?: string;
  location_id?: string | null;
  notes?: string | null;
  lines: CreatePurchaseOrderLineInput[];
}

export interface CreatePurchaseOrderLineInput {
  product_id: string;
  variant_id?: string | null;
  quantity: number;
  unit_price: number;
  previous_price?: number | null;
  use_average_price?: boolean;
  tax_rate?: number;
}

export interface UpdatePurchaseOrderInput extends CreatePurchaseOrderInput {
  id: string;
}

export interface ConfirmPurchaseOrderInput {
  paid_from_register: boolean;
  register_id?: string | null;
  session_id?: string | null;
  /** Paid on receipt without the till: CASH, CHECK, BANK_TRANSFER or OTHER. */
  payment_method?: "CASH" | "CHECK" | "BANK_TRANSFER" | "OTHER" | null;
  /** Partial receipt: cumulative received quantity per line. Omit to receive all. */
  lines?: { line_id: string; received_quantity: number }[];
}

// Inventory / stock ledger types
export type StockMovementType =
  | "initial"
  | "sale"
  | "purchase"
  | "adjustment"
  | "return"
  | "transfer_in"
  | "transfer_out"
  | "supplier_return";

export interface StockMovement {
  id: string;
  product_id: string;
  variant_id: string | null;
  variant_name: string | null;
  type: StockMovementType;
  quantity_change: number;
  balance_after: number;
  reason: string | null;
  reference_type: string | null;
  reference_id: string | null;
  user_id: string | null;
  created_at: string;
}

export interface AdjustStockInput {
  variant_id?: string | null;
  location_id?: string | null;
  new_quantity?: number;
  quantity_change?: number;
  reason?: string | null;
}

export interface StockAdjustmentResult {
  product_id: string;
  variant_id: string | null;
  new_balance: number;
}

export interface LowStockItem {
  product_id: string;
  designation: string;
  reference: string | null;
  variant_id: string | null;
  variant_name: string | null;
  quantity: number;
  threshold: number;
}

/** An article the live quotes promise in greater quantity than the shelves hold. */
export interface QuoteRestockItem {
  product_id: string;
  designation: string;
  reference: string | null;
  unit: string;
  variant_id: string | null;
  variant_name: string | null;
  quantity_quoted: number;
  quantity_in_stock: number;
  missing: number;
  quotes: {
    id: string;
    quote_number: string;
    status: string;
    client_name: string;
    quantity: number;
  }[];
}

export interface InventoryValuationRow {
  product_id: string;
  designation: string;
  reference: string | null;
  quantity: number;
  purchase_price: number;
  stock_value: number;
}

// Per-location on-hand for a single product (GET /api/products/[id]/stock-levels).
export interface ProductLocationStock {
  location_id: string;
  location_name: string;
  location_type: string;
  quantity: number;
  variants: {
    variant_id: string;
    variant_name: string | null;
    quantity: number;
  }[];
}

export interface SupplierPayment {
  id: string;
  supplier_id: string;
  purchase_order_id: string | null;
  amount: number;
  payment_date: string;
  payment_method: string;
  reference: string | null;
  notes: string | null;
  /** Cash taken from a till when the goods were received. */
  from_register: boolean;
  purchase_order?: { id: string; order_number: string } | null;
  created_at: string;
}

export interface CreateSupplierPaymentInput {
  amount: number;
  payment_date: string;
  payment_method: string;
  purchase_order_id?: string | null;
  reference?: string | null;
  notes?: string | null;
}

/** A received order not fully settled yet, with what is left on it. */
export interface SupplierUnpaidOrder {
  id: string;
  order_number: string;
  order_date: string;
  status: string;
  payment_status: string;
  total: number;
  amount_settled: number;
  remaining: number;
}

/**
 * The supplier's account. One sign throughout: balance > 0 is what the
 * business owes, balance < 0 is credit the supplier holds for it.
 */
export interface SupplierCreditSummary {
  supplier_id: string;
  supplier_name: string;
  opening_balance: number;
  total_owed: number;
  total_adjustments: number;
  total_paid: number;
  total_returned: number;
  balance: number;
  unpaid_orders: SupplierUnpaidOrder[];
}

export interface SupplierBalance {
  supplier_id: string;
  balance: number;
}

export interface SupplierAdjustment {
  id: string;
  supplier_id: string;
  /** Positive adds to what the business owes, negative is credit in its favour. */
  amount: number;
  adjustment_date: string;
  reason: string;
  created_at: string;
}

export interface CreateSupplierAdjustmentInput {
  amount: number;
  adjustment_date: string;
  reason: string;
}

export type SupplierLedgerType = "opening" | "order" | "adjustment" | "payment" | "return";

export interface SupplierStatementEntry {
  date: string;
  type: SupplierLedgerType;
  reference: string;
  label: string | null;
  record_id: string | null;
  debit: number;
  credit: number;
  running_balance: number;
}

export interface SupplierStatement {
  supplier: { id: string; name: string };
  start_date: string | null;
  end_date: string | null;
  opening_balance: number;
  entries: SupplierStatementEntry[];
  totals: { total_debit: number; total_credit: number; closing_balance: number };
}

// Supplier return (goods sent back, kept by the supplier as credit)
export interface SupplierReturnLine {
  id: string;
  return_id: string;
  purchase_order_line_id: string | null;
  product_id: string;
  variant_id: string | null;
  quantity: number;
  unit_price: number;
  tax_rate: number;
  subtotal: number;
  tax_amount: number;
  total: number;
  product?: Product;
  variant?: ProductVariant | null;
}

export interface SupplierReturn {
  id: string;
  return_number: string;
  supplier_id: string;
  purchase_order_id: string | null;
  location_id: string | null;
  return_date: string;
  reason: string | null;
  notes: string | null;
  subtotal: number;
  tax_amount: number;
  total: number;
  created_at: string;
  updated_at: string;
  supplier?: Pick<Supplier, "id" | "name"> & Partial<Supplier>;
  purchase_order?: { id: string; order_number: string } | null;
  location?: { id: string; name: string } | null;
  lines?: SupplierReturnLine[];
}

export interface CreateSupplierReturnInput {
  supplier_id: string;
  purchase_order_id?: string | null;
  location_id?: string | null;
  return_date: string;
  reason?: string | null;
  notes?: string | null;
  lines: {
    product_id: string;
    variant_id?: string | null;
    purchase_order_line_id?: string | null;
    quantity: number;
    unit_price: number;
    tax_rate: number;
  }[];
}

// Tag types

/**
 * A label the business invents for itself, on a second axis from the status.
 *
 * The status is a state machine (see src/lib/document-status.ts); a tag is
 * free. That is why there can be many per document and why deleting one is
 * harmless. One vocabulary across quotes, invoices and delivery notes: the same
 * job wears the same word whichever document is in front of you.
 */
export interface Tag {
  id: string;
  name: string;
  /** A key from src/lib/tag-colors.ts, never a hex. */
  color: string;
  created_at: string;
  updated_at: string;
}

export interface TagInput {
  name: string;
  color: string;
}

// Quote types
export type QuoteStatus = "DRAFT" | "SENT" | "ACCEPTED" | "REFUSED" | "EXPIRED";

export interface Quote {
  id: string;
  quote_number: string;
  client_id: string;
  client?: Client;
  status: QuoteStatus;
  issue_date: string;
  validity_date: string;
  subtotal: number;
  tax_amount: number;
  total: number;
  notes: string | null;
  notes_html: string | null;
  logo_snapshot: string | null;
  // Phase 2: Shipping costs
  shipping_cost: number;
  shipping_tax_rate: number;
  // Phase 2: Down payment
  down_payment_percent: number;
  down_payment_amount: number;
  /** Commercial discount off the pre-tax base — see src/lib/document-totals.ts. */
  discount_percent: number;
  discount_amount: number;
  /** Set once the document is settled and put away. */
  archived_at?: string | null;
  /** Free labels, flattened out of the join rows by the API. */
  tags?: Tag[];
  /** The invoice this quote was converted to — empty until it is converted. */
  invoices?: { id: string; invoice_number: string }[];
  /** Deposits received on the quote (they move to the invoice on conversion). */
  deposits?: Payment[];
  lines: QuoteLine[];
  created_at: string;
  updated_at: string;
}

export interface QuoteLine {
  id: string;
  quote_id: string;
  product_id: string | null;
  variant_id?: string | null;
  product?: Product;
  description: string;
  description_html: string | null;
  quantity: number;
  unit_price: number;
  tax_rate: number;
  subtotal: number;
  tax_amount: number;
  total: number;
  position: number;
  // Phase 2: Subtotals
  group_name: string | null;
  is_subtotal_line: boolean | null;
  /** A pack on the document: see src/lib/bundles.ts. */
  is_bundle_header?: boolean;
  bundle_key?: string | null;
  discount_percent?: number;
}

export interface CreateQuoteInput {
  client_id: string;
  issue_date: string;
  validity_date: string;
  notes?: string | null;
  notes_html?: string | null;
  shipping_cost?: number;
  shipping_tax_rate?: number;
  down_payment_percent?: number;
  down_payment_amount?: number;
  discount_percent?: number;
  discount_amount?: number;
  /** Absent leaves the labels alone on update; `[]` clears them. */
  tag_ids?: string[];
  lines: CreateQuoteLineInput[];
}

export interface CreateQuoteLineInput {
  product_id?: string | null;
  variant_id?: string | null;
  description: string;
  description_html?: string | null;
  quantity: number;
  unit_price: number;
  tax_rate: number;
  group_name?: string | null;
  is_subtotal_line?: boolean;
  discount_percent?: number;
  is_bundle_header?: boolean;
  bundle_key?: string | null;
}

export interface UpdateQuoteInput extends CreateQuoteInput {
  id: string;
  status: QuoteStatus;
}

// Invoice types
export type InvoiceStatus = "DRAFT" | "ISSUED" | "PAID";

export interface Invoice {
  id: string;
  invoice_number: string;
  client_id: string;
  client?: Client;
  quote_id: string | null;
  status: InvoiceStatus;
  issue_date: string;
  due_date: string;
  subtotal: number;
  tax_amount: number;
  total: number;
  // Whether this invoice is settled in cash (drives droit de timbre).
  is_cash_sale: boolean;
  // Legal exemption from droit de timbre for this operation (no timbre even if cash).
  stamp_duty_exempt: boolean;
  // Droit de timbre (stamp duty) snapshot taken at issue time; 0 when disabled/non-cash/exempt.
  stamp_duty: number;
  /** CASH | CHEQUE | TRANSFER | CARD, or null when not stated. */
  payment_method: string | null;
  /** French e-invoicing mentions (src/lib/legal-mentions.ts). */
  delivery_address: string | null;
  operation_nature: string | null;
  vat_exemption: string | null;
  vat_exemption_note: string | null;
  notes: string | null;
  notes_html: string | null;
  integrity_hash: string | null;
  logo_snapshot: string | null;
  // Phase 2: Shipping costs
  shipping_cost: number;
  shipping_tax_rate: number;
  // Phase 2: Down payment
  down_payment_percent: number;
  down_payment_amount: number;
  /** Commercial discount off the pre-tax base — see src/lib/document-totals.ts. */
  discount_percent: number;
  discount_amount: number;
  /** Set once the document is settled and put away. */
  archived_at?: string | null;
  is_down_payment_invoice: boolean;
  parent_quote_id: string | null;
  /** Free labels, flattened out of the join rows by the API. */
  tags?: Tag[];
  /** The recurring series this invoice belongs to, if any. */
  recurring_invoice_id?: string | null;
  /** Sent by GET /api/invoices/[id] only. */
  recurring_invoice?: RecurringInvoiceSummary | null;
  lines: InvoiceLine[];
  payments: Payment[];
  created_at: string;
  updated_at: string;
}

// Recurring invoices (see src/lib/recurring-schedule.ts)
export type RecurringFrequency = "WEEKLY" | "MONTHLY" | "QUARTERLY" | "YEARLY";
export type RecurringStatus = "ACTIVE" | "PAUSED" | "ENDED";
/** Why the last run could not produce or issue its invoice. */
export type RecurringRunError = "NO_MODEL_INVOICE" | "VARIANT_REQUIRED" | "ISSUE_FAILED";

export interface RecurringInvoiceSummary {
  id: string;
  frequency: RecurringFrequency;
  interval: number;
  next_run_date: string | null;
  status: RecurringStatus;
  auto_issue: boolean;
  last_error: RecurringRunError | null;
}

export interface RecurringInvoice extends RecurringInvoiceSummary {
  anchor_date: string;
  end_date: string | null;
  max_occurrences: number | null;
  generated_count: number;
  last_run_at: string | null;
  created_at: string;
  /** The newest invoice of the series: the model for the next one. */
  last_invoice: {
    id: string;
    invoice_number: string;
    issue_date: string;
    total: number;
    status: InvoiceStatus;
    client: { id: string; name: string } | null;
  } | null;
  invoice_count: number;
}

export interface RecurringRhythmInput {
  frequency: RecurringFrequency;
  interval: number;
  /** "YYYY-MM-DD" */
  next_run_date: string;
  end_date: string | null;
  max_occurrences: number | null;
  auto_issue: boolean;
}

export interface CreateRecurringInvoiceInput extends RecurringRhythmInput {
  invoice_id: string;
}

export type UpdateRecurringInvoiceInput = Partial<RecurringRhythmInput> & {
  status?: "ACTIVE" | "PAUSED";
};

export interface InvoiceLine {
  id: string;
  invoice_id: string;
  product_id: string | null;
  variant_id?: string | null;
  product?: Product;
  description: string;
  description_html: string | null;
  quantity: number;
  unit_price: number;
  tax_rate: number;
  subtotal: number;
  tax_amount: number;
  total: number;
  position: number;
  // Phase 2: Subtotals
  group_name: string | null;
  is_subtotal_line: boolean | null;
  /** A pack on the document: see src/lib/bundles.ts. */
  is_bundle_header?: boolean;
  bundle_key?: string | null;
  discount_percent?: number;
}

export interface CreateInvoiceInput {
  client_id: string;
  quote_id?: string | null;
  issue_date: string;
  due_date: string;
  notes?: string | null;
  notes_html?: string | null;
  shipping_cost?: number;
  shipping_tax_rate?: number;
  down_payment_percent?: number;
  down_payment_amount?: number;
  discount_percent?: number;
  discount_amount?: number;
  is_down_payment_invoice?: boolean;
  is_cash_sale?: boolean;
  stamp_duty_exempt?: boolean;
  payment_method?: string | null;
  delivery_address?: string | null;
  operation_nature?: string | null;
  vat_exemption?: string | null;
  vat_exemption_note?: string | null;
  parent_quote_id?: string | null;
  /** Labels to attach at creation; afterwards they go through `tagApi.setOn`. */
  tag_ids?: string[];
  lines: CreateInvoiceLineInput[];
}

export interface CreateInvoiceLineInput {
  product_id?: string | null;
  variant_id?: string | null;
  description: string;
  description_html?: string | null;
  quantity: number;
  unit_price: number;
  tax_rate: number;
  group_name?: string | null;
  is_subtotal_line?: boolean;
  discount_percent?: number;
  is_bundle_header?: boolean;
  bundle_key?: string | null;
}

export interface UpdateInvoiceInput {
  id: string;
  client_id: string;
  issue_date: string;
  due_date: string;
  notes?: string | null;
  notes_html?: string | null;
  shipping_cost?: number;
  shipping_tax_rate?: number;
  down_payment_percent?: number;
  down_payment_amount?: number;
  discount_percent?: number;
  discount_amount?: number;
  lines: CreateInvoiceLineInput[];
}

// Payment types
export interface Payment {
  id: string;
  /** Null on a deposit still waiting on its quote. */
  invoice_id: string | null;
  /** Set on a deposit taken on a quote; kept once the deposit is invoiced. */
  quote_id?: string | null;
  amount: number;
  payment_date: string;
  payment_method: string;
  reference: string | null;
  /**
   * The three mentions article 258 of the Code du timbre conditions a
   * cheque-settled receipt's exemption on. Null wherever no duty can arise.
   */
  cheque_date: string | null;
  cheque_number: string | null;
  cheque_bank: string | null;
  notes: string | null;
  created_at: string;
}

export interface CreatePaymentInput {
  invoice_id: string;
  amount: number;
  payment_date: string;
  payment_method: string;
  reference?: string | null;
  cheque_date?: string | null;
  cheque_number?: string | null;
  cheque_bank?: string | null;
  notes?: string | null;
}

/** A deposit on a quote: a payment whose quote is given by the URL. */
export type CreateQuoteDepositInput = Omit<CreatePaymentInput, "invoice_id"> & {
  idempotency_key?: string;
};

// Company Settings types
export interface CompanySettings {
  id: string;
  company_name: string;
  address: string | null;
  city: string | null;
  postal_code: string | null;
  country: string | null;
  phone: string | null;
  email: string | null;
  website: string | null;
  siret: string | null;
  vat_number: string | null;
  nis: string | null;
  art: string | null;
  /** Country fiscal regime driving VAT scale, identifier labels and stamp duty. */
  fiscal_profile: string;
  logo_path: string | null;
  default_tax_rate: number;
  default_payment_terms: number;
  /** src/lib/payment-methods.ts PAYMENT_METHODS: the fallback when nothing else names one. */
  default_payment_method: string;
  invoice_prefix: string;
  quote_prefix: string;
  next_invoice_number: number;
  next_quote_number: number;
  legal_mentions: string | null;
  legal_mentions_html: string | null;
  bank_details: string | null;
  // Phase 4: Delivery notes
  delivery_note_prefix: string | null;
  next_delivery_note_number: number | null;
  // App preferences
  app_language: string | null;
  app_theme: string | null;
  // Currency
  currency: string | null;
  // Point of Sale
  pos_ticket_prefix: string | null;
  pos_auto_print_receipt: boolean | null;
  pos_show_stock_warning: boolean | null;
  pos_low_stock_threshold: number | null;
  // Taxes: stamp duty (droit de timbre)
  stamp_duty_enabled: boolean | null;
  stamp_duty_rate: number | null;
  stamp_duty_threshold: number | null;
  // Quote and invoice PDFs: a pack lists its components under it
  print_bundle_detail: boolean;
  // Legal identity and invoice mentions (src/lib/legal-mentions.ts)
  legal_form: string | null;
  share_capital: number | null;
  activity: string | null;
  vat_franchise: boolean;
  late_penalty_rate: string | null;
  early_payment_discount: string | null;
  vat_on_debits: boolean;
  // Payment reminders: days after the due date, and automatic sending.
  reminder_steps: string;
  auto_send_reminders: boolean;
  /** Cash journal: the day following starts, and what was held then. */
  cash_journal_start?: string | null;
  opening_cash?: number;
  opening_cheques?: number;
  opening_bank?: number;
  dashboard_layout: { order?: string[]; hidden?: string[] } | null;
  updated_at: string;
}

export interface UpdateCompanySettingsInput {
  company_name: string;
  address?: string | null;
  city?: string | null;
  postal_code?: string | null;
  country?: string | null;
  phone?: string | null;
  email?: string | null;
  website?: string | null;
  siret?: string | null;
  vat_number?: string | null;
  nis?: string | null;
  art?: string | null;
  fiscal_profile?: string;
  default_tax_rate: number;
  default_payment_terms: number;
  /** src/lib/payment-methods.ts PAYMENT_METHODS: the fallback when nothing else names one. */
  default_payment_method: string;
  invoice_prefix: string;
  quote_prefix: string;
  next_invoice_number?: number;
  next_quote_number?: number;
  legal_mentions?: string | null;
  legal_mentions_html?: string | null;
  bank_details?: string | null;
  delivery_note_prefix?: string | null;
  next_delivery_note_number?: number;
  currency?: string | null;
  // Point of Sale
  pos_ticket_prefix?: string | null;
  pos_auto_print_receipt?: boolean;
  pos_show_stock_warning?: boolean;
  pos_low_stock_threshold?: number;
  // Taxes: stamp duty (droit de timbre)
  stamp_duty_enabled?: boolean;
  stamp_duty_rate?: number;
  stamp_duty_threshold?: number;
  print_bundle_detail?: boolean;
  legal_form?: string | null;
  share_capital?: number | null;
  activity?: string | null;
  vat_franchise?: boolean;
  late_penalty_rate?: string | null;
  early_payment_discount?: string | null;
  vat_on_debits?: boolean;
  reminder_steps?: string;
  auto_send_reminders?: boolean;
}

export interface UpdateAppSettingsInput {
  app_language: string;
  app_theme: string;
}

// Expense types
export interface ExpenseCategory {
  id: string;
  name: string;
  /** How many expenses currently sit under this heading. */
  expense_count: number;
  created_at?: string;
  updated_at?: string;
}

export interface Expense {
  id: string;
  name: string;
  amount: number;
  date: string;
  notes: string | null;
  category_id: string | null;
  category: { id: string; name: string } | null;
  /** How it was paid (especes, cheque, virement...); null on older expenses. */
  payment_method: string | null;
  /** Who recorded it; null on older expenses and once that account is gone. */
  created_by_id: string | null;
  created_by: { id: string; display_name: string } | null;
  created_at: string;
  updated_at: string;
}

export interface CreateExpenseInput {
  name: string;
  amount: number;
  date: string;
  notes?: string | null;
  payment_method?: string | null;
  /** A heading by name: the server creates it if the tenant has no such one. */
  category_name?: string | null;
  category_id?: string | null;
}

export interface UpdateExpenseInput extends CreateExpenseInput {
  id: string;
}

// Supplier types
export interface Supplier {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  address: string | null;
  notes: string | null;
  /** Owed before the app: positive = the business owed them, negative = they owed it. */
  opening_balance: number;
  /** How the business usually pays this supplier (src/lib/payment-methods.ts PAYMENT_METHODS). */
  default_payment_method?: string | null;
  created_at: string;
  updated_at: string;
}

export interface CreateSupplierInput {
  name: string;
  email?: string | null;
  phone?: string | null;
  address?: string | null;
  notes?: string | null;
  opening_balance?: number;
  default_payment_method?: string | null;
}

export interface UpdateSupplierInput extends CreateSupplierInput {
  id: string;
}

// Product-Supplier types
export interface ProductSupplier {
  id: string;
  product_id: string;
  supplier_id: string;
  purchase_price: number;
  created_at: string;
}

export interface CreateProductSupplierInput {
  product_id: string;
  supplier_id: string;
  purchase_price: number;
}

export interface SupplierWithPrice {
  id: string;
  name: string;
  email: string | null;
  phone: string | null;
  purchase_price: number;
  link_id: string;
}

export interface ProductWithPrice {
  id: string;
  designation: string;
  reference: string | null;
  unit_price: number;
  purchase_price: number;
  link_id: string;
}

export interface ProductSupplierSummary {
  product_id: string;
  supplier_id: string;
  supplier_name: string;
}

// Statistics types
export interface DashboardStats {
  total_clients: number;
  total_invoices: number;
  total_quotes: number;
  revenue_this_month: number;
  revenue_this_year: number;
  /** Revenue from the 1st of last month to the same day of the month. */
  revenue_last_month_to_date: number;
  /** Twelve months, oldest first, "YYYY-MM". */
  revenue_by_month: { month: string; revenue: number }[];
  /** Amount still owed on issued invoices, by days past the due date. */
  receivables_aging: { not_due: number; days_0_30: number; days_31_60: number; days_over_60: number };
  overdue_count: number;
  pending_payments: number;
  total_expenses: number;
  profit: number;
  recent_invoices: Invoice[];
  recent_quotes: Quote[];
}

// Delivery Note types
export type DeliveryNoteStatus = "DRAFT" | "DELIVERED" | "CANCELLED";

export interface DeliveryNote {
  id: string;
  delivery_note_number: string;
  client_id: string;
  client?: Client;
  quote_id: string | null;
  invoice_id: string | null;
  status: DeliveryNoteStatus;
  issue_date: string;
  delivery_date: string | null;
  delivery_address: string | null;
  notes: string | null;
  notes_html: string | null;
  /** Free labels, flattened out of the join rows by the API. */
  tags?: Tag[];
  lines: DeliveryNoteLine[];
  created_at: string;
  updated_at: string;
}

export interface DeliveryNoteLine {
  id: string;
  delivery_note_id: string;
  product_id: string | null;
  variant_id?: string | null;
  description: string;
  description_html: string | null;
  quantity: number;
  unit: string | null;
  position: number;
  is_bundle_header?: boolean;
  bundle_key?: string | null;
  created_at: string;
}

export interface CreateDeliveryNoteInput {
  client_id: string;
  quote_id?: string | null;
  invoice_id?: string | null;
  issue_date: string;
  delivery_date?: string | null;
  delivery_address?: string | null;
  notes?: string | null;
  notes_html?: string | null;
  /** Labels to attach at creation; afterwards they go through `tagApi.setOn`. */
  tag_ids?: string[];
  lines: CreateDeliveryNoteLineInput[];
}

export interface CreateDeliveryNoteLineInput {
  product_id?: string | null;
  variant_id?: string | null;
  description: string;
  description_html?: string | null;
  quantity: number;
  unit?: string | null;
  is_bundle_header?: boolean;
  bundle_key?: string | null;
}

export interface UpdateDeliveryNoteInput extends CreateDeliveryNoteInput {
  id: string;
  status: DeliveryNoteStatus;
}

// Client Contact types
export interface ClientContact {
  id: string;
  client_id: string;
  name: string;
  role: string | null;
  email: string | null;
  phone: string | null;
  is_primary: boolean;
  created_at: string;
  updated_at: string;
}

export interface CreateClientContactInput {
  client_id: string;
  name: string;
  role?: string | null;
  email?: string | null;
  phone?: string | null;
  is_primary: boolean;
}

export interface UpdateClientContactInput {
  id: string;
  name: string;
  role?: string | null;
  email?: string | null;
  phone?: string | null;
  is_primary: boolean;
}

// Reminder types
export type ReminderType = "PAYMENT_DUE" | "QUOTE_EXPIRING" | "DELIVERY_SCHEDULED" | "CUSTOM";
export type DocumentType = "INVOICE" | "QUOTE" | "DELIVERY_NOTE";

export interface Reminder {
  id: string;
  reminder_type: ReminderType;
  document_type: DocumentType;
  document_id: string;
  scheduled_date: string;
  sent_at: string | null;
  message: string | null;
  created_at: string;
}

export interface CreateReminderInput {
  reminder_type: ReminderType;
  document_type: DocumentType;
  document_id: string;
  scheduled_date: string;
  message?: string | null;
}

// Report types
export interface RevenueByPeriod {
  period: string;
  revenue_before_tax: number;
  revenue_total: number;
  invoice_count: number;
  /** Till tickets and credit notes, counted in the same sales (src/lib/report-sales.ts). */
  pos_count?: number;
  credit_note_count?: number;
}

export interface RevenueByClient {
  /** Null: till tickets sold without a client. */
  client_id: string | null;
  client_name: string | null;
  revenue_before_tax: number;
  revenue_total: number;
  invoice_count: number;
  pos_count?: number;
  credit_note_count?: number;
}

export interface ProductSales {
  product_id: string;
  product_name: string;
  quantity_sold: number;
  revenue_before_tax: number;
  revenue_total: number;
}

export interface OutstandingPayment {
  invoice_id: string;
  invoice_number: string;
  client_name: string;
  issue_date: string;
  due_date: string;
  total: number;
  days_overdue: number;
}

export interface QuoteConversionStats {
  total_quotes: number;
  converted_quotes: number;
  /** Said no, as opposed to the silence the rest of the gap is made of. */
  refused_quotes: number;
  conversion_rate: number;
  total_quoted_amount: number;
  converted_amount: number;
}

export interface ExpenseReportEntry {
  period: string;
  total_amount: number;
  expense_count: number;
}

export interface ProfitMarginRow {
  product_id: string;
  product_name: string;
  quantity_sold: number;
  revenue: number;
  cost: number;
  margin: number;
  margin_percent: number;
}

/** One invoice in the per-invoice margin report (see src/lib/invoice-margin.ts). */
export interface InvoiceMarginRow {
  invoice_id: string;
  invoice_number: string;
  client_id: string;
  client_name: string;
  issue_date: string;
  revenue: number;
  cost: number;
  margin: number;
  margin_percent: number;
  amount_due: number;
  paid: number;
  remaining: number;
}

export type MoneyBucketKey = "cash" | "cheque" | "bank";

/** One sum of money in or out in the cash journal (src/lib/cash-journal.ts). */
export interface CashJournalRow {
  id: string;
  date: string;
  kind:
    | "invoice_payment"
    | "quote_deposit"
    | "pos_sale"
    | "supplier_payment"
    | "expense"
    | "staff_debt"
    | "staff_repayment"
    | "till_movement"
    | "till_refund"
    | "owner_withdrawal"
    | "owner_contribution";
  /** Signed: positive came in, negative went out. */
  amount: number;
  method: string | null;
  reference: string;
  party: string | null;
  link: string | null;
  bucket: MoneyBucketKey | null;
}

/** An operation with no known payment method, to be given its real one. */
export interface UnclassifiedOperation {
  kind: "payment" | "expense" | "supplier_payment";
  id: string;
  date: string;
  /** Signed: positive came in, negative went out. */
  amount: number;
  method: string | null;
  reference: string;
  party: string | null;
  link: string | null;
}

export interface CashJournalBucket {
  opening: number;
  in: number;
  out: number;
  closing: number;
}

export interface CashJournal {
  start: string | null;
  declared?: Record<MoneyBucketKey, number>;
  from: string;
  to: string;
  rows: CashJournalRow[];
  buckets: Record<MoneyBucketKey, CashJournalBucket>;
  unclassified: { count: number; total: number };
}

/** An owner's drawing (OUT) or contribution (IN) — src/app/api/treasury-movements. */
export interface TreasuryMovement {
  id: string;
  direction: "IN" | "OUT";
  amount: number;
  date: string;
  reason: string;
  method: string;
  notes: string | null;
  created_by_id: string | null;
  created_by?: { display_name: string | null; username: string } | null;
  /** Set when the cash came out of a till drawer during a session. */
  pos_cash_movement_id: string | null;
  pos_cash_movement?: { session_id: string; session?: { register?: { name: string } } } | null;
  created_at: string;
}

export interface TreasuryMovementInput {
  direction: "IN" | "OUT";
  amount: number;
  date: string;
  reason: string;
  method: string;
  notes?: string | null;
}

export interface CashJournalOpeningInput {
  start: string;
  cash: number;
  cheque: number;
  bank: number;
}

export interface InvoiceMarginReport {
  rows: InvoiceMarginRow[];
  expenses_total: number;
  expense_count: number;
  /** Till sales of the same period, net of till refunds (src/lib/invoice-margin.ts). */
  till: { revenue: number; cost: number; margin: number; ticket_count: number };
}

export interface SupplierSpendRow {
  supplier_id: string;
  supplier_name: string;
  order_count: number;
  total_spend: number;
}

export interface TaxSummaryRateBucket {
  tax_rate: number;
  total_ht: number;
  total_vat: number;
  total_ttc: number;
}

export interface TaxSummary {
  sales: {
    total_ht: number;
    total_vat: number;
    total_ttc: number;
    /** Before commercial discounts; total_ht is the base actually declared. */
    gross_ht: number;
    discount_ht: number;
    invoice_count: number;
    pos_transaction_count: number;
    credit_note_count: number;
    by_rate: TaxSummaryRateBucket[];
  };
  purchases: {
    total_ht: number;
    total_vat: number;
    total_ttc: number;
    order_count: number;
    by_rate: TaxSummaryRateBucket[];
  };
  net_vat: number;
  stamp_duty: {
    enabled: boolean;
    rate: number;
    amount_due: number;
  };
}

export interface AccountingExportSaleRow {
  date: string;
  number: string;
  party: string;
  /** Listed pre-tax value, before any commercial discount. */
  gross_ht: number;
  /** Commercial discount granted on the document. */
  discount: number;
  /** Taxable base: gross_ht − discount (+ shipping, which is never discounted). */
  ht: number;
  vat: number;
  ttc: number;
}

export interface AccountingExportPaymentRow {
  date: string;
  number: string;
  amount: number;
  method: string;
}

export interface AccountingExportExpenseRow {
  date: string;
  name: string;
  amount: number;
}

export interface AccountingExportJournalRow {
  date: string;
  type: string;
  document: string;
  party: string;
  gross_ht: number;
  discount: number;
  ht: number;
  vat: number;
  ttc: number;
}

export interface ExpensesByCategoryRow {
  category_id: string | null;
  /** null is the "no heading" bucket, so the parts add up to the whole. */
  category_name: string | null;
  total_amount: number;
  expense_count: number;
  share: number;
}

export interface ExpensesByAuthorRow {
  /** Null for the expenses recorded before authors were kept. */
  user_id: string | null;
  user_name: string | null;
  total_amount: number;
  expense_count: number;
  share: number;
}

export interface ExpensesByCategoryReport {
  total: number;
  categories: ExpensesByCategoryRow[];
  /** The same expenses split by who recorded them. */
  authors?: ExpensesByAuthorRow[];
}

export interface PipelineBucket {
  status: string;
  count: number;
  /** Delivery notes carry no money of their own, so this stays at zero there. */
  total: number;
}

export interface PipelineAwaitingInvoiceRow {
  id: string;
  number: string;
  client: string;
  date: string;
  amount: number;
}

export interface PipelineAwaitingPaymentRow extends PipelineAwaitingInvoiceRow {
  due_date: string | null;
  paid: number;
  remaining: number;
  overdue: boolean;
}

export interface PipelineReport {
  quotes: PipelineBucket[];
  invoices: PipelineBucket[];
  delivery_notes: PipelineBucket[];
  in_progress: {
    awaiting_invoice: PipelineAwaitingInvoiceRow[];
    awaiting_invoice_total: number;
    awaiting_payment: PipelineAwaitingPaymentRow[];
    awaiting_payment_total: number;
    overdue_count: number;
    overdue_total: number;
  };
}

export interface AccountingExport {
  sales: AccountingExportSaleRow[];
  purchases: AccountingExportSaleRow[];
  payments: AccountingExportPaymentRow[];
  expenses: AccountingExportExpenseRow[];
  journal: AccountingExportJournalRow[];
}

// App Settings types
export type AppLanguage = 'system' | 'fr' | 'en' | 'ar';
export type AppTheme = 'system' | 'light' | 'dark';

// Alerts
export interface Alert {
  id: string;
  alert_type: "OVERDUE_INVOICE" | "DUE_SOON" | "EXPIRING_QUOTE" | "EXPIRED_QUOTE";
  title: string;
  message: string;
  document_type: "invoice" | "quote";
  document_id: string;
  document_number: string;
  client_name: string;
  amount: number | null;
  date: string;
  days: number; // Positive = overdue, Negative = days until
  severity: "info" | "warning" | "danger";
}

export interface AlertsSummary {
  overdue_invoices: Alert[];
  due_soon_invoices: Alert[];
  expiring_quotes: Alert[];
  expired_quotes: Alert[];
  total_overdue_amount: number;
  total_count: number;
}

// Import types
export interface ImportResult {
  added: number;
  updated: number;
  skipped: number;
  errors: string[];
}

// Auth types
export type UserRole = 'admin' | 'employee';

export type PermissionKey =
  | 'dashboard'
  | 'clients'
  | 'products'
  | 'suppliers'
  | 'quotes'
  | 'invoices'
  | 'delivery_notes'
  | 'phonebook'
  | 'reports'
  | 'expenses'
  | 'purchases'
  | 'settings'
  | 'pos';

// Action-level (CRUD) permission model. Each module key can independently
// grant view / create / edit / delete. `can_view` maps to the legacy
// module-level "granted" flag (module visible).
export type PermissionAction = 'view' | 'create' | 'edit' | 'delete';

export interface PermissionDetail {
  key: string;
  can_view: boolean;
  can_create: boolean;
  can_edit: boolean;
  can_delete: boolean;
}

export const ALL_PERMISSIONS: PermissionKey[] = [
  'dashboard',
  'clients',
  'products',
  'suppliers',
  'quotes',
  'invoices',
  'delivery_notes',
  'phonebook',
  'reports',
  'expenses',
  'purchases',
  'settings',
  'pos',
];

export interface UserInfo {
  id: string;
  username: string;
  display_name: string;
  email?: string | null;
  email_verified?: boolean;
  role: UserRole;
  is_active: boolean;
  // Legacy: list of module keys the user can view (can_view === true).
  permissions: string[];
  // Full per-module CRUD flags. Present on responses from the API.
  permission_details?: PermissionDetail[];
  // Guided tours seen for good (src/lib/tours.ts). Absent when the user does not
  // come from a real account (impersonation), which keeps tours from starting.
  tours_completed?: string[];
  created_at: string;
  updated_at: string;
}

export interface LoginInput {
  username: string;
  password: string;
}

export interface CreateUserInput {
  username: string;
  display_name: string;
  password: string;
  role: string;
  permissions?: string[];
  permission_details?: PermissionDetail[];
}

export interface UpdateUserInput {
  id: string;
  username: string;
  display_name: string;
  password?: string | null;
  role: string;
  is_active: boolean;
  permissions?: string[];
  permission_details?: PermissionDetail[];
}

// ========== POS Types ==========

export interface PosRegister {
  id: string;
  name: string;
  location: string | null;
  location_id: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CreatePosRegisterInput {
  name: string;
  location?: string | null;
  location_id?: string | null;
}

export interface UpdatePosRegisterInput extends CreatePosRegisterInput {
  id: string;
  is_active: boolean;
}

export type PosSessionStatus = "OPEN" | "CLOSED";

export interface PosSession {
  id: string;
  register_id: string;
  user_id: string;
  opened_at: string;
  closed_at: string | null;
  opening_float: number;
  expected_cash: number | null;
  actual_cash: number | null;
  cash_difference: number | null;
  status: PosSessionStatus;
  notes: string | null;
  created_at: string;
}

export interface OpenSessionInput {
  register_id: string;
  opening_float: number;
}

export interface CloseSessionInput {
  session_id: string;
  actual_cash: number;
  notes?: string | null;
}

export type PosTransactionStatus = "PENDING" | "COMPLETED" | "CANCELLED" | "REFUNDED";

export interface PosTransaction {
  id: string;
  ticket_number: string;
  register_id: string;
  session_id: string;
  client_id: string | null;
  user_id: string;
  invoice_id: string | null;
  transaction_date: string;
  subtotal: number;
  tax_amount: number;
  total: number;
  discount_percent: number;
  discount_amount: number;
  final_amount: number;
  status: PosTransactionStatus;
  notes: string | null;
  lines: PosTransactionLine[];
  payments: PosPayment[];
  created_at: string;
  updated_at: string;
}

export interface PosTransactionLine {
  id: string;
  transaction_id: string;
  product_id: string | null;
  variant_id: string | null;
  barcode: string | null;
  designation: string;
  quantity: number;
  unit_price: number;
  tax_rate: number;
  subtotal: number;
  tax_amount: number;
  total: number;
  discount_percent: number;
  position: number;
  is_bundle_header?: boolean;
  bundle_key?: string | null;
  created_at: string;
}

export interface CreateTransactionLineInput {
  product_id?: string | null;
  variant_id?: string | null;
  barcode?: string | null;
  designation: string;
  quantity: number;
  unit_price: number;
  tax_rate: number;
  discount_percent?: number;
  /** A pack: its header and its components share bundle_key (src/lib/bundles.ts). */
  is_bundle_header?: boolean;
  bundle_key?: string | null;
}

/**
 * Kept in step with POS_PAYMENT_METHODS in src/lib/pos-payment-methods.ts,
 * which is the server-side source of truth.
 */
export type PosPaymentMethod = "CASH" | "CARD" | "CHEQUE" | "TRANSFER" | "CREDIT";

export interface PosPayment {
  id: string;
  transaction_id: string;
  payment_method: PosPaymentMethod;
  amount: number;
  cash_given: number | null;
  change_given: number | null;
  card_reference: string | null;
  created_at: string;
}

export interface CreatePosPaymentInput {
  payment_method: PosPaymentMethod;
  amount: number;
  cash_given?: number;
  card_reference?: string;
  /**
   * The three mentions article 258 conditions a cheque's exemption on. The
   * server refuses a cheque without them wherever a duty could otherwise arise.
   */
  cheque_date?: string;
  cheque_number?: string;
  cheque_bank?: string;
}

export interface CreatePosTransactionInput {
  register_id: string;
  session_id: string;
  client_id?: string | null;
  /**
   * Minted once per finalize attempt (crypto.randomUUID()). The server dedupes
   * on it, so replaying a lost-response POST can never double-record the sale.
   */
  idempotency_key?: string;
  lines: CreateTransactionLineInput[];
  payments: CreatePosPaymentInput[];
  discount_percent?: number;
  discount_amount?: number;
  notes?: string | null;
}

import type { PurchaseOrderStatus } from "@/lib/purchase-status";
import type { CashMovementType } from "@/lib/pos-cash-movements";
export type { CashMovementType };

export interface PosCashMovement {
  id: string;
  session_id: string;
  user_id: string;
  movement_type: CashMovementType;
  amount: number;
  reason: string;
  reference: string | null;
  created_at: string;
}

export interface CreateCashMovementInput {
  session_id: string;
  movement_type: CashMovementType;
  amount: number;
  reason: string;
  reference?: string | null;
  /** The owner's drawing or contribution: also a treasury movement, never an expense. Admin only. */
  owner?: boolean;
}

export type PrinterConnectionType = "Network";

export interface PosPrinterConfig {
  id: string;
  register_id: string | null;
  printer_name: string;
  connection_type: PrinterConnectionType;
  connection_address: string;
  paper_width: number;
  is_default: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CreatePrinterConfigInput {
  register_id?: string | null;
  printer_name: string;
  connection_type: PrinterConnectionType;
  connection_address: string;
  paper_width: number;
  is_default: boolean;
}

export interface UpdatePrinterConfigInput extends CreatePrinterConfigInput {
  id: string;
  is_active: boolean;
}

export interface SessionSummary {
  session: PosSession;
  register_name: string;
  user_name: string;
  transaction_count: number;
  total_sales: number;
  subtotal: number;
  tax_amount: number;
  cash_sales: number;
  card_sales: number;
  /** Every method that was actually used, in the order it first appeared. */
  sales_by_method: { method: string; amount: number }[];
  cancelled_count: number;
  cancelled_total: number;
  cash_movements: PosCashMovement[];
  net_cash_movement: number;
  expected_cash: number;
  /** What the drawer was short at closing (0 when nothing was, or still open). */
  shortage: number;
  settlement: ShortageSettlement | null;
}

/** How a closed session's shortage was settled (src/lib/pos-shortage.ts). */
export type ShortageSettlement =
  | { kind: "expense"; expense_id?: string; expense_name?: string }
  | { kind: "staff"; employee_id?: string; employee_name: string };

/** Filters of the office's till session history. */
export type PosSessionListStatus = "open" | "closed" | "short" | "unsettled";

export interface PosSessionListItem {
  id: string;
  status: PosSessionStatus;
  opened_at: string;
  closed_at: string | null;
  opening_float: number;
  expected_cash: number | null;
  actual_cash: number | null;
  cash_difference: number | null;
  register: { id: string; name: string };
  user_id: string;
  user_name: string;
  total_sales: number;
  transaction_count: number;
  shortage: number;
  settlement: ShortageSettlement | null;
}

export type SettleShortageInput =
  | { mode: "expense"; name: string; category_name?: string | null }
  | { mode: "staff"; user_id: string; reason?: string | null };

export interface StaffBalance {
  user_id: string;
  name: string;
  is_active: boolean;
  charged: number;
  repaid: number;
  balance: number;
}

export interface StaffLedgerEntry {
  id: string;
  kind: "debt" | "repayment";
  date: string;
  /** Signed: a charge adds to what is owed, a repayment takes from it. */
  amount: number;
  method: string | null;
  note: string | null;
  session_id: string | null;
  register_name: string | null;
  balance: number;
}

export interface StaffLedger {
  user_id: string;
  name: string;
  balance: number;
  entries: StaffLedgerEntry[];
}

export interface CreateStaffRepaymentInput {
  user_id: string;
  amount: number;
  date: string;
  method: string;
  notes?: string | null;
}

export interface DailyPosReport {
  date: string;
  register_id: string | null;
  register_name: string | null;
  session_count: number;
  transaction_count: number;
  total_sales: number;
  subtotal: number;
  tax_amount: number;
  cash_sales: number;
  card_sales: number;
  /** Every method that was actually used, in the order it first appeared. */
  sales_by_method: { method: string; amount: number }[];
  cancelled_count: number;
  cancelled_total: number;
}



// ─── Credit Notes ────────────────────────────────────────────────────────────

export interface CreditNoteLine {
  id: string;
  credit_note_id: string;
  product_id: string | null;
  variant_id: string | null;
  description: string;
  quantity: number;
  unit_price: number;
  tax_rate: number;
  subtotal: number;
  tax_amount: number;
  total: number;
}

export interface CreditNote {
  id: string;
  credit_note_number: string;
  invoice_id: string | null;
  invoice?: Invoice | null;
  client_id: string;
  client?: Client;
  status: string;
  issue_date: string;
  reason: string | null;
  subtotal: number;
  tax_amount: number;
  total: number;
  restocked: boolean;
  notes: string | null;
  lines: CreditNoteLine[];
  created_at: string;
  updated_at: string;
}

export interface CreateCreditNoteLineInput {
  product_id?: string | null;
  variant_id?: string | null;
  description: string;
  quantity: number;
  unit_price: number;
  tax_rate?: number;
}

export interface CreateCreditNoteInput {
  client_id: string;
  invoice_id?: string | null;
  issue_date: string;
  reason?: string | null;
  notes?: string | null;
  restock: boolean;
  lines: CreateCreditNoteLineInput[];
}

export interface CreatePosRefundInput {
  transaction_id: string;
  /** The cashier's currently open session — the drawer a cash refund is paid from. */
  session_id?: string | null;
  reason?: string | null;
  notes?: string | null;
  restock: boolean;
  lines: CreateCreditNoteLineInput[];
}

// ---------------------------------------------------------------------------
// Cursor-based pagination (list GETs called with a `limit` query param)
// ---------------------------------------------------------------------------

/**
 * Envelope returned by list GET endpoints when called with `limit`:
 * `{ data, next_cursor }` where `next_cursor` is the id of the last item, or
 * null when there are no more pages. Without `limit` the same endpoints keep
 * returning the legacy full array.
 */
export interface CursorPage<T> {
  data: T[];
  next_cursor: string | null;
}

/** Params accepted by the paginated `getPage` API wrappers. */
export interface CursorPageParams {
  limit: number;
  cursor?: string | null;
  /** Document state(s) to keep, comma-separated. Omitted means every state. */
  status?: string | null;
  /** "true" for archived only, "all" for both. Omitted hides archived. */
  archived?: string | null;
  /** A tag id, for the lists that carry free labels. Omitted means every tag. */
  tag?: string | null;
}

/**
 * Lean invoice row from the paginated invoices list: no `lines`/`payments`
 * arrays; the client is reduced to `{ id, name }` and a `paid_total`
 * aggregate replaces the payments array.
 */
export type InvoiceListItem = Omit<Invoice, "lines" | "payments" | "client"> & {
  client?: Pick<Client, "id" | "name" | "default_payment_method"> | null;
  paid_total: number;
};

/** Lean quote row from the paginated quotes list (no `lines`). */
export type QuoteListItem = Omit<Quote, "lines">;

/** Lean delivery note row from the paginated list (no `lines`). */
export type DeliveryNoteListItem = Omit<DeliveryNote, "lines">;

/** Lean credit note row from the paginated list (no `lines`, no embedded invoice). */
export type CreditNoteListItem = Omit<CreditNote, "lines" | "invoice">;

/** Lean purchase order row from the paginated list (no `lines`/`payments`). */
export type PurchaseOrderListItem = Omit<PurchaseOrder, "lines" | "payments">;
