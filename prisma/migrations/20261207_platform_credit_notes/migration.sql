-- Credit notes cancelling issued Probook invoices (refunds).
CREATE TABLE "platform_credit_notes" (
    "id" TEXT NOT NULL,
    "invoice_id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "legal_number" TEXT NOT NULL,
    "issued_at" TIMESTAMP(3) NOT NULL,
    "amount" INTEGER NOT NULL,
    "reason" TEXT,
    "issued_data" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_credit_notes_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "platform_credit_notes_legal_number_key" ON "platform_credit_notes"("legal_number");
CREATE INDEX "platform_credit_notes_tenant_id_idx" ON "platform_credit_notes"("tenant_id");

ALTER TABLE "platform_credit_notes" ADD CONSTRAINT "platform_credit_notes_invoice_id_fkey" FOREIGN KEY ("invoice_id") REFERENCES "subscription_invoices"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "platform_credit_note_counters" (
    "year" INTEGER NOT NULL,
    "last" INTEGER NOT NULL DEFAULT 0,

    CONSTRAINT "platform_credit_note_counters_pkey" PRIMARY KEY ("year")
);
