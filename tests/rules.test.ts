import path from "node:path";
import { describe, expect, it } from "vitest";
import { scanProject } from "../src/engine.js";

describe("semantic rules", () => {
  it("flags all buggy currency cases and zero clean cases", () => {
    const bad = scanProject({
      targetPath: path.resolve("tests/fixtures/currency/bad.ts"),
      rules: ["currency"],
    });
    expect(bad.findings.length).toBeGreaterThanOrEqual(6);
    expect(bad.findings.every((f) => f.rule === "currency-unit-mismatch")).toBe(true);

    const clean = scanProject({
      targetPath: path.resolve("tests/fixtures/currency/clean.ts"),
      rules: ["currency"],
    });
    expect(clean.findings).toEqual([]);
  });

  it("flags all buggy time-unit cases and zero clean cases", () => {
    const bad = scanProject({
      targetPath: path.resolve("tests/fixtures/time-units/bad.ts"),
      rules: ["time"],
    });
    expect(bad.findings.length).toBeGreaterThanOrEqual(6);
    expect(bad.findings.every((f) => f.rule === "time-unit-mismatch")).toBe(true);

    const clean = scanProject({
      targetPath: path.resolve("tests/fixtures/time-units/clean.ts"),
      rules: ["time"],
    });
    expect(clean.findings).toEqual([]);
  });

  it("flags naive date & locale traps in server files while skipping clean files & UI components", () => {
    const bad = scanProject({
      targetPath: path.resolve("tests/fixtures/timezone/api/bad.ts"),
      rules: ["timezone"],
    });
    expect(bad.findings.length).toBeGreaterThanOrEqual(6);
    expect(bad.findings.every((f) => f.rule === "timezone-trap")).toBe(true);

    const clean = scanProject({
      targetPath: path.resolve("tests/fixtures/timezone/api/clean.ts"),
      rules: ["timezone"],
    });
    expect(clean.findings).toEqual([]);

    const ui = scanProject({
      targetPath: path.resolve("tests/fixtures/timezone/components/DateBadge.tsx"),
      rules: ["timezone"],
    });
    expect(ui.findings).toEqual([]);
  });

  it("flags missing tenant scopes across Prisma, Drizzle, and raw SQL with zero false positives on clean queries", () => {
    const dir = path.resolve("tests/fixtures/tenant-scope");
    const result = scanProject({
      targetPath: dir,
      rules: ["tenant"],
    });

    const badFindings = result.findings.filter((f) => f.file.endsWith("bad.ts"));
    const cleanFindings = result.findings.filter((f) => f.file.endsWith("clean.ts"));

    expect(badFindings.length).toBeGreaterThanOrEqual(7);
    expect(badFindings.every((f) => f.rule === "missing-tenant-scope")).toBe(true);
    expect(cleanFindings).toEqual([]);
  });
});
