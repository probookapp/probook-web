"use client";

import { ProtectedRoute } from "@/components/shared/ProtectedRoute";
import { PosSessionViewPage } from "@/features/pos-sessions";

export default function PosSessionView() {
  return (
    <ProtectedRoute permission="reports">
      <PosSessionViewPage />
    </ProtectedRoute>
  );
}
