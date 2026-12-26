#!/usr/bin/env node
import fs from "node:fs";
import path from "node:path";
import { Command } from "commander";
import pc from "picocolors";
import { DEFAULT_IGNORE_PATHS, DEFAULT_TENANT_COLUMNS } from "./config.js";
import { scanProject, shouldFail } from "./engine.js";
import { formatJson } from "./formatters/json.js";
import { formatPretty } from "./formatters/pretty.js";
import { formatSarif } from "./formatters/sarif.js";
import { startMcpServer } from "./mcp.js";
import { detectSchemas } from "./schema/index.js";
import type { FailOn, OutputFormat } from "./types.js";

const VERSION = "0.1.0";

const program = new Command();

program
  .name("invariants")
  .description(
    "Zero-config semantic linter catching bugs TypeScript misses: cents vs dollars, s vs ms, timezone traps, and missing multi-tenant org_id filters.",
  )
  .version(VERSION);

program
  .command("check")
  .description("Scan a directory or file for semantic invariant violations")
  .argument("[target]", "File or directory to scan", ".")
  .option("--diff <ref>", "Only report findings on lines changed since <ref> (e.g. origin/main)")
  .option("--staged", "Only report findings on staged git changes", false)
  .option("--format <format>", "Output format: pretty, json, or sarif", "pretty")
  .option("--fail-on <level>", "Exit code 1 trigger: error, warn, or none", "error")
  .option("--rules <list>", "Comma-separated rules (currency,time,timezone,tenant)")
  .option("--config <path>", "Path to custom .invariantsrc.json config file")
  .action((target: string, opts) => {
    try {
      const format = String(opts.format).toLowerCase() as OutputFormat;
      if (!["pretty", "json", "sarif"].includes(format)) {
        throw new Error(`Invalid --format "${opts.format}". Expected pretty, json, or sarif.`);
      }

      const failOn = String(opts.failOn).toLowerCase() as FailOn;
      if (!["error", "warn", "none"].includes(failOn)) {
        throw new Error(`Invalid --fail-on "${opts.failOn}". Expected error, warn, or none.`);
      }

      if (opts.diff && opts.staged) {
        throw new Error("Cannot combine --diff and --staged.");
      }

      const result = scanProject({
        targetPath: target,
        configPath: opts.config,
        diffRef: opts.diff,
        staged: Boolean(opts.staged),
        rules: opts.rules,
      });

      let output: string;
      if (format === "json") {
        output = formatJson(result);
      } else if (format === "sarif") {
        output = formatSarif(result, VERSION);
      } else {
        output = formatPretty(result);
      }

      process.stdout.write(`${output}\n`);
      process.exitCode = shouldFail(result, failOn) ? 1 : 0;
    } catch (err) {
      process.stderr.write(`${pc.red("invariants error:")} ${(err as Error).message}\n`);
      process.exitCode = 2;
    }
  });

program
  .command("init")
  .description("Generate a starter .invariantsrc.json pre-populated with detected tenant columns")
  .argument("[dir]", "Directory to initialize", ".")
  .option("-f, --force", "Overwrite existing .invariantsrc.json", false)
  .action((dir: string, opts) => {
    try {
      const rootDir = path.resolve(dir);
      const outPath = path.join(rootDir, ".invariantsrc.json");

      if (fs.existsSync(outPath) && !opts.force) {
        throw new Error(`${outPath} already exists. Pass --force to overwrite.`);
      }

      const schema = detectSchemas(rootDir, DEFAULT_IGNORE_PATHS, DEFAULT_TENANT_COLUMNS);
      const detectedCols =
        schema.discoveredTenantColumns.length > 0
          ? schema.discoveredTenantColumns
          : ["orgId", "tenantId", "workspaceId"];

      const starter = {
        tenantColumns: detectedCols,
        exemptTables: ["Plan", "FeatureFlag"],
        ignorePaths: ["dist", "node_modules", "**/*.test.ts", "prisma/seed.ts"],
        rules: {
          "currency-unit-mismatch": "error",
          "time-unit-mismatch": "warn",
          "timezone-trap": "warn",
          "missing-tenant-scope": "error",
        },
      };

      fs.writeFileSync(outPath, `${JSON.stringify(starter, null, 2)}\n`, "utf8");
      process.stdout.write(
        `${pc.green("✔ Created")} ${path.relative(process.cwd(), outPath) || ".invariantsrc.json"}\n`,
      );
      if (schema.schemaFiles.length > 0) {
        process.stdout.write(
          pc.dim(
            `  Detected ${schema.schemaFiles.length} schema file(s): ${schema.schemaFiles.join(", ")}\n`,
          ),
        );
      }
      process.exitCode = 0;
    } catch (err) {
      process.stderr.write(`${pc.red("invariants error:")} ${(err as Error).message}\n`);
      process.exitCode = 2;
    }
  });

program
  .command("mcp")
  .description("Start the stdio MCP server exposing the check_invariants tool")
  .action(async () => {
    try {
      await startMcpServer(VERSION);
    } catch (err) {
      process.stderr.write(`${pc.red("invariants mcp error:")} ${(err as Error).message}\n`);
      process.exitCode = 2;
    }
  });

program.parse();
