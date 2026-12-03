/**
 * Coupon codes are matched without regard to case or surrounding spaces:
 * "promo10 " typed by a customer is the "PROMO10" the admin created. Every
 * place a code is stored or looked up goes through this.
 */
export function normalizeCouponCode(code: string): string {
  return code.trim().toUpperCase();
}
