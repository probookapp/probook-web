import { API_BASE_URL } from "./config";
import { queueCommand } from "./offline-mutations";
import { OfflineQueuedError } from "./offline-errors";

export class ApiError extends Error {
  status: number;
  body: string;

  constructor(status: number, body: string) {
    super(body || `Request failed with status ${status}`);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
  }
}

export function isApiError(err: unknown, status?: number): err is ApiError {
  return err instanceof ApiError && (status === undefined || err.status === status);
}

/**
 * Human-readable message for a failed API call. Server errors are JSON like
 * `{ "error": "..." }`; surface that string, else the raw body, else `fallback`.
 */
export function getApiErrorMessage(err: unknown, fallback: string): string {
  if (isApiError(err)) {
    try {
      const parsed = JSON.parse(err.body) as { error?: unknown };
      if (parsed && typeof parsed.error === "string") return parsed.error;
    } catch {
      /* body isn't JSON */
    }
    if (err.body) return err.body;
  }
  return fallback;
}

/** The `code` a failed API call carries in its JSON body, if any. */
export function apiErrorCode(err: unknown): string | null {
  if (!isApiError(err)) return null;
  try {
    const parsed = JSON.parse(err.body) as { code?: unknown };
    return typeof parsed?.code === "string" ? parsed.code : null;
  } catch {
    return null;
  }
}

type HttpMethod = "GET" | "POST" | "PUT" | "DELETE";

interface EndpointDef {
  method: HttpMethod;
  path: string | ((args: Record<string, unknown>) => string);
  /** Extract body from args (default: send full args as body for POST/PUT) */
  body?: (args: Record<string, unknown>) => unknown;
  /** Extract query params from args for GET requests */
  query?: (args: Record<string, unknown>) => Record<string, string>;
}

/**
 * Query builder for cursor-paginated list GETs. Forwards optional
 * `limit`/`cursor` args as query params (on top of any endpoint-specific
 * params produced by `extra`). Without `limit` the server returns the legacy
 * full-array response; with `limit` it returns `{ data, next_cursor }`.
 */
function listQuery(
  extra?: (args: Record<string, unknown>) => Record<string, string>
): (args: Record<string, unknown>) => Record<string, string> {
  return (a) => {
    const q: Record<string, string> = extra ? extra(a) : {};
    if (a.limit !== undefined && a.limit !== null) q.limit = String(a.limit);
    if (a.cursor) q.cursor = String(a.cursor);
    // Filtering by state is a server concern: see src/lib/document-status.ts.
    if (a.status) q.status = String(a.status);
    if (a.archived) q.archived = String(a.archived);
    // And so is filtering by label, for the same reason — see
    // src/lib/document-tags.ts. A second axis, not a replacement for the state.
    if (a.tag) q.tag = String(a.tag);
    return q;
  };
}

