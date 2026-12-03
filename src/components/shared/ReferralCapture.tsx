"use client";

import { useEffect } from "react";
import { captureReferralFromUrl } from "@/lib/referral-capture";

/** Remembers a ?ref= code from whichever page a shared link opens. */
export function ReferralCapture() {
  useEffect(() => {
    captureReferralFromUrl();
  }, []);
  return null;
}
