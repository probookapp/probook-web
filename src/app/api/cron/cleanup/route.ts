import { NextRequest, NextResponse } from "next/server";
import * as Sentry from "@sentry/nextjs";
import { prisma } from "@/lib/db";
import { isCronAuthorized } from "@/lib/cron-auth";

// Daily housekeeping job (vercel.json schedules this at 03:00).
//
// Retention rules:
//   - RateLimitLog: rows older than 30 days are deleted.
//   - PasswordResetToken / EmailVerificationToken / AdminPasswordResetToken:
//     expired rows (expiresAt < now) are deleted — used-but-unexpired rows are
//     kept until they expire.
//   - UserSession: expired rows (expiresAt < now) are deleted outright. An
//     expired session can never authenticate again (the JWT lifetime matches),
//     so keeping a revoked row would only bloat the table.
//   - LegalArchive: deleted once retainUntil (10 years after the business was
//     deleted) has passed — see lib/tenant-data.ts.

const MS_PER_DAY = 24 * 60 * 60 * 1000;
const RATE_LIMIT_LOG_RETENTION_DAYS = 30;

export const GET = async (req: NextRequest) => {
  if (!isCronAuthorized(req, "cleanup")) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  try {
    const now = new Date();
    const rateLimitCutoff = new Date(
      now.getTime() - RATE_LIMIT_LOG_RETENTION_DAYS * MS_PER_DAY
    );

    const [
      rateLimitLogs,
      passwordResetTokens,
      emailVerificationTokens,
      adminPasswordResetTokens,
      userSessions,
      legalArchives,
    ] = await Promise.all([
      prisma.rateLimitLog.deleteMany({
        where: { createdAt: { lt: rateLimitCutoff } },
      }),
      prisma.passwordResetToken.deleteMany({
        where: { expiresAt: { lt: now } },
      }),
      prisma.emailVerificationToken.deleteMany({
        where: { expiresAt: { lt: now } },
      }),
      prisma.adminPasswordResetToken.deleteMany({
        where: { expiresAt: { lt: now } },
      }),
      prisma.userSession.deleteMany({
        where: { expiresAt: { lt: now } },
      }),
      // A deleted business's accounting records, once their 10 years are up.
      prisma.legalArchive.deleteMany({
        where: { retainUntil: { lt: now } },
      }),
    ]);

    return NextResponse.json({
      rate_limit_logs_deleted: rateLimitLogs.count,
      password_reset_tokens_deleted: passwordResetTokens.count,
      email_verification_tokens_deleted: emailVerificationTokens.count,
      admin_password_reset_tokens_deleted: adminPasswordResetTokens.count,
      user_sessions_deleted: userSessions.count,
      legal_archives_deleted: legalArchives.count,
    });
  } catch (error) {
    console.error("Cron cleanup error:", error);
    Sentry.captureException(error, { tags: { route: "/api/cron/cleanup" } });
    return NextResponse.json({ error: "Internal server error" }, { status: 500 });
  }
};
