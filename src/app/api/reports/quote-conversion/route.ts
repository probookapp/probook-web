import { NextResponse } from "next/server";
import { withAuth, toSnakeCase } from "@/lib/api-utils";
import { requirePermission } from "@/lib/permissions-server";
import { prisma } from "@/lib/db";
import { num } from "@/lib/money";
import { reportRange } from "@/lib/report-range";

export const GET = withAuth(async (req, { tenantId, session }) => {
  const denied = await requirePermission(session, "reports", "view");
  if (denied) return denied;
  // By the quote's own date, as in the pipeline: the day it was keyed in could
  // put the same quote in another period than the one it says.
  const range = await reportRange(tenantId, req.url);
  const quotes = await prisma.quote.findMany({
    where: { tenantId, issueDate: range.dates },
  });

  const totalQuotes = quotes.length;
  const acceptedQuotes = quotes.filter((q) => q.status === "ACCEPTED");
  const convertedQuotes = acceptedQuotes.length;
  // The gap between quoted and won used to be one undifferentiated number.
  // Split out the refusals: they are the part of it that has an answer, and
  // the part worth asking why about.
  const refusedQuotes = quotes.filter((q) => q.status === "REFUSED").length;
  const conversionRate =
    totalQuotes > 0
      ? Math.round((convertedQuotes / totalQuotes) * 10000) / 100
      : 0;

  const totalQuotedAmount = quotes.reduce((sum, q) => sum + num(q.total), 0);
  const convertedAmount = acceptedQuotes.reduce((sum, q) => sum + num(q.total), 0);

  return NextResponse.json(
    toSnakeCase({
      totalQuotes,
      convertedQuotes,
      refusedQuotes,
      conversionRate,
      totalQuotedAmount,
      convertedAmount,
    })
  );
});
