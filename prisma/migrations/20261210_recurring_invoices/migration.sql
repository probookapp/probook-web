-- Recurring invoices: a schedule that produces a new invoice at a fixed rhythm,
-- and the link from each invoice to the series it belongs to.
CREATE TABLE "recurring_invoices" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "frequency" TEXT NOT NULL,
    "interval" INTEGER NOT NULL DEFAULT 1,
    "anchor_date" DATE NOT NULL,
    "anchor_count" INTEGER NOT NULL DEFAULT 0,
    "next_run_date" DATE,
    "end_date" DATE,
    "max_occurrences" INTEGER,
    "generated_count" INTEGER NOT NULL DEFAULT 0,
    "auto_issue" BOOLEAN NOT NULL DEFAULT false,
    "status" TEXT NOT NULL DEFAULT 'ACTIVE',
    "last_run_at" TIMESTAMP(3),
    "last_error" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "recurring_invoices_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "recurring_invoices_tenant_id_idx" ON "recurring_invoices"("tenant_id");
CREATE INDEX "recurring_invoices_status_next_run_date_idx" ON "recurring_invoices"("status", "next_run_date");

ALTER TABLE "recurring_invoices" ADD CONSTRAINT "recurring_invoices_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

ALTER TABLE "invoices" ADD COLUMN "recurring_invoice_id" TEXT;
CREATE INDEX "invoices_recurring_invoice_id_idx" ON "invoices"("recurring_invoice_id");
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_recurring_invoice_id_fkey" FOREIGN KEY ("recurring_invoice_id") REFERENCES "recurring_invoices"("id") ON DELETE SET NULL ON UPDATE CASCADE;
