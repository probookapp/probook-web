-- A subscription request freezes the coupon's terms when it is filed.
ALTER TABLE "subscription_requests" ADD COLUMN "coupon_id" TEXT;
ALTER TABLE "subscription_requests" ADD COLUMN "coupon_discount_type" TEXT;
ALTER TABLE "subscription_requests" ADD COLUMN "coupon_discount_value" INTEGER;
ALTER TABLE "subscription_requests" ADD COLUMN "coupon_currency" TEXT;

ALTER TABLE "subscription_requests" ADD CONSTRAINT "subscription_requests_coupon_id_fkey"
  FOREIGN KEY ("coupon_id") REFERENCES "coupons"("id") ON DELETE SET NULL ON UPDATE CASCADE;
