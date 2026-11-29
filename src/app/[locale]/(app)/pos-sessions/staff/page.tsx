"use client";

import { ProtectedRoute } from "@/components/shared/ProtectedRoute";
import { StaffBalancesPage } from "@/features/pos-sessions";

export default function StaffBalances() {
  return (
    <ProtectedRoute permission="reports">
      <StaffBalancesPage />
    </ProtectedRoute>
  );
}
