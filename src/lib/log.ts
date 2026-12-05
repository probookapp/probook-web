/**
 * Structured logs: one JSON object per line, which Vercel's log view (and any
 * log drain behind it) can filter by field — "every 500 of this business this
 * week", "the slowest routes" — where free text can only be searched.
 *
 * Production only: in development the dev server already prints each request,
 * and tests would drown in it.
 *
 * Never put personal data in a field: no query string, no request body, no
 * email or name. Ids are enough to find the rest in the database.
 */

type Level = "info" | "warn" | "error";
type Fields = Record<string, string | number | boolean | null | undefined>;

export function log(level: Level, event: string, fields: Fields = {}): void {
  if (process.env.NODE_ENV !== "production") return;
  const line = JSON.stringify({ level, event, time: new Date().toISOString(), ...fields });
  if (level === "error") console.error(line);
  else if (level === "warn") console.warn(line);
  else console.log(line);
}

export interface RequestFacts {
  tenantId?: string;
  userId?: string;
}

/** One line per API request, written once it has been answered. */
export function logRequest(req: Request, status: number, startedAt: number, facts: RequestFacts): void {
  log(status >= 500 ? "error" : status >= 400 ? "warn" : "info", "api_request", {
    method: req.method,
    // The path only: a query string can carry what a user typed in a search.
    path: new URL(req.url).pathname,
    status,
    duration_ms: Math.round(performance.now() - startedAt),
    tenant_id: facts.tenantId,
    user_id: facts.userId,
    // Vercel's id for the request, the same one its own log view shows.
    request_id: req.headers.get("x-vercel-id") ?? undefined,
  });
}
