import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { scanProject } from "../src/engine.js";
import { parseUnifiedDiff } from "../src/scanner.js";
import { extractSuppressions, filterSuppressions } from "../src/suppressions.js";

const tempDirs: string[] = [];

afterEach(() => {
  while (tempDirs.length > 0) {
    fs.rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe("suppressions", () => {
  it("supports same-line and next-line ignore directives with reasons", () => {
    const lines = [
      `const a = totalCents * 100; // invariants-ignore: currency-unit-mismatch legacy api`,
      `// invariants-ignore-next-line: time-unit-mismatch intentional unit`,
      `setTimeout(fn, delaySec);`,
      `const b = totalCents * 100;`,
    ];
    const directives = extractSuppressions(lines);
    expect(directives).toHaveLength(2);
    expect(directives[0].kind).toBe("same-line");
    expect(directives[0].reason).toBe("legacy api");
    expect(directives[1].kind).toBe("next-line");

    const { kept, suppressedCount } = filterSuppressions(
      [
        {
          rule: "currency-unit-mismatch",
          severity: "error",
          file: "a.ts",
          line: 1,
          column: 1,
          message: "m",
          hint: "h",
          snippet: "",
        },
        {
          rule: "time-unit-mismatch",
          severity: "warn",
          file: "a.ts",
          line: 3,
          column: 1,
          message: "m",
          hint: "h",
          snippet: "",
        },
        {
          rule: "currency-unit-mismatch",
          severity: "error",
          file: "a.ts",
          line: 4,
          column: 1,
          message: "m",
          hint: "h",
          snippet: "",
        },
      ],
      directives,
    );

    expect(suppressedCount).toBe(2);
    expect(kept).toHaveLength(1);
    expect(kept[0].line).toBe(4);
  });
});

describe("git diff scoping", () => {
  it("parses unified diff hunks into 1-based line maps", () => {
    const diff = [
      "diff --git a/src/pay.ts b/src/pay.ts",
      "+++ b/src/pay.ts",
      "@@ -1,0 +10,2 @@",
      "+const x = totalCents * 100;",
      "+const y = 1;",
    ].join("\n");
    const map = parseUnifiedDiff(diff);
    expect(Array.from(map.get("src/pay.ts") ?? [])).toEqual([10, 11]);
  });

  it("only reports findings on changed/staged lines in a real git repo", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "invariants-diff-"));
    tempDirs.push(tmp);

    execFileSync("git", ["init", "-q"], { cwd: tmp });
    execFileSync("git", ["config", "user.email", "test@example.com"], { cwd: tmp });
    execFileSync("git", ["config", "user.name", "Test"], { cwd: tmp });

    const filePath = path.join(tmp, "pay.ts");
    fs.writeFileSync(
      filePath,
      [
        `export function oldBug(totalCents: number) {`,
        `  return { amountCents: totalCents * 100 };`,
        `}`,
      ].join("\n") + "\n",
      "utf8",
    );
    execFileSync("git", ["add", "."], { cwd: tmp });
    execFileSync("git", ["commit", "-q", "-m", "initial"], { cwd: tmp });

    // Add a new buggy line without touching line 2
    fs.appendFileSync(
      filePath,
      `export function newBug(delaySec: number) { setTimeout(() => {}, delaySec); }\n`,
      "utf8",
    );

    const full = scanProject({ targetPath: tmp });
    expect(full.findings.length).toBe(2);

    const diffOnly = scanProject({ targetPath: tmp, diffRef: "HEAD" });
    expect(diffOnly.findings.length).toBe(1);
    expect(diffOnly.findings[0].rule).toBe("time-unit-mismatch");

    execFileSync("git", ["add", "pay.ts"], { cwd: tmp });
    const stagedOnly = scanProject({ targetPath: tmp, staged: true });
    expect(stagedOnly.findings.length).toBe(1);
    expect(stagedOnly.findings[0].rule).toBe("time-unit-mismatch");
  });
});
