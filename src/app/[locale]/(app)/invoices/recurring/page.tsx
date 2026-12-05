"use client";

import { ProtectedRoute } from "@/components/shared/ProtectedRoute";
import { RecurringInvoicesPage } from "@/features/invoices";

export default function RecurringInvoices() {
  return (
    <ProtectedRoute permission="invoices">
      <RecurringInvoicesPage />
    </ProtectedRoute>
  );
}
