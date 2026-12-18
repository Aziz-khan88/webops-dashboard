import fs from "node:fs";
import path from "node:path";
import { execFile } from "node:child_process";

export interface PythonTrustpilotResult {
  ok: boolean;
  status: "ok" | "blocked" | "not_found" | "error";
  library: string;
  httpStatus?: number | null;
  retryAfter?: number | null;
  businessName?: string;
  trustScore?: string;
  totalReviews?: number | null;
  totalPages?: number;
  pagesScraped?: number;
  starsDistribution?: Record<string, number>;
  reviews?: Array<Record<string, unknown>>;
  error?: string;
}

const SCRIPT_REL_PATH = path.join("scripts", "trustpilot_py_scraper.py");

export function resolvePythonTrustpilotRuntime(): {
  available: boolean;
  pythonPath: string | null;
  scriptPath: string;
} {
  const cwd = process.cwd();
  const scriptPath = path.resolve(cwd, SCRIPT_REL_PATH);
  if (
    process.env.DISABLE_PYTHON_TRUSTPILOT === "true" ||
    !fs.existsSync(/*turbopackIgnore: true*/ scriptPath)
  ) {
    return { available: false, pythonPath: null, scriptPath };
  }

  const candidates = [
    process.env.OPSPULSE_PYTHON_PATH?.trim() || "",
    path.resolve(cwd, ".venv", "Scripts", "python.exe"),
    path.resolve(cwd, ".venv", "bin", "python"),
  ].filter(Boolean);

  for (const candidate of candidates) {
    try {
      if (fs.existsSync(/*turbopackIgnore: true*/ candidate)) {
        return { available: true, pythonPath: candidate, scriptPath };
      }
    } catch {
      // ignore fs errors
    }
  }

  return { available: false, pythonPath: null, scriptPath };
}

function runPythonScript(
  pythonPath: string,
  scriptPath: string,
  args: string[],
  options?: { stdinText?: string; timeoutMs?: number }
): Promise<PythonTrustpilotResult> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      pythonPath,
      [scriptPath, ...args],
      {
        timeout: options?.timeoutMs ?? 45_000,
        maxBuffer: 10 * 1024 * 1024,
        windowsHide: true,
        env: { ...process.env, PYTHONUTF8: "1", PYTHONIOENCODING: "utf-8" },
      },
      (err, stdout, stderr) => {
        const trimmed = (stdout || "").trim();
        if (trimmed) {
          try {
            const parsed = JSON.parse(trimmed) as PythonTrustpilotResult;
            resolve(parsed);
            return;
          } catch {
            // fall through to error handling
          }
        }
        if (err) {
          reject(new Error(stderr?.trim() || err.message || "Python trustpilot-scraper failed"));
          return;
        }
        reject(new Error(stderr?.trim() || "Empty response from Python trustpilot-scraper"));
      }
    );

    if (options?.stdinText !== undefined && child.stdin) {
      child.stdin.write(options.stdinText, "utf8");
      child.stdin.end();
    }
  });
}

export async function runPythonTrustpilotScrape(input: {
  targetUrl: string;
  maxPages?: number;
  delaySeconds?: number;
  timeoutSeconds?: number;
}): Promise<PythonTrustpilotResult | null> {
  const runtime = resolvePythonTrustpilotRuntime();
  if (!runtime.available || !runtime.pythonPath) {
    return null;
  }

  const maxPages = Math.max(1, Math.min(10, Math.round(input.maxPages ?? 3)));
  const delay = Math.max(0.5, Math.min(10, input.delaySeconds ?? 1.5));
  const timeout = Math.max(5, Math.min(60, input.timeoutSeconds ?? 20));

  return await runPythonScript(
    runtime.pythonPath,
    runtime.scriptPath,
    [
      "--mode",
      "live",
      "--target",
      input.targetUrl,
      "--max-pages",
      String(maxPages),
      "--delay",
      String(delay),
      "--timeout",
      String(timeout),
    ],
    { timeoutMs: Math.round((maxPages * (timeout + delay) + 15) * 1000) }
  );
}

export async function parseTrustpilotHtmlWithPython(
  html: string
): Promise<PythonTrustpilotResult | null> {
  const runtime = resolvePythonTrustpilotRuntime();
  if (!runtime.available || !runtime.pythonPath) {
    return null;
  }

  return await runPythonScript(runtime.pythonPath, runtime.scriptPath, ["--mode", "parse-html"], {
    stdinText: html,
    timeoutMs: 20_000,
  });
}
