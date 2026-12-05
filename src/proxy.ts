import { NextRequest, NextResponse } from "next/server";
import { jwtVerify } from "jose";
import { rateLimitAuth, rateLimitApi } from "@/lib/rate-limit";

const jwtSecret = process.env.JWT_SECRET;
if (!jwtSecret) {
  throw new Error("JWT_SECRET environment variable is required");
}
const JWT_SECRET = new TextEncoder().encode(jwtSecret);

const SUPPORTED_LOCALES = ["en", "fr", "ar"];
const DEFAULT_LOCALE = "en";

async function verifyTokenMiddleware(token: string) {
  try {
    const { payload } = await jwtVerify(token, JWT_SECRET, { algorithms: ["HS256"] });
    return payload;
  } catch {
    return null;
  }
}

// A platform admin impersonating a tenant carries no probook_session cookie;
// admit the request when BOTH the admin session and the signed impersonation
// cookie verify.
async function hasValidImpersonation(req: NextRequest): Promise<boolean> {
  const adminToken = req.cookies.get("probook_admin_session")?.value;
  const impersonateToken = req.cookies.get("probook_impersonate")?.value;
  if (!adminToken || !impersonateToken) return false;

  const adminPayload = await verifyTokenMiddleware(adminToken);
  if (!adminPayload || adminPayload.isPlatformAdmin !== true) return false;

  const impersonatePayload = await verifyTokenMiddleware(impersonateToken);
  if (!impersonatePayload || impersonatePayload.purpose !== "impersonation") return false;

  return true;
}

function getPreferredLocale(req: NextRequest): string {
  // 1. Cookie (returning user)
  const cookie = req.cookies.get("NEXT_LOCALE")?.value;
  if (cookie && SUPPORTED_LOCALES.includes(cookie)) return cookie;

  // 2. Accept-Language header (first-time visitor)
  const acceptLang = req.headers.get("accept-language");
  if (acceptLang) {
    const primary = acceptLang.split(",")[0].split("-")[0].trim();
    if (SUPPORTED_LOCALES.includes(primary)) return primary;
  }

  return DEFAULT_LOCALE;
}

// --- Content-Security-Policy (SEC-8) ---
// Per-request nonce, edge-safe (Web Crypto only).
function generateNonce(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  let binary = "";
  for (const b of bytes) binary += String.fromCharCode(b);
  return btoa(binary);
}

// Single source of truth for the CSP (removed from next.config.ts headers).
// Production script-src: nonce + 'strict-dynamic' — no 'unsafe-inline' /
// 'unsafe-eval'. 'strict-dynamic' lets nonced scripts (Next's framework
// scripts, the Meta Pixel bootstrap) load their own child scripts; the
// connect.facebook.net host entry is the fallback for CSP2 browsers, which
// ignore 'strict-dynamic'.
// Development keeps a permissive policy: React Refresh and `next dev` need
// 'unsafe-eval'/'unsafe-inline' (the nonce is deliberately omitted there,
// since any nonce in the policy would make browsers ignore 'unsafe-inline').
// Uploaded logos and photos are fetched by the browser (PDF rendering reads
// them as data), so the bucket's public origin must be reachable.
function filesOrigin(): string {
  try {
    return new URL(process.env.R2_PUBLIC_URL ?? "").origin;
  } catch {
    return "";
  }
}

function buildCsp(nonce: string): string {
  const scriptSrc =
    process.env.NODE_ENV === "production"
      ? `'self' 'nonce-${nonce}' 'strict-dynamic' 'wasm-unsafe-eval' https://connect.facebook.net`
      : "'self' 'unsafe-inline' 'unsafe-eval' https://connect.facebook.net";
  return [
    "default-src 'self'",
    `script-src ${scriptSrc}`,
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob: https:",
    "font-src 'self' data:",
    `connect-src 'self' data: ${filesOrigin()} https://*.sentry.io https://*.ingest.de.sentry.io https://connect.facebook.net https://www.facebook.com`,
    "worker-src 'self' blob:",
    // blob: is how a generated PDF is handed to the reader — the tab opened for
    // it holds the document in a frame. Without it the tab stays blank, and the
    // only trace is a policy violation in the console.
    "frame-src 'self' blob: https://www.facebook.com",
    "frame-ancestors 'none'",
    "base-uri 'self'",
    "form-action 'self' https://www.facebook.com",
  ].join("; ");
}

