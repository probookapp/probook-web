"use client";

import { ProtectedRoute } from "@/components/shared/ProtectedRoute";
import { TreasuryMovementsPage } from "@/features/treasury/TreasuryMovementsPage";

export default function TreasuryMovements() {
  return (
    <ProtectedRoute permission="reports">
      <TreasuryMovementsPage />
    </ProtectedRoute>
  );
}
