import { describe, it, expect } from "vitest";
import { databaseUrl } from "../db";

describe("databaseUrl", () => {
  it("spells the modes pg 8 already verifies as verify-full", () => {
    for (const mode of ["require", "prefer", "verify-ca"]) {
      expect(databaseUrl(`postgresql://u:p@h/db?sslmode=${mode}&channel_binding=require`)).toBe(
        "postgresql://u:p@h/db?sslmode=verify-full&channel_binding=require",
      );
      expect(databaseUrl(`postgresql://u:p@h/db?x=1&sslmode=${mode}`)).toBe(
        "postgresql://u:p@h/db?x=1&sslmode=verify-full",
      );
    }
  });

  it("leaves other modes, other parameters and URLs without sslmode alone", () => {
    for (const url of [
      "postgresql://u:p@localhost:5432/db",
      "postgresql://u:p@h/db?sslmode=disable",
      "postgresql://u:p@h/db?sslmode=verify-full",
      "postgresql://u:p@h/db?channel_binding=require",
    ]) {
      expect(databaseUrl(url)).toBe(url);
    }
  });
});
