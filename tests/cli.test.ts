import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";

const CLI_PATH = path.resolve("dist/cli.js");
const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("CLI integration", () => {
  it("exits 1 with JSON output on buggy fixtures", () => {
    const res = spawnSync(
      process.execPath,
      [CLI_PATH, "check", "tests/fixtures/currency/bad.ts", "--format", "json", "--rules", "currency"],
      { encoding: "utf8" },
    );
    expect(res.status).toBe(1);
    const parsed = JSON.parse(res.stdout);
    expect(parsed.findings.length).toBeGreaterThanOrEqual(6);
    expect(parsed.summary.errors).toBeGreaterThanOrEqual(6);
  });

  it("exits 0 on clean fixtures and emits valid SARIF 2.1.0", () => {
    const res = spawnSync(
      process.execPath,
      [CLI_PATH, "check", "tests/fixtures/currency/clean.ts", "--format", "sarif", "--rules", "currency"],
      { encoding: "utf8" },
    );
    expect(res.status).toBe(0);
    const sarif = JSON.parse(res.stdout);
    expect(sarif.version).toBe("2.1.0");
    expect(sarif.runs[0].tool.driver.name).toBe("invariants");
    expect(sarif.runs[0].results).toEqual([]);
  });

  it("exits 2 on invalid flags or bad rule names", () => {
    const res = spawnSync(
      process.execPath,
      [CLI_PATH, "check", "tests/fixtures/currency/clean.ts", "--rules", "nonexistent"],
      { encoding: "utf8" },
    );
    expect(res.status).toBe(2);
    expect(res.stderr).toContain("Unknown rule");
  });

  it("init generates a valid .invariantsrc.json with detected tenant columns", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "invariants-init-"));
    tempDirs.push(tmp);
    fs.mkdirSync(path.join(tmp, "prisma"));
    fs.writeFileSync(
      path.join(tmp, "prisma", "schema.prisma"),
      `model Item { id String @id\n workspaceId String }`,
      "utf8",
    );

    execFileSync(process.execPath, [CLI_PATH, "init", tmp], { encoding: "utf8" });
    const cfg = JSON.parse(fs.readFileSync(path.join(tmp, ".invariantsrc.json"), "utf8"));
    expect(cfg.tenantColumns).toContain("workspaceId");
  });

  it("MCP stdio server lists check_invariants and executes it cleanly", () => {
    const initReq = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2024-11-05",
        capabilities: {},
        clientInfo: { name: "test", version: "0.0.1" },
      },
    });
    const listReq = JSON.stringify({
      jsonrpc: "2.0",
      id: 2,
      method: "tools/list",
      params: {},
    });
    const callReq = JSON.stringify({
      jsonrpc: "2.0",
      id: 3,
      method: "tools/call",
      params: {
        name: "check_invariants",
        arguments: {
          path: path.resolve("tests/fixtures/currency/bad.ts"),
          rules: ["currency"],
        },
      },
    });

    const res = spawnSync(process.execPath, [CLI_PATH, "mcp"], {
      input: `${initReq}\n${listReq}\n${callReq}\n`,
      encoding: "utf8",
      timeout: 8000,
    });

    expect(res.stdout).toContain("check_invariants");
    expect(res.stdout).toContain("currency-unit-mismatch");
  });
});