// Maps command names to REST API endpoints
const COMMAND_MAP: Record<string, EndpointDef> = {
  // Clients
  get_clients: { method: "GET", path: "/api/clients", query: listQuery() },
  get_client: { method: "GET", path: (a) => `/api/clients/${a.id}` },
  create_client: { method: "POST", path: "/api/clients", body: (a) => a.input },
  update_client: {
    method: "PUT",
    path: (a) => `/api/clients/${(a.input as Record<string, unknown>).id}`,
    body: (a) => a.input,
  },
  delete_client: { method: "DELETE", path: (a) => `/api/clients/${a.id}` },
  batch_delete_clients: {
    method: "POST",
    path: "/api/clients/batch-delete",
    body: (a) => a.ids,
  },
  get_client_statement: {
    method: "GET",
    path: (a) => `/api/clients/${a.id}/statement`,
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.startDate) q.startDate = String(a.startDate);
      if (a.endDate) q.endDate = String(a.endDate);
      return q;
    },
  },
  get_client_balances: { method: "GET", path: "/api/clients/balances" },

  // Products
  get_products: {
    method: "GET",
    path: "/api/products",
    query: listQuery((a) => {
      const q: Record<string, string> = {};
      if (a.include) q.include = String(a.include);
      return q;
    }),
  },
  get_product: { method: "GET", path: (a) => `/api/products/${a.id}` },
  create_product: { method: "POST", path: "/api/products", body: (a) => a.input },
  update_product: {
    method: "PUT",
    path: (a) => `/api/products/${(a.input as Record<string, unknown>).id}`,
    body: (a) => a.input,
  },
  delete_product: { method: "DELETE", path: (a) => `/api/products/${a.id}` },
  batch_delete_products: {
    method: "POST",
    path: "/api/products/batch-delete",
    body: (a) => a.ids,
  },
  adjust_product_stock: {
    method: "POST",
    path: (a) => `/api/products/${a.id}/adjust-stock`,
    body: (a) => a.input,
  },
  get_product_movements: {
    method: "GET",
    path: (a) => `/api/products/${a.id}/movements`,
  },
  get_product_stock_levels: {
    method: "GET",
    path: (a) => `/api/products/${a.id}/stock-levels`,
  },

  // Product Variants
  get_product_bundle: {
    method: "GET",
    path: (a) => `/api/product-bundles/${a.productId}`,
  },
  set_product_bundle: {
    method: "PUT",
    path: (a) => `/api/product-bundles/${a.productId}`,
    body: (a) => ({ components: a.components }),
  },
  get_product_variants: {
    method: "GET",
    path: (a) => `/api/products/${a.productId}/variants`,
  },
  create_product_variant: {
    method: "POST",
    path: (a) => `/api/products/${a.productId}/variants`,
    body: (a) => a.input,
  },
  get_product_variant: {
    method: "GET",
    path: (a) => `/api/products/${a.productId}/variants/${a.variantId}`,
  },
  update_product_variant: {
    method: "PUT",
    path: (a) => `/api/products/${a.productId}/variants/${a.variantId}`,
    body: (a) => a.input,
  },
  delete_product_variant: {
    method: "DELETE",
    path: (a) => `/api/products/${a.productId}/variants/${a.variantId}`,
  },

  // Product Categories
  get_product_categories: { method: "GET", path: "/api/categories" },
  get_product_category: {
    method: "GET",
    path: (a) => `/api/categories/${a.id}`,
  },
  create_product_category: {
    method: "POST",
    path: "/api/categories",
    body: (a) => a.input,
  },
  update_product_category: {
    method: "PUT",
    path: (a) => `/api/categories/${(a.input as Record<string, unknown>).id}`,
    body: (a) => a.input,
  },
  delete_product_category: {
    method: "DELETE",
    path: (a) => `/api/categories/${a.id}`,
  },

  // Tags
  get_tags: { method: "GET", path: "/api/tags" },
  create_tag: { method: "POST", path: "/api/tags", body: (a) => a.input },
  update_tag: { method: "PUT", path: (a) => `/api/tags/${a.id}`, body: (a) => a.input },
  delete_tag: { method: "DELETE", path: (a) => `/api/tags/${a.id}` },
  // One endpoint shape for the three document types that carry labels.
  set_document_tags: {
    method: "PUT",
    path: (a) => `/api/${a.document}/${a.id}/tags`,
    body: (a) => ({ tag_ids: a.tagIds }),
  },

  // Quotes
  get_quotes: { method: "GET", path: "/api/quotes", query: listQuery() },
  get_quote: { method: "GET", path: (a) => `/api/quotes/${a.id}` },
  create_quote: { method: "POST", path: "/api/quotes", body: (a) => a.input },
  update_quote: {
    method: "PUT",
    path: (a) => `/api/quotes/${(a.input as Record<string, unknown>).id}`,
    body: (a) => a.input,
  },
  delete_quote: { method: "DELETE", path: (a) => `/api/quotes/${a.id}` },
  batch_delete_quotes: {
    method: "POST",
    path: "/api/quotes/batch-delete",
    body: (a) => a.ids,
  },
  convert_quote_to_invoice: {
    method: "POST",
    path: (a) => `/api/quotes/${a.id}/convert-to-invoice`,
  },
  create_quote_deposit: {
    method: "POST",
    path: (a) => `/api/quotes/${a.id}/deposits`,
    body: (a) => a.input,
  },
  convert_quote_to_delivery_note: {
    method: "POST",
    path: (a) => `/api/quotes/${a.id}/convert-to-delivery-note`,
  },
  archive_quote: {
    method: "POST",
    path: (a) => `/api/quotes/${a.id}/archive`,
  },
  unarchive_quote: {
    method: "DELETE",
    path: (a) => `/api/quotes/${a.id}/archive`,
  },
  duplicate_quote: {
    method: "POST",
    path: (a) => `/api/quotes/${a.id}/duplicate`,
  },

  // Invoices
  get_invoices: { method: "GET", path: "/api/invoices", query: listQuery() },
  get_invoice: { method: "GET", path: (a) => `/api/invoices/${a.id}` },
  create_invoice: {
    method: "POST",
    path: "/api/invoices",
    body: (a) => a.input,
  },
  update_invoice: {
    method: "PUT",
    path: (a) => `/api/invoices/${(a.input as Record<string, unknown>).id}`,
    body: (a) => a.input,
  },
  delete_invoice: { method: "DELETE", path: (a) => `/api/invoices/${a.id}` },
  batch_delete_invoices: {
    method: "POST",
    path: "/api/invoices/batch-delete",
    body: (a) => a.ids,
  },
  archive_invoice: {
    method: "POST",
    path: (a) => `/api/invoices/${a.id}/archive`,
  },
  unarchive_invoice: {
    method: "DELETE",
    path: (a) => `/api/invoices/${a.id}/archive`,
  },
  mark_invoice_paid: {
    method: "POST",
    path: (a) => `/api/invoices/${a.id}/mark-paid`,
  },
  issue_invoice: {
    method: "POST",
    path: (a) => `/api/invoices/${a.id}/issue`,
  },
  verify_invoice_integrity: {
    method: "GET",
    path: (a) => `/api/invoices/${a.id}/verify-integrity`,
  },
  duplicate_invoice: {
    method: "POST",
    path: (a) => `/api/invoices/${a.id}/duplicate`,
  },
  convert_invoice_to_delivery_note: {
    method: "POST",
    path: (a) => `/api/invoices/${a.id}/convert-to-delivery-note`,
  },
  create_invoice_from_delivery_notes: {
    method: "POST",
    path: "/api/invoices/from-delivery-notes",
    body: (a) => a.deliveryNoteIds,
  },

  // Recurring invoices
  get_recurring_invoices: { method: "GET", path: "/api/recurring-invoices" },
  create_recurring_invoice: {
    method: "POST",
    path: "/api/recurring-invoices",
    body: (a) => a.input,
  },
  update_recurring_invoice: {
    method: "PUT",
    path: (a) => `/api/recurring-invoices/${a.id}`,
    body: (a) => a.input,
  },
  delete_recurring_invoice: {
    method: "DELETE",
    path: (a) => `/api/recurring-invoices/${a.id}`,
  },

  // Credit Notes
  get_credit_notes: { method: "GET", path: "/api/credit-notes", query: listQuery() },
  get_credit_note: { method: "GET", path: (a) => `/api/credit-notes/${a.id}` },
  create_credit_note: {
    method: "POST",
    path: "/api/credit-notes",
    body: (a) => a.input,
  },
  delete_credit_note: { method: "DELETE", path: (a) => `/api/credit-notes/${a.id}` },
  create_pos_refund: {
    method: "POST",
    path: "/api/pos/refunds",
    body: (a) => a.input,
  },

  // Payments
  get_payments_by_invoice: {
    method: "GET",
    path: (a) => `/api/payments/by-invoice/${a.invoiceId}`,
  },
  create_payment: {
    method: "POST",
    path: "/api/payments",
    body: (a) => a.input,
  },
  delete_payment: { method: "DELETE", path: (a) => `/api/payments/${a.id}` },

  // Settings
  get_company_settings: { method: "GET", path: "/api/settings" },
  update_dashboard_layout: {
    method: "PUT",
    path: "/api/settings",
    body: (a) => ({ dashboard_layout: a.layout }),
  },
  update_company_settings: {
    method: "PUT",
    path: "/api/settings",
    body: (a) => a.input,
  },
  update_app_settings: {
    method: "PUT",
    path: "/api/settings/app",
    body: (a) => ({
      app_language: a.appLanguage,
      app_theme: a.appTheme,
    }),
  },
  get_dashboard_stats: { method: "GET", path: "/api/settings/dashboard" },
  export_data: { method: "GET", path: "/api/export" },

  // Expenses
  get_expenses: { method: "GET", path: "/api/expenses", query: listQuery() },
  get_expense: { method: "GET", path: (a) => `/api/expenses/${a.id}` },
  create_expense: {
    method: "POST",
    path: "/api/expenses",
    body: (a) => a.input,
  },
  update_expense: {
    method: "PUT",
    path: (a) => `/api/expenses/${(a.input as Record<string, unknown>).id}`,
    body: (a) => a.input,
  },
  delete_expense: { method: "DELETE", path: (a) => `/api/expenses/${a.id}` },
  batch_delete_expenses: {
    method: "POST",
    path: "/api/expenses/batch-delete",
    body: (a) => a.ids,
  },

  // Expense categories
  get_expense_categories: { method: "GET", path: "/api/expense-categories" },
  create_expense_category: {
    method: "POST",
    path: "/api/expense-categories",
    body: (a) => a.input,
  },
  update_expense_category: {
    method: "PUT",
    path: (a) => `/api/expense-categories/${(a.input as Record<string, unknown>).id}`,
    body: (a) => a.input,
  },
  delete_expense_category: {
    method: "DELETE",
    path: (a) => `/api/expense-categories/${a.id}`,
  },

  // Suppliers
  get_suppliers: { method: "GET", path: "/api/suppliers", query: listQuery() },
  get_supplier: { method: "GET", path: (a) => `/api/suppliers/${a.id}` },
  create_supplier: {
    method: "POST",
    path: "/api/suppliers",
    body: (a) => a.input,
  },
  update_supplier: {
    method: "PUT",
    path: (a) => `/api/suppliers/${(a.input as Record<string, unknown>).id}`,
    body: (a) => a.input,
  },
  delete_supplier: {
    method: "DELETE",
    path: (a) => `/api/suppliers/${a.id}`,
  },
  batch_delete_suppliers: {
    method: "POST",
    path: "/api/suppliers/batch-delete",
    body: (a) => a.ids,
  },

  // Product-Supplier links
  get_all_product_supplier_summaries: {
    method: "GET",
    path: "/api/product-suppliers/summaries",
  },
  get_suppliers_for_product: {
    method: "GET",
    path: (a) => `/api/product-suppliers/by-product/${a.productId}`,
  },
  get_products_for_supplier: {
    method: "GET",
    path: (a) => `/api/product-suppliers/by-supplier/${a.supplierId}`,
  },
  add_product_supplier: {
    method: "POST",
    path: "/api/product-suppliers",
    body: (a) => a.input,
  },
  remove_product_supplier: {
    method: "DELETE",
    path: (a) => `/api/product-suppliers/${a.linkId}`,
  },
  update_product_supplier_price: {
    method: "PUT",
    path: (a) => `/api/product-suppliers/${a.linkId}/price`,
    body: (a) => ({ purchase_price: a.purchasePrice }),
  },

  // Purchase Orders
  get_purchases: {
    method: "GET",
    path: "/api/purchases",
    query: listQuery((a): Record<string, string> => (a.supplierId ? { supplier_id: String(a.supplierId) } : {})),
  },
  get_purchase: { method: "GET", path: (a) => `/api/purchases/${a.id}` },
  create_purchase: { method: "POST", path: "/api/purchases", body: (a) => a.input },
  update_purchase: {
    method: "PUT",
    path: (a) => `/api/purchases/${(a.input as Record<string, unknown>).id}`,
    body: (a) => a.input,
  },
  delete_purchase: { method: "DELETE", path: (a) => `/api/purchases/${a.id}` },
  batch_delete_purchases: {
    method: "POST",
    path: "/api/purchases/batch-delete",
    body: (a) => a.ids,
  },
  confirm_purchase: {
    method: "POST",
    path: (a) => `/api/purchases/${a.id}/confirm`,
    body: (a) => a.input,
  },
  cancel_purchase: {
    method: "POST",
    path: (a) => `/api/purchases/${a.id}/cancel`,
  },

  // Supplier Credits
  get_supplier_credits: {
    method: "GET",
    path: (a) => `/api/suppliers/${a.supplierId}/credits`,
  },
  get_supplier_payments: {
    method: "GET",
    path: (a) => `/api/suppliers/${a.supplierId}/payments`,
  },
  create_supplier_payment: {
    method: "POST",
    path: (a) => `/api/suppliers/${a.supplierId}/payments`,
    body: (a) => a.input,
  },
  get_supplier_balances: { method: "GET", path: "/api/suppliers/balances" },
  get_supplier_statement: {
    method: "GET",
    path: (a) => `/api/suppliers/${a.supplierId}/statement`,
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.startDate) q.startDate = String(a.startDate);
      if (a.endDate) q.endDate = String(a.endDate);
      return q;
    },
  },
  create_supplier_adjustment: {
    method: "POST",
    path: (a) => `/api/suppliers/${a.supplierId}/adjustments`,
    body: (a) => a.input,
  },
  delete_supplier_adjustment: {
    method: "DELETE",
    path: (a) => `/api/suppliers/${a.supplierId}/adjustments/${a.id}`,
  },

  // Supplier returns
  get_supplier_returns: {
    method: "GET",
    path: "/api/supplier-returns",
    query: listQuery((a) => {
      const q: Record<string, string> = {};
      if (a.supplierId) q.supplier_id = String(a.supplierId);
      if (a.purchaseOrderId) q.purchase_order_id = String(a.purchaseOrderId);
      return q;
    }),
  },
  get_supplier_return: { method: "GET", path: (a) => `/api/supplier-returns/${a.id}` },
  create_supplier_return: { method: "POST", path: "/api/supplier-returns", body: (a) => a.input },
  delete_supplier_return: { method: "DELETE", path: (a) => `/api/supplier-returns/${a.id}` },

  // Delivery Notes
  get_delivery_notes: { method: "GET", path: "/api/delivery-notes", query: listQuery() },
  get_delivery_note: {
    method: "GET",
    path: (a) => `/api/delivery-notes/${a.id}`,
  },
  create_delivery_note: {
    method: "POST",
    path: "/api/delivery-notes",
    body: (a) => a.input,
  },
  update_delivery_note: {
    method: "PUT",
    path: (a) =>
      `/api/delivery-notes/${(a.input as Record<string, unknown>).id}`,
    body: (a) => a.input,
  },
  delete_delivery_note: {
    method: "DELETE",
    path: (a) => `/api/delivery-notes/${a.id}`,
  },
  batch_delete_delivery_notes: {
    method: "POST",
    path: "/api/delivery-notes/batch-delete",
    body: (a) => a.ids,
  },
  duplicate_delivery_note: {
    method: "POST",
    path: (a) => `/api/delivery-notes/${a.id}/duplicate`,
  },
  convert_delivery_note_to_invoice: {
    method: "POST",
    path: (a) => `/api/delivery-notes/${a.id}/convert-to-invoice`,
  },

  // Client Contacts
  get_client_contacts: { method: "GET", path: "/api/contacts" },
  get_client_contacts_by_client: {
    method: "GET",
    path: (a) => `/api/contacts/by-client/${a.clientId}`,
  },
  get_client_contact: { method: "GET", path: (a) => `/api/contacts/${a.id}` },
  create_client_contact: {
    method: "POST",
    path: "/api/contacts",
    body: (a) => a.input,
  },
  update_client_contact: {
    method: "PUT",
    path: (a) => `/api/contacts/${(a.input as Record<string, unknown>).id}`,
    body: (a) => a.input,
  },
  delete_client_contact: {
    method: "DELETE",
    path: (a) => `/api/contacts/${a.id}`,
  },
  search_contacts: {
    method: "GET",
    path: "/api/contacts/search",
    query: (a) => ({ query: String(a.query || "") }),
  },

  // Reminders
  get_reminders: { method: "GET", path: "/api/reminders" },
  get_pending_reminders: { method: "GET", path: "/api/reminders/pending" },
  get_reminders_by_document: {
    method: "GET",
    path: (a) =>
      `/api/reminders/by-document/${a.documentType}/${a.documentId}`,
  },
  create_reminder: {
    method: "POST",
    path: "/api/reminders",
    body: (a) => a.input,
  },
  mark_reminder_sent: {
    method: "POST",
    path: (a) => `/api/reminders/${a.id}/mark-sent`,
  },
  send_reminder_email: {
    method: "POST",
    path: (a) => `/api/reminders/${a.id}/send`,
  },
  delete_reminder: { method: "DELETE", path: (a) => `/api/reminders/${a.id}` },
  check_and_create_reminders: {
    method: "POST",
    path: "/api/reminders/check-and-create",
  },

  // Reports
  get_revenue_by_month: {
    method: "GET",
    path: "/api/reports/revenue-by-month",
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.startDate) q.startDate = String(a.startDate);
      if (a.endDate) q.endDate = String(a.endDate);
      return q;
    },
  },
  get_revenue_by_client: {
    method: "GET",
    path: "/api/reports/revenue-by-client",
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.startDate) q.startDate = String(a.startDate);
      if (a.endDate) q.endDate = String(a.endDate);
      return q;
    },
  },
  get_product_sales: {
    method: "GET",
    path: "/api/reports/product-sales",
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.startDate) q.startDate = String(a.startDate);
      if (a.endDate) q.endDate = String(a.endDate);
      return q;
    },
  },
  get_outstanding_payments: {
    method: "GET",
    path: "/api/reports/outstanding-payments",
  },
  get_quote_restock: { method: "GET", path: "/api/quotes/restock" },
  get_low_stock: {
    method: "GET",
    path: "/api/reports/low-stock",
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.threshold !== undefined) q.threshold = String(a.threshold);
      if (a.locationId) q.locationId = String(a.locationId);
      return q;
    },
  },
  get_inventory_valuation: {
    method: "GET",
    path: "/api/reports/inventory-valuation",
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.locationId) q.locationId = String(a.locationId);
      return q;
    },
  },
  get_quote_conversion_stats: {
    method: "GET",
    path: "/api/reports/quote-conversion",
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.startDate) q.startDate = String(a.startDate);
      if (a.endDate) q.endDate = String(a.endDate);
      return q;
    },
  },
  get_expenses_report: {
    method: "GET",
    path: "/api/reports/expenses",
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.startDate) q.startDate = String(a.startDate);
      if (a.endDate) q.endDate = String(a.endDate);
      return q;
    },
  },
  get_expenses_by_category: {
    method: "GET",
    path: "/api/reports/expenses-by-category",
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.startDate) q.startDate = String(a.startDate);
      if (a.endDate) q.endDate = String(a.endDate);
      return q;
    },
  },
  get_pipeline_report: {
    method: "GET",
    path: "/api/reports/pipeline",
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.startDate) q.startDate = String(a.startDate);
      if (a.endDate) q.endDate = String(a.endDate);
      return q;
    },
  },
  get_profit_margin: {
    method: "GET",
    path: "/api/reports/profit-margin",
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.startDate) q.startDate = String(a.startDate);
      if (a.endDate) q.endDate = String(a.endDate);
      return q;
    },
  },
  get_cash_journal: {
    method: "GET",
    path: "/api/reports/cash-journal",
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.startDate) q.startDate = String(a.startDate);
      if (a.endDate) q.endDate = String(a.endDate);
      return q;
    },
  },
  get_unclassified_operations: { method: "GET", path: "/api/reports/cash-journal/unclassified" },
  reclassify_operation: { method: "PUT", path: "/api/reports/cash-journal/unclassified", body: (a) => a.input },
  update_cash_journal_opening: {
    method: "PUT",
    path: "/api/settings/cash-journal",
    body: (a) => a.input,
  },
  get_invoice_margin: {
    method: "GET",
    path: "/api/reports/invoice-margin",
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.startDate) q.startDate = String(a.startDate);
      if (a.endDate) q.endDate = String(a.endDate);
      return q;
    },
  },
  get_supplier_spend: {
    method: "GET",
    path: "/api/reports/supplier-spend",
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.startDate) q.startDate = String(a.startDate);
      if (a.endDate) q.endDate = String(a.endDate);
      return q;
    },
  },
  get_tax_summary: {
    method: "GET",
    path: "/api/reports/tax-summary",
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.startDate) q.startDate = String(a.startDate);
      if (a.endDate) q.endDate = String(a.endDate);
      return q;
    },
  },
  get_accounting_export: {
    method: "GET",
    path: "/api/reports/accounting-export",
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.startDate) q.startDate = String(a.startDate);
      if (a.endDate) q.endDate = String(a.endDate);
      return q;
    },
  },

  // Alerts
  get_alerts_summary: { method: "GET", path: "/api/alerts/summary" },
  mark_quote_expired: {
    method: "POST",
    path: (a) => `/api/alerts/mark-quote-expired/${a.quoteId}`,
  },

  // Auth
  login: { method: "POST", path: "/api/auth/login", body: (a) => a.input },
  logout: { method: "POST", path: "/api/auth/logout" },
  get_current_user: { method: "GET", path: "/api/auth/me" },
  get_table_preferences: { method: "GET", path: "/api/auth/table-preferences" },
  complete_tour: { method: "POST", path: "/api/auth/tours", body: (a) => ({ tour: a.tour }) },
  get_onboarding_progress: { method: "GET", path: "/api/onboarding" },
  update_table_preference: {
    method: "PUT",
    path: "/api/auth/table-preferences",
    body: (a) => a.input,
  },
  // TOTP
  totp_setup: { method: "POST", path: "/api/auth/totp/setup" },
  totp_verify_setup: { method: "POST", path: "/api/auth/totp/verify-setup", body: (a) => a.input },
  totp_disable: { method: "POST", path: "/api/auth/totp/disable", body: (a) => a.input },
  totp_verify: { method: "POST", path: "/api/auth/totp/verify", body: (a) => a.input },
  // Sessions
  get_sessions: { method: "GET", path: "/api/auth/sessions" },
  revoke_session: { method: "DELETE", path: (a) => `/api/auth/sessions/${a.id}` },
  revoke_all_sessions: { method: "POST", path: "/api/auth/sessions/revoke-all" },

  get_users: { method: "GET", path: "/api/auth/users" },
  create_user_account: {
    method: "POST",
    path: "/api/auth/users",
    body: (a) => a.input,
  },
  update_user_account: {
    method: "PUT",
    path: (a) => `/api/auth/users/${(a.input as Record<string, unknown>).id}`,
    body: (a) => a.input,
  },
  delete_user_account: {
    method: "DELETE",
    path: (a) => `/api/auth/users/${a.id}`,
  },
  change_own_password: {
    method: "POST",
    path: "/api/auth/change-password",
    body: (a) => ({
      current_password: a.currentPassword,
      new_password: a.newPassword,
    }),
  },
  verify_email: { method: "POST", path: "/api/auth/verify-email", body: (a) => a.input },
  resend_verification: { method: "POST", path: "/api/auth/resend-verification" },
  forgot_password: { method: "POST", path: "/api/auth/forgot-password", body: (a) => a.input },
  reset_password: { method: "POST", path: "/api/auth/reset-password", body: (a) => a.input },

  // Product photos
  get_product_photo_base64: {
    method: "GET",
    path: (a) => `/api/products/${a.productId}/photo`,
  },
  delete_product_photo: {
    method: "DELETE",
    path: (a) => `/api/products/${a.productId}/photo`,
  },

  // Logo
  get_logo_base64: { method: "GET", path: "/api/settings/logo" },
  delete_logo: { method: "DELETE", path: "/api/settings/logo" },

  // Locations / warehouses
  get_locations: { method: "GET", path: "/api/locations" },
  create_location: { method: "POST", path: "/api/locations", body: (a) => a.input },
  update_location: {
    method: "PUT",
    path: (a) => `/api/locations/${(a.input as Record<string, unknown>).id}`,
    body: (a) => a.input,
  },
  delete_location: { method: "DELETE", path: (a) => `/api/locations/${a.id}` },

  // Stock transfers
  get_stock_transfers: { method: "GET", path: "/api/stock-transfers" },
  get_stock_transfer: { method: "GET", path: (a) => `/api/stock-transfers/${a.id}` },
  create_stock_transfer: {
    method: "POST",
    path: "/api/stock-transfers",
    body: (a) => a.input,
  },

  // POS
  get_pos_registers: { method: "GET", path: "/api/pos/registers" },
  get_pos_register: { method: "GET", path: (a) => `/api/pos/registers/${a.id}` },
  create_pos_register: { method: "POST", path: "/api/pos/registers", body: (a) => a.input },
  update_pos_register: {
    method: "PUT",
    path: (a) => `/api/pos/registers/${(a.input as Record<string, unknown>).id}`,
    body: (a) => a.input,
  },
  delete_pos_register: { method: "DELETE", path: (a) => `/api/pos/registers/${a.id}` },
  get_active_pos_session: {
    method: "GET",
    path: (a) => `/api/pos/sessions/active/${a.registerId}`,
  },
  open_pos_session: { method: "POST", path: "/api/pos/sessions/open", body: (a) => a.input },
  close_pos_session: { method: "POST", path: "/api/pos/sessions/close", body: (a) => a.input },
  get_pos_sessions: {
    method: "GET",
    path: "/api/pos/sessions",
    query: listQuery((a) => {
      const q: Record<string, string> = {};
      if (a.registerId) q.register_id = String(a.registerId);
      if (a.userId) q.user_id = String(a.userId);
      if (a.status) q.status = String(a.status);
      return q;
    }),
  },
  get_pos_session_cashiers: { method: "GET", path: "/api/pos/sessions/cashiers" },
  settle_pos_shortage: {
    method: "POST",
    path: (a) => `/api/pos/sessions/${a.sessionId}/shortage`,
    body: (a) => a.input,
  },
  unsettle_pos_shortage: { method: "DELETE", path: (a) => `/api/pos/sessions/${a.sessionId}/shortage` },
  get_staff_balances: { method: "GET", path: "/api/pos/staff-balances" },
  // The owner's drawings and contributions (admin only).
  get_treasury_movements: {
    method: "GET",
    path: "/api/treasury-movements",
    query: (a) => {
      const q: Record<string, string> = {};
      if (a.startDate) q.startDate = String(a.startDate);
      if (a.endDate) q.endDate = String(a.endDate);
      return q;
    },
  },
  create_treasury_movement: { method: "POST", path: "/api/treasury-movements", body: (a) => a.input },
  update_treasury_movement: { method: "PUT", path: (a) => `/api/treasury-movements/${a.id}`, body: (a) => a.input },
  delete_treasury_movement: { method: "DELETE", path: (a) => `/api/treasury-movements/${a.id}` },
  get_staff_ledger: { method: "GET", path: (a) => `/api/pos/staff-balances/${a.userId}` },
  create_staff_repayment: { method: "POST", path: "/api/pos/staff-repayments", body: (a) => a.input },
  delete_staff_repayment: { method: "DELETE", path: (a) => `/api/pos/staff-repayments/${a.id}` },
  get_pos_session_summary: {
    method: "GET",
    path: (a) => `/api/pos/sessions/${a.sessionId}/summary`,
  },
  lookup_product_by_barcode: {
    method: "GET",
    path: (a) => `/api/pos/products/barcode/${a.barcode}`,
  },
  create_pos_transaction: {
    method: "POST",
    path: "/api/pos/transactions",
    body: (a) => a.input,
  },
  get_pos_transaction: {
    method: "GET",
    path: (a) => `/api/pos/transactions/${a.id}`,
  },
  cancel_pos_transaction: {
    method: "POST",
    path: (a) => `/api/pos/transactions/${a.id}/cancel`,
    body: (a) => ({ reason: a.reason }),
  },
  get_pos_session_transactions: {
    method: "GET",
    path: (a) => `/api/pos/sessions/${a.sessionId}/transactions`,
  },
  create_pos_cash_movement: {
    method: "POST",
    path: "/api/pos/cash-movements",
    body: (a) => a.input,
  },
  get_pos_session_cash_movements: {
    method: "GET",
    path: (a) => `/api/pos/sessions/${a.sessionId}/cash-movements`,
  },
  get_pos_printer_configs: { method: "GET", path: "/api/pos/printers" },
  create_pos_printer_config: {
    method: "POST",
    path: "/api/pos/printers",
    body: (a) => a.input,
  },
  update_pos_printer_config: {
    method: "PUT",
    path: (a) => `/api/pos/printers/${(a.input as Record<string, unknown>).id}`,
    body: (a) => a.input,
  },
  delete_pos_printer_config: {
    method: "DELETE",
    path: (a) => `/api/pos/printers/${a.id}`,
  },
  get_daily_pos_report: {
    method: "GET",
    path: "/api/pos/reports/daily",
    query: (a) => {
      const q: Record<string, string> = { date: String(a.date) };
      if (a.registerId) q.registerId = String(a.registerId);
      return q;
    },
  },
  // Import (file upload via FormData)
  import_clients: { method: "POST", path: "/api/import/clients" },
  import_products: { method: "POST", path: "/api/import/products" },
  import_suppliers: { method: "POST", path: "/api/import/suppliers" },
  import_backup: { method: "POST", path: "/api/import/backup", body: (a) => a.data },
};

