import type { ScanResult } from "../types.js";

export function formatJson(result: ScanResult): string {
  return JSON.stringify(
    {
      findings: result.findings,
      summary: result.summary,
    },
    null,
    2,
  );
}
