import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";
import type { SourceDocument } from "./types.js";

export const CODE_EXTENSIONS = new Set([".ts", ".tsx", ".js", ".jsx", ".mjs", ".cjs"]);

export function toPosixPath(p: string): string {
  return p.split(path.sep).join("/");
}

function globToRegExp(glob: string): RegExp {
  const normalized = toPosixPath(glob).replace(/^\.\//, "");
  let regex = "^";
  let i = 0;
  while (i < normalized.length) {
    const ch = normalized[i];
    if (ch === "*") {
      if (normalized[i + 1] === "*") {
        if (normalized[i + 2] === "/") {
          regex += "(?:.*/)?";
          i += 3;
        } else {
          regex += ".*";
          i += 2;
        }
      } else {
        regex += "[^/]*";
        i += 1;
      }
    } else if (ch === "?") {
      regex += "[^/]";
      i += 1;
    } else if (/[.+^${}()|[\]\\]/.test(ch)) {
      regex += `\\${ch}`;
      i += 1;
    } else {
      regex += ch;
      i += 1;
    }
  }
  regex += "$";
  return new RegExp(regex);
}

export function shouldIgnorePath(relPosixPath: string, ignorePaths: string[]): boolean {
  const clean = relPosixPath.replace(/^\.\//, "");
  const segments = clean.split("/");

  for (const rawPattern of ignorePaths) {
    const pattern = toPosixPath(rawPattern).replace(/^\.\//, "").replace(/\/$/, "");
    if (!pattern) continue;

    // Exact directory/segment match (e.g. "node_modules", "dist")
    if (!pattern.includes("*") && !pattern.includes("/") && !pattern.includes("?")) {
      if (segments.includes(pattern)) return true;
      continue;
    }

    // Prefix directory match (e.g. "tests/fixtures")
    if (!pattern.includes("*") && !pattern.includes("?")) {
      if (clean === pattern || clean.startsWith(`${pattern}/`)) return true;
      continue;
    }

    // Glob match
    const re = globToRegExp(pattern);
    if (re.test(clean)) return true;
    const base = path.posix.basename(clean);
    if (!pattern.includes("/") && re.test(base)) return true;
  }

  return false;
}

export function walkFiles(
  rootDir: string,
  ignorePaths: string[],
  predicate: (relPosix: string) => boolean,
): string[] {
  const results: string[] = [];

  function visit(dir: string): void {
    let entries: fs.Dirent[];
    try {
      entries = fs.readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const entry of entries) {
      const fullPath = path.join(dir, entry.name);
      const relPosix = toPosixPath(path.relative(rootDir, fullPath));

      if (shouldIgnorePath(relPosix, ignorePaths)) {
        continue;
      }

      if (entry.isDirectory()) {
        visit(fullPath);
      } else if (entry.isFile() && predicate(relPosix)) {
        results.push(fullPath);
      }
    }
  }

  const stat = fs.statSync(rootDir);
  if (stat.isFile()) {
    return [rootDir];
  }

  visit(rootDir);
  results.sort();
  return results;
}

export function discoverCodeFiles(rootDir: string, ignorePaths: string[]): string[] {
  return walkFiles(rootDir, ignorePaths, (relPosix) => {
    const ext = path.posix.extname(relPosix).toLowerCase();
    return CODE_EXTENSIONS.has(ext);
  });
}

function getScriptKind(filePath: string): ts.ScriptKind {
  const ext = path.extname(filePath).toLowerCase();
  switch (ext) {
    case ".tsx":
      return ts.ScriptKind.TSX;
    case ".jsx":
      return ts.ScriptKind.JSX;
    case ".js":
    case ".mjs":
    case ".cjs":
      return ts.ScriptKind.JS;
    default:
      return ts.ScriptKind.TS;
  }
}

export function loadSourceDocument(absPath: string, rootDir: string): SourceDocument {
  const text = fs.readFileSync(absPath, "utf8");
  const lines = text.split(/\r?\n/);
  const relPath = toPosixPath(path.relative(rootDir, absPath)) || path.basename(absPath);
  const sourceFile = ts.createSourceFile(
    absPath,
    text,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(absPath),
  );
  return { absPath, relPath, text, lines, sourceFile };
}

/**
 * Parses unified diff output (`git diff -U0`) into a map of POSIX relative path -> changed 1-based line numbers.
 */
export function parseUnifiedDiff(diffOutput: string): Map<string, Set<number>> {
  const map = new Map<string, Set<number>>();
  let currentFile: string | null = null;
  let currentLine = 0;

  for (const line of diffOutput.split(/\r?\n/)) {
    if (line.startsWith("+++ b/")) {
      currentFile = toPosixPath(line.slice(6).trim());
      if (!map.has(currentFile)) {
        map.set(currentFile, new Set<number>());
      }
      continue;
    }

    if (line.startsWith("+++ /dev/null")) {
      currentFile = null;
      continue;
    }

    if (line.startsWith("@@ ")) {
      // e.g. @@ -10,0 +11,3 @@
      const match = /\+(\d+)(?:,(\d+))?/.exec(line);
      if (match) {
        currentLine = Number.parseInt(match[1], 10);
      }
      continue;
    }

    if (!currentFile) continue;

    if (line.startsWith("+") && !line.startsWith("+++")) {
      map.get(currentFile)!.add(currentLine);
      currentLine += 1;
    } else if (line.startsWith(" ")) {
      currentLine += 1;
    }
  }

  return map;
}

export function getGitDiffLines(
  rootDir: string,
  options: { diffRef?: string; staged?: boolean },
): Map<string, Set<number>> {
  const args = ["diff", "-U0", "--no-color", "--diff-filter=ACMRT"];
  if (options.staged) {
    args.push("--cached");
  } else if (options.diffRef) {
    args.push(options.diffRef);
  } else {
    throw new Error("Either diffRef or staged must be specified");
  }

  let gitRoot = rootDir;
  try {
    gitRoot = execFileSync("git", ["rev-parse", "--show-toplevel"], {
      cwd: rootDir,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  } catch {
    throw new Error(`Not a git repository: ${rootDir}`);
  }

  let stdout: string;
  try {
    stdout = execFileSync("git", args, {
      cwd: gitRoot,
      encoding: "utf8",
      maxBuffer: 20 * 1024 * 1024,
      stdio: ["ignore", "pipe", "pipe"],
    });
  } catch (err) {
    const stderr =
      typeof err === "object" && err !== null && "stderr" in err
        ? String((err as { stderr: unknown }).stderr).trim()
        : (err as Error).message;
    throw new Error(`git ${args.join(" ")} failed: ${stderr}`);
  }

  const rawMap = parseUnifiedDiff(stdout);

  // Remap git-root-relative paths to scan rootDir-relative paths if scanning a subdirectory
  if (path.resolve(gitRoot) === path.resolve(rootDir)) {
    return rawMap;
  }

  const remapped = new Map<string, Set<number>>();
  for (const [gitRel, lines] of rawMap.entries()) {
    const abs = path.join(gitRoot, gitRel);
    const rel = toPosixPath(path.relative(rootDir, abs));
    if (!rel.startsWith("..")) {
      remapped.set(rel, lines);
    }
  }
  return remapped;
}
