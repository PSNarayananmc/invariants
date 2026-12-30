import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
import { scanProject } from "./engine.js";

export async function startMcpServer(version = "0.1.0"): Promise<void> {
  const server = new McpServer({
    name: "invariants",
    version,
  });

  server.registerTool(
    "check_invariants",
    {
      title: "Check semantic invariants",
      description:
        "Read-only local scan of the requested file or directory (default: current working directory). Detects currency-unit mismatches, time-unit mismatches, timezone traps, and missing tenant filters in Prisma, Drizzle, and raw SQL. If diffRef is supplied, limits findings to changed lines relative to that Git ref. If rules is supplied, runs only the selected rule aliases (currency, time, timezone, tenant). Returns a JSON object containing findings and scan summary counts/timing. Reads project source/schema files and may invoke local Git for diff scans; it does not modify project files or call remote services.",
      inputSchema: {
        path: z.string().optional().describe("Directory or file path to scan (defaults to cwd)."),
        diffRef: z
          .string()
          .optional()
          .describe("Optional git ref (e.g. origin/main, HEAD~1) to only check changed lines."),
        rules: z
          .array(z.string())
          .optional()
          .describe("Optional subset of rules: currency, time, timezone, tenant."),
      },
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    async ({ path, diffRef, rules }) => {
      try {
        const result = scanProject({
          targetPath: path,
          diffRef,
          rules,
        });

        const payload = {
          findings: result.findings,
          summary: {
            filesChecked: result.summary.filesChecked,
            schemasDetected: result.summary.schemasDetected,
            tablesWithTenantScope: result.summary.tablesWithTenantScope,
            errors: result.summary.errors,
            warnings: result.summary.warnings,
            durationMs: result.summary.durationMs,
          },
        };

        return {
          content: [
            {
              type: "text",
              text: JSON.stringify(payload, null, 2),
            },
          ],
        };
      } catch (err) {
        return {
          isError: true,
          content: [
            {
              type: "text",
              text: `invariants scan failed: ${(err as Error).message}`,
            },
          ],
        };
      }
    },
  );

  const transport = new StdioServerTransport();
  await server.connect(transport);
}