function getLocaleFromPath(pathname: string): string | null {
  const segments = pathname.split("/");
  const maybeLocale = segments[1];
  if (SUPPORTED_LOCALES.includes(maybeLocale)) return maybeLocale;
  return null;
}

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;

  // Static assets — pass through
  if (
    pathname.startsWith("/_next") ||
    pathname.startsWith("/favicon") ||
    pathname.startsWith("/manifest") ||
    pathname.startsWith("/probook-icon") ||
    pathname.startsWith("/og-image") ||
    pathname.startsWith("/sw.js") ||
    (pathname.includes(".") && !pathname.startsWith("/api/"))
  ) {
    return NextResponse.next();
  }

  // API routes — no locale prefix, handle auth
  if (pathname.startsWith("/api/")) {
    // CSRF protection: verify Origin header on state-changing requests
    const method = req.method.toUpperCase();
    if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
      const origin = req.headers.get("origin");
      const appHost = req.nextUrl.host;
      if (origin) {
        try {
          const originHost = new URL(origin).host;
          if (originHost !== appHost) {
            return NextResponse.json({ error: "Forbidden" }, { status: 403 });
          }
        } catch {
          return NextResponse.json({ error: "Forbidden" }, { status: 403 });
        }
      }
    }

    // Admin API routes have their own auth
    if (pathname.startsWith("/api/admin/")) {
      // Admin auth routes get the stricter limit
      if (pathname.startsWith("/api/admin/auth/")) {
        const blocked = await rateLimitAuth(req);
        if (blocked) return blocked;
      } else {
        const blocked = await rateLimitApi(req);
        if (blocked) return blocked;
      }
      return NextResponse.next();
    }

    // Public API routes
    const publicApiPaths = [
      "/api/auth/login",
      "/api/auth/signup",
      "/api/auth/forgot-password",
      "/api/auth/reset-password",
      "/api/auth/verify-email",
      "/api/auth/totp/verify",
      "/api/subscription/plans",
      // Test bootstrap endpoints: also public for CI's production-build e2e
      // runs (E2E_TEST_MODE is set only by the CI workflow, never on Vercel).
      ...(process.env.NODE_ENV !== "production" || process.env.E2E_TEST_MODE === "1"
        ? ["/api/test/"]
        : []),
    ];

    // Auth-related public routes get a stricter rate limit (50/min)
    const authApiPaths = [
      "/api/auth/login",
      "/api/auth/signup",
      "/api/auth/forgot-password",
      "/api/auth/reset-password",
      "/api/auth/totp/verify",
    ];
    if (authApiPaths.some((p) => pathname.startsWith(p))) {
      const blocked = await rateLimitAuth(req);
      if (blocked) return blocked;
    }

    if (publicApiPaths.some((p) => pathname.startsWith(p))) {
      return NextResponse.next();
    }

    // Protected API routes — standard rate limit (100/min)
    {
      const blocked = await rateLimitApi(req);
      if (blocked) return blocked;
    }

    // Scheduled jobs authenticate by secret, not by cookie (audit SEC-6).
    //
    // vercel.json schedules three of them; Vercel Cron sends only
    // "Authorization: Bearer ${CRON_SECRET}" and no session cookie, so the
    // check below was answering 401 before the route ever ran — reminders were
    // never created, expired quotes never flipped, sessions never cleaned.
    // Each route under /api/cron enforces the bearer itself; it is only the
    // session requirement that has to step aside. The standard rate limit above
    // still applies, so an unauthenticated caller cannot hammer them.
    if (pathname.startsWith("/api/cron/")) {
      return NextResponse.next();
    }

    // The uptime check is polled from outside, with no session: it only
    // answers "up" or "down" (see the route).
    if (pathname === "/api/health") {
      return NextResponse.next();
    }

    // "Who am I?" is asked on every page, public ones included, and a visitor
    // is a valid answer: the route returns null without a session. Gating it
    // here turned each visit to the landing, the FAQ or the guide into two 401s
    // in the console for what is not an error.
    if (pathname === "/api/auth/me") {
      return NextResponse.next();
    }

    // Protected API routes — require tenant session (or admin impersonation)
    const token = req.cookies.get("probook_session")?.value;
    const session = token ? await verifyTokenMiddleware(token) : null;
    if (!session && !(await hasValidImpersonation(req))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    return NextResponse.next();
  }

  // --- Locale routing for all page routes ---

  const pathLocale = getLocaleFromPath(pathname);

  // No locale in URL → redirect to /{locale}/path
  if (!pathLocale) {
    const locale = getPreferredLocale(req);
    const newPath = pathname === "/" ? `/${locale}` : `/${locale}${pathname}`;
    const url = new URL(newPath, req.url);
    url.search = req.nextUrl.search;
    return NextResponse.redirect(url);
  }

  // Document request: generate the CSP nonce and set the policy on BOTH the
  // forwarded request headers (Next.js App Router reads the request CSP to
  // nonce its own framework <script> tags; x-nonce is read by layouts via
  // headers()) and the response (what the browser enforces).
  const nonce = generateNonce();
  const csp = buildCsp(nonce);
  const requestHeaders = new Headers(req.headers);
  requestHeaders.set("x-nonce", nonce);
  requestHeaders.set("content-security-policy", csp);

  // Persist the locale to a cookie so we remember it for next visit
  const response = NextResponse.next({ request: { headers: requestHeaders } });
  response.headers.set("Content-Security-Policy", csp);
  response.cookies.set("NEXT_LOCALE", pathLocale, {
    path: "/",
    maxAge: 60 * 60 * 24 * 365,
    sameSite: "lax",
  });

  // Path after locale prefix (e.g. /en/dashboard → /dashboard)
  const pathWithoutLocale = pathname.replace(`/${pathLocale}`, "") || "/";

  // Public pages (landing, login, signup, offline) — no auth required
  const publicPaths = ["/", "/login", "/signup", "/offline", "/pricing", "/about", "/contact", "/faq", "/terms", "/privacy", "/forgot-password", "/reset-password", "/verify-email"];
  // The video guide is public too, chapter pages included.
  if (
    publicPaths.includes(pathWithoutLocale) ||
    pathWithoutLocale === "/guide" ||
    pathWithoutLocale.startsWith("/guide/")
  ) {
    return response;
  }

  // Admin pages — admin has its own auth via cookies
  if (pathWithoutLocale.startsWith("/admin")) {
    return response;
  }

  // POS and all other app routes — require tenant session (or admin impersonation)
  const token = req.cookies.get("probook_session")?.value;
  const session = token ? await verifyTokenMiddleware(token) : null;
  if (!session && !(await hasValidImpersonation(req))) {
    return NextResponse.redirect(new URL(`/${pathLocale}/login`, req.url));
  }

  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
