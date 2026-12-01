import { NextRequest, NextResponse } from "next/server";
import { loadPublicPlans, resolveVisitor } from "@/lib/public-plans";

export async function GET(req: NextRequest) {
  try {
    // An explicit ?currency= wins; otherwise the visitor's country decides.
    const { country, currency } = resolveVisitor(
      req.headers,
      req.nextUrl.searchParams.get("currency")
    );
    // Uncached: the subscription wall and the admin read it right after a change.
    const body = await loadPublicPlans(currency);
    return NextResponse.json({ ...body, detected_country: country });
  } catch (error) {
    console.error("[subscription/plans] Error:", error);
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
}