/**
 * Write commands that are safe to save to the unified offline queue and replay
 * later. Everything else fails immediately when the network is down.
 */
export const QUEUEABLE_COMMANDS: ReadonlySet<string> = new Set([
  "create_client",
  "update_client",
  "create_product",
  "update_product",
  "create_quote",
  "update_quote",
  "create_invoice",
  "update_invoice",
  "create_payment",
  "create_pos_transaction",
]);

export interface BuiltCommandRequest {
  url: string;
  method: HttpMethod;
  /** JSON-serialized request body, if any. */
  body?: string;
}

/**
 * Resolve a command + args into the concrete HTTP request. Used by apiCall
 * and by the offline sync manager when replaying queued commands.
 */
export function buildCommandRequest(
  command: string,
  args?: Record<string, unknown>
): BuiltCommandRequest {
  const endpoint = COMMAND_MAP[command];
  if (!endpoint) {
    throw new Error(`Unknown command: ${command}. No REST mapping found.`);
  }

  const path =
    typeof endpoint.path === "function"
      ? endpoint.path(args || {})
      : endpoint.path;

  let url = `${API_BASE_URL}${path}`;

  // Append query parameters for GET requests
  if (endpoint.query && args) {
    const params = endpoint.query(args);
    const searchParams = new URLSearchParams(params);
    const qs = searchParams.toString();
    if (qs) url += `?${qs}`;
  }

  let body: string | undefined;
  if (
    (endpoint.method === "POST" || endpoint.method === "PUT" || endpoint.method === "DELETE") &&
    args
  ) {
    const bodyData = endpoint.body ? endpoint.body(args) : args;
    if (bodyData !== undefined) {
      body = JSON.stringify(bodyData);
    }
  }

  return { url, method: endpoint.method, body };
}

