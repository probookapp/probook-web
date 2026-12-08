/**
 * Where money sits once it has changed hands: in the cash drawer, in cheques
 * not yet banked, or at the bank.
 *
 * Three screens grew three vocabularies for the same few methods:
 *  - invoice payments and expenses: "especes", "cheque", "virement", "carte",
 *    "prelevement", and the retired "autre" (lower-case French, see PaymentForm);
 *  - the till: "CASH", "CHEQUE", "CARD", "TRANSFER", "CREDIT";
 *  - supplier payments: "CASH", "CHECK", "BANK_TRANSFER", "OTHER".
 * Rows of every kind are already stored, so instead of rewriting them this is
 * the one place that reads any of them, for the cash journal and the FEC.
 */

export const MONEY_BUCKETS = ["cash", "cheque", "bank"] as const;
export type MoneyBucket = (typeof MONEY_BUCKETS)[number];

const BUCKET_OF: Record<string, MoneyBucket | null> = {
  especes: "cash",
  cash: "cash",
  cheque: "cheque",
  check: "cheque",
  virement: "bank",
  transfer: "bank",
  bank_transfer: "bank",
  carte: "bank",
  card: "bank",
  prelevement: "bank",
  // Sold on account at the till: no money moved.
  credit: null,
};

/**
 * Every stored spelling that lands in a bucket, for database filters: the
 * rows outside it are the ones with no known method. Both cases, since the
 * vocabularies differ (especes / CASH / BANK_TRANSFER).
 */
export const TRACKED_METHOD_SPELLINGS: string[] = Object.entries(BUCKET_OF)
  .filter(([, bucket]) => bucket !== null)
  .flatMap(([method]) => [method, method.toUpperCase()]);

/**
 * The bucket a payment method lands in, or null when it is not money that can
 * be followed ("autre", a till sale on credit, an unknown legacy value).
 */
export function moneyBucket(method: string | null | undefined): MoneyBucket | null {
  if (!method) return null;
  return BUCKET_OF[method.trim().toLowerCase()] ?? null;
}

/**
 * The methods a payment, an expense or a default can be set to: the invoice
 * payments' vocabulary, so one set of labels (common:payments.methods.*)
 * serves all of them.
 *
 * "autre" is no longer offered. A payment of unknown method lands in no
 * cash-journal balance, so it was counted as paid on the invoice and missing
 * from the treasury — the exact gap customers kept running into. Old rows that
 * carry it still read back (as "Autre") and can be corrected.
 */
export const PAYMENT_METHODS = ["especes", "cheque", "virement", "carte", "prelevement"] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];
export const LEGACY_OTHER_METHODS = ["autre", "other"] as const;

/** Still accepted on write, so an old expense can be saved without retyping it. */
export const EXPENSE_PAYMENT_METHODS = [...PAYMENT_METHODS, "autre"] as const;
export type ExpensePaymentMethod = (typeof EXPENSE_PAYMENT_METHODS)[number];

export function isPaymentMethod(value: unknown): value is PaymentMethod {
  return typeof value === "string" && (PAYMENT_METHODS as readonly string[]).includes(value);
}

/**
 * Any stored method, from any vocabulary, in the payments' own one; null when
 * it names no real method ("autre", "other", a till sale on credit).
 */
export function toPaymentMethod(method: string | null | undefined): PaymentMethod | null {
  switch ((method ?? "").trim().toLowerCase()) {
    case "especes":
    case "cash":
      return "especes";
    case "cheque":
    case "check":
      return "cheque";
    case "virement":
    case "transfer":
    case "bank_transfer":
      return "virement";
    case "carte":
    case "card":
      return "carte";
    case "prelevement":
      return "prelevement";
    default:
      return null;
  }
}

/**
 * The first real method among the candidates, most specific first — the
 * document's own, then its client's or supplier's, then the business's.
 * Cash when none of them names one: it is what an unrecorded payment most
 * likely was, and unlike "autre" it is counted somewhere.
 */
export function resolvePaymentMethod(...candidates: (string | null | undefined)[]): PaymentMethod {
  for (const candidate of candidates) {
    const method = toPaymentMethod(candidate);
    if (method) return method;
  }
  return "especes";
}

/** Supplier payments keep their own stored vocabulary (CASH/CHECK/BANK_TRANSFER). */
export function toSupplierPaymentMethod(method: string | null | undefined): "CASH" | "CHECK" | "BANK_TRANSFER" | null {
  switch (toPaymentMethod(method)) {
    case "especes":
      return "CASH";
    case "cheque":
      return "CHECK";
    case "virement":
    case "carte":
    case "prelevement":
      return "BANK_TRANSFER";
    default:
      return null;
  }
}

/** The invoice's legal "mode de paiement" mention (CASH/CHEQUE/TRANSFER/CARD). */
export function toInvoicePaymentMention(method: string | null | undefined): "CASH" | "CHEQUE" | "TRANSFER" | "CARD" | null {
  switch (toPaymentMethod(method)) {
    case "especes":
      return "CASH";
    case "cheque":
      return "CHEQUE";
    case "virement":
    case "prelevement":
      return "TRANSFER";
    case "carte":
      return "CARD";
    default:
      return null;
  }
}

/**
 * How an employee pays back what they owe: in money, or held back from their
 * wages ("retenue"), where no money changes hands and the cash journal has
 * nothing to record.
 */
export const STAFF_REPAYMENT_METHODS = ["especes", "cheque", "virement", "retenue"] as const;
export type StaffRepaymentMethod = (typeof STAFF_REPAYMENT_METHODS)[number];
export const WAGE_DEDUCTION = "retenue";

/** The common:payments.methods.* label key of a method from any vocabulary. */
export function paymentMethodLabelKey(method: string | null | undefined): string {
  switch ((method ?? "").trim().toLowerCase()) {
    case "especes":
    case "cash":
      return "payments.methods.cash";
    case "cheque":
    case "check":
      return "payments.methods.check";
    case "virement":
    case "transfer":
    case "bank_transfer":
      return "payments.methods.transfer";
    case "carte":
    case "card":
      return "payments.methods.card";
    case "prelevement":
      return "payments.methods.directDebit";
    default:
      return "payments.methods.other";
  }
}
