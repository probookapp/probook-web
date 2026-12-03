-- Whether issued invoices are e-mailed to the customer by default.
ALTER TABLE "platform_billing_settings" ADD COLUMN "email_invoices" BOOLEAN NOT NULL DEFAULT true;
