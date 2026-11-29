"use client";

import { ProtectedRoute } from "@/components/shared/ProtectedRoute";
import { PosSessionsPage } from "@/features/pos-sessions";

export default function PosSessions() {
  return (
    <ProtectedRoute permission="reports">
      <PosSessionsPage />
    </ProtectedRoute>
  );
}
