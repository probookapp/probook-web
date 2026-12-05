import { afterEach, describe, expect, it, vi } from "vitest";
import { logRequest } from "../log";

describe("logRequest", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it("writes one JSON line in production, without the query string", () => {
    vi.stubEnv("NODE_ENV", "production");
    const out = vi.spyOn(console, "warn").mockImplementation(() => {});
    const req = new Request("https://www.probookapp.net/api/clients?search=Ahmed", {
      headers: { "x-vercel-id": "cdg1::abc" },
    });

    logRequest(req, 404, performance.now() - 12, { tenantId: "t1", userId: "u1" });

    expect(out).toHaveBeenCalledTimes(1);
    const line = JSON.parse(out.mock.calls[0][0] as string);
    expect(line).toMatchObject({
      level: "warn",
      event: "api_request",
      method: "GET",
      path: "/api/clients",
      status: 404,
      tenant_id: "t1",
      user_id: "u1",
      request_id: "cdg1::abc",
    });
    expect(line.duration_ms).toBeGreaterThanOrEqual(12);
    expect(out.mock.calls[0][0]).not.toContain("Ahmed");
  });

  it("is an error line for a 500, and silent outside production", () => {
    vi.stubEnv("NODE_ENV", "production");
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    logRequest(new Request("https://x.test/api/invoices"), 500, performance.now(), {});
    expect(JSON.parse(err.mock.calls[0][0] as string).level).toBe("error");

    vi.stubEnv("NODE_ENV", "development");
    const info = vi.spyOn(console, "log").mockImplementation(() => {});
    logRequest(new Request("https://x.test/api/invoices"), 200, performance.now(), {});
    expect(info).not.toHaveBeenCalled();
  });
});