/**
 * Unified API call.
 * Maps command names to REST endpoints and uses fetch.
 *
 * When a QUEUEABLE write fails with a network error (fetch rejection — not an
 * HTTP error response), the mutation is saved to the unified offline queue and
 * an OfflineQueuedError is thrown so the caller can run its offline UX.
 */
export async function apiCall<T>(
  command: string,
  args?: Record<string, unknown>
): Promise<T> {
  const { url, method, body } = buildCommandRequest(command, args);

  const fetchOpts: RequestInit = {
    method,
    headers: { "Content-Type": "application/json" },
    credentials: "include", // send httpOnly JWT cookie
  };
  if (body !== undefined) {
    fetchOpts.body = body;
  }

  const isWrite = method !== "GET";

  try {
    const res = await fetch(url, fetchOpts);

    if (!res.ok) {
      const text = await res.text();
      throw new ApiError(res.status, text);
    }

    // Handle empty responses (204 No Content, or empty body)
    const contentType = res.headers.get("content-type");
    if (
      res.status === 204 ||
      !contentType ||
      !contentType.includes("application/json")
    ) {
      return undefined as T;
    }

    return res.json() as Promise<T>;
  } catch (err) {
    // HTTP error responses (ApiError) always propagate as-is.
    const isNetworkError =
      !(err instanceof ApiError) &&
      (!navigator.onLine ||
        (err instanceof TypeError &&
          (err.message.includes("fetch") || err.message === "Load failed")));

    if (isWrite && isNetworkError && QUEUEABLE_COMMANDS.has(command)) {
      const queuedId = await queueCommand(command, args ?? {});
      // Typed failure: the caller decides how to surface "saved offline".
      throw new OfflineQueuedError(queuedId, command);
    }

    throw err;
  }
}
