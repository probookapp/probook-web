-- Till session history: a closing shortage can be written off as an expense
-- (expenses.pos_session_id) or charged to an employee (staff_debts), who pays
-- it back (staff_repayments). See src/lib/pos-shortage.ts.

-- AlterTable
ALTER TABLE "expenses" ADD COLUMN     "pos_session_id" TEXT;

-- CreateTable
CREATE TABLE "staff_debts" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "pos_session_id" TEXT,
    "amount" DECIMAL(16,3) NOT NULL,
    "date" DATE NOT NULL,
    "reason" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_debts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "staff_repayments" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "amount" DECIMAL(16,3) NOT NULL,
    "date" DATE NOT NULL,
    "method" TEXT NOT NULL,
    "notes" TEXT,
    "created_by_id" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_repayments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_debts_pos_session_id_key" ON "staff_debts"("pos_session_id");

-- CreateIndex
CREATE INDEX "staff_debts_tenant_id_user_id_idx" ON "staff_debts"("tenant_id", "user_id");

-- CreateIndex
CREATE INDEX "staff_repayments_tenant_id_user_id_idx" ON "staff_repayments"("tenant_id", "user_id");

-- CreateIndex
CREATE UNIQUE INDEX "expenses_pos_session_id_key" ON "expenses"("pos_session_id");

-- CreateIndex
CREATE INDEX "pos_sessions_tenant_id_opened_at_idx" ON "pos_sessions"("tenant_id", "opened_at");

-- AddForeignKey
ALTER TABLE "expenses" ADD CONSTRAINT "expenses_pos_session_id_fkey" FOREIGN KEY ("pos_session_id") REFERENCES "pos_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_debts" ADD CONSTRAINT "staff_debts_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_debts" ADD CONSTRAINT "staff_debts_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_debts" ADD CONSTRAINT "staff_debts_pos_session_id_fkey" FOREIGN KEY ("pos_session_id") REFERENCES "pos_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_debts" ADD CONSTRAINT "staff_debts_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_repayments" ADD CONSTRAINT "staff_repayments_tenant_id_fkey" FOREIGN KEY ("tenant_id") REFERENCES "tenants"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_repayments" ADD CONSTRAINT "staff_repayments_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "staff_repayments" ADD CONSTRAINT "staff_repayments_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

