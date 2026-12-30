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
        "Run deterministic semantic invariant checks (currency units, time units, timezone traps, and missing multi-tenant orgId/tenantId filters) on a repository or git diff.",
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
