-- Probook's own invoices to its customers: seller identity, legal numbering,
-- frozen issued data.
ALTER TABLE "subscription_invoices" ADD COLUMN "legal_number" TEXT;
ALTER TABLE "subscription_invoices" ADD COLUMN "issued_at" TIMESTAMP(3);
ALTER TABLE "subscription_invoices" ADD COLUMN "issued_data" JSONB;
CREATE UNIQUE INDEX "subscription_invoices_legal_number_key" ON "subscription_invoices"("legal_number");

CREATE TABLE "platform_billing_settings" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "company_name" TEXT,
    "legal_form" TEXT,
    "capital" TEXT,
    "address" TEXT,
    "city" TEXT,
    "postal_code" TEXT,
    "country" TEXT,
    "phone" TEXT,
    "email" TEXT,
    "nif" TEXT,
    "rc" TEXT,
    "nis" TEXT,
    "art" TEXT,
    "bank_name" TEXT,
    "rib" TEXT,
    "vat_rate" DOUBLE PRECISION NOT NULL DEFAULT 19,
    "prices_include_vat" BOOLEAN NOT NULL DEFAULT true,
    "vat_exempt" BOOLEAN NOT NULL DEFAULT false,
    "vat_exemption_mention" TEXT,
    "stamp_duty_on_cash" BOOLEAN NOT NULL DEFAULT true,
    "invoice_prefix" TEXT NOT NULL DEFAULT 'PB',
    "footer_note" TEXT,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_billing_settings_pkey" PRIMARY KEY ("id")
);

CREATE TABLE "platform_invoice_counters" (
    "year" INTEGER NOT NULL,
    "last" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "platform_invoice_counters_pkey" PRIMARY KEY ("year")
);
