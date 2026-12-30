# Privacy Policy

**Last updated: 30 December 2026**

## Scope

This policy describes the open-source `invariants` CLI, GitHub Action, and MCP server maintained in this repository.

## Data processing

`invariants` performs static analysis on files in the directory that the user asks it to scan. It reads source files and supported schema files locally to produce diagnostic findings.

- The CLI does not send scanned source code, file contents, findings, or project paths to the maintainers.
- The MCP server uses the Model Context Protocol **stdio transport**. Requests and results are exchanged with the local MCP client through standard input and output.
- The project does not include product analytics, advertising trackers, or maintainer-operated telemetry.
- The scanner may invoke local Git commands when a diff-based scan is requested. Those commands run locally with arguments passed separately.
- Package managers and GitHub Actions may communicate with GitHub or package registries as required by those platforms; their own privacy policies apply.

## Data retention

The project maintainers do not receive or retain scan contents through the CLI or stdio MCP server. Scan output is returned to the local caller. Users control their local files, terminal output, and CI logs.

## Security

Scan output is not a substitute for a security review. Report security issues privately through GitHub's repository security reporting feature where available, rather than posting sensitive details in a public issue.

## Changes

This policy may be updated as the project changes. The current version is maintained in this public repository.

## Contact

For questions about this policy, open a discussion or issue in the [invariants repository](https://github.com/PSNarayananmc/invariants).
