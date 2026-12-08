-- How a client or supplier usually pays, and the business-wide fallback.
ALTER TABLE "clients" ADD COLUMN "default_payment_method" TEXT;
ALTER TABLE "suppliers" ADD COLUMN "default_payment_method" TEXT;
ALTER TABLE "company_settings" ADD COLUMN "default_payment_method" TEXT NOT NULL DEFAULT 'especes';
