// Shared by the server (lib/tenant-data.ts) and the admin page: no imports.

/**
 * The kinds that make an archive a legal obligation. Users, registers or a
 * subscription row alone are not accounting records: a business with none of
 * these has nothing the law asks to keep.
 */
const ACCOUNTING_KINDS = [
  "invoices",
  "creditNotes",
  "payments",
  "deliveryNotes",
  "expenses",
  "purchaseOrders",
  "supplierPayments",
  "supplierAdjustments",
  "supplierReturns",
  "posTransactions",
  "posCashMovements",
  "posJournalEntries",
  "posClosures",
  "staffDebts",
  "staffRepayments",
  "treasuryMovements",
  "subscriptionInvoices",
] as const;

/** True when an archive summary (camelCase or snake_case keys) holds any accounting record. */
export function holdsAccountingRecords(summary: Record<string, unknown> | null | undefined): boolean {
  if (!summary) return false;
  return ACCOUNTING_KINDS.some((k) => {
    const snake = k.replace(/[A-Z]/g, (c) => `_${c.toLowerCase()}`);
    return Number(summary[k] ?? summary[snake] ?? 0) > 0;
  });
}
