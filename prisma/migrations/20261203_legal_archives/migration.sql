-- Accounting records kept 10 years after a business is deleted.
CREATE TABLE "legal_archives" (
    "id" TEXT NOT NULL,
    "tenant_id" TEXT NOT NULL,
    "tenant_name" TEXT NOT NULL,
    "tenant_slug" TEXT NOT NULL,
    "data" TEXT NOT NULL,
    "summary" JSONB NOT NULL,
    "deleted_by" TEXT NOT NULL,
    "data_request_id" TEXT,
    "retain_until" TIMESTAMP(3) NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "legal_archives_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "legal_archives_retain_until_idx" ON "legal_archives"("retain_until");
