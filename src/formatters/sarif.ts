import { ALL_RULES } from "../rules/index.js";
import type { ScanResult, Severity } from "../types.js";

function toSarifLevel(severity: Severity): "error" | "warning" | "note" {
  switch (severity) {
    case "error":
      return "error";
    case "warn":
      return "warning";
    default:
      return "note";
  }
}

export function formatSarif(result: ScanResult, version = "0.1.0"): string {
  const sarif = {
    $schema: "https://json.schemastore.org/sarif-2.1.0.json",
    version: "2.1.0",
    runs: [
      {
        tool: {
          driver: {
            name: "invariants",
            version,
            informationUri: "https://github.com/invariants/invariants",
            rules: ALL_RULES.map((rule) => ({
              id: rule.id,
              shortDescription: { text: rule.description },
              defaultConfiguration: { level: toSarifLevel(rule.defaultSeverity) },
            })),
          },
        },
        results: result.findings.map((f) => ({
          ruleId: f.rule,
          level: toSarifLevel(f.severity),
          message: {
            text: `${f.message}\nHint: ${f.hint}`,
          },
          locations: [
            {
              physicalLocation: {
                artifactLocation: {
                  uri: f.file,
                },
                region: {
                  startLine: f.line,
                  startColumn: f.column,
                },
              },
            },
          ],
        })),
      },
    ],
  };

  return JSON.stringify(sarif, null, 2);
}
