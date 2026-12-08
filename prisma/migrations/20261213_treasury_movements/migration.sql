-- What moved a till's cash, so the cash journal can read the drawer without
-- counting a supplier payment or an owner's drawing twice.
ALTER TABLE "pos_cash_movements" ADD COLUMN "source" TEXT NOT NULL DEFAULT 'MANUAL';
UPDATE "pos_cash_movements" SET "source" = 'REFUND' WHERE "reason" LIKE 'Refund for ticket %';
UPDATE "pos_cash_movements" SET "source" = 'CANCEL' WHERE "reason" LIKE 'Cancelled ticket %';
UPDATE "pos_cash_movements" SET "source" = 'PURCHASE' WHERE "reason" LIKE 'Purchase Order %';

-- The owner's drawings and contributions: treasury, never profit.
CREATE TABLE "treasury_movements" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "direction" TEXT NOT NULL,
    "amount" DECIMAL(16,3) NOT NULL,
    "date" DATE NOT NULL,
    "reason" TEXT NOT NULL,
    "method" TEXT NOT NULL,
    "notes" TEXT,
    "created_by_id" TEXT,
    "pos_cash_movement_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "treasury_movements_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "treasury_movements_pos_cash_movement_id_key" ON "treasury_movements"("pos_cash_movement_id");
CREATE INDEX "treasury_movements_tenant_id_date_idx" ON "treasury_movements"("tenant_id", "date");

ALTER TABLE "treasury_movements" ADD CONSTRAINT "treasury_movements_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "treasury_movements" ADD CONSTRAINT "treasury_movements_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE "treasury_movements" ADD CONSTRAINT "treasury_movements_pos_cash_movement_id_fkey" FOREIGN KEY ("pos_cash_movement_id") REFERENCES "pos_cash_movements"("id") ON DELETE SET NULL ON UPDATE CASCADE;
