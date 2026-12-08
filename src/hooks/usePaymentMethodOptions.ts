import { useTranslation } from "react-i18next";
import { PAYMENT_METHODS, paymentMethodLabelKey, toPaymentMethod } from "@/lib/payment-methods";

/**
 * The payment methods a form offers, labelled in the user's language.
 *
 * `placeholder` puts an empty first row (a client with no usual method, a
 * payment the user must still pick). `current` is the value already stored:
 * a retired "autre" stays listed for that one record, so opening it does not
 * silently change what it says — any other row no longer offers it.
 */
export function usePaymentMethodOptions(opts: { placeholder?: string; current?: string | null } = {}) {
  const { t } = useTranslation("common");
  const options = PAYMENT_METHODS.map((m) => ({ value: m as string, label: t(paymentMethodLabelKey(m)) }));
  if (opts.current && !toPaymentMethod(opts.current)) {
    options.push({ value: opts.current, label: t(paymentMethodLabelKey(opts.current)) });
  }
  return opts.placeholder !== undefined ? [{ value: "", label: opts.placeholder }, ...options] : options;
}
