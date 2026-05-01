#!/usr/bin/env node
/**
 * 1) Run: cloudflared tunnel --url http://127.0.0.1:<port>
 * 2) On first trycloudflare URL in output → write deploy/netlify-redirect/public/_redirects from _redirects.template
 * 3) With --git-push: git add / commit / push in deploy/netlify-redirect/ if that folder is its
 *    own repo (e.g. https://github.com/azetxxx/links), else the workspace monorepo.
 *
 * Usage:
 *   node scripts/cloudflared-tunnel-redirects.mjs
 *   node scripts/cloudflared-tunnel-redirects.mjs --port 8788
 *   node scripts/cloudflared-tunnel-redirects.mjs --git-push
 *   node scripts/cloudflared-tunnel-redirects.mjs --no-git
 *   node scripts/cloudflared-tunnel-redirects.mjs --url https://xxx.trycloudflare.com
 *
 * Env: SCAN2BUY_NETLIFY_GIT_PUSH=0|false disables push; =1|true enables when not overridden by --no-git
 */
import { execFile, spawn } from "node:child_process";
import { readFile, writeFile, stat } from "node:fs/promises";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const execFileP = promisify(execFile);

const __dirname = dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = join(__dirname, "..");
const TEMPLATE = join(
  REPO_ROOT,
  "deploy/netlify-redirect/public/_redirects.template"
);
const REDIRECTS_OUT = join(
  REPO_ROOT,
  "deploy/netlify-redirect/public/_redirects"
);

const TRY_CLOUDFLARE_RE =
  /https:\/\/[a-z0-9-]+\.trycloudflare\.com/i;

function usage() {
  console.error(
    `Usage:\n  node scripts/cloudflared-tunnel-redirects.mjs [options]\n` +
      `  --port <n>  Target local bridge port (default: server/.env or 8788)\n` +
      `  --url <https://…trycloudflare.com>  Regenerate _redirects only, exit (no cloudflared)\n` +
      `  --git-push  After writing _redirects, git add/commit/push the file in repo root\n` +
      `  --no-git  Skip push even if --git-push or SCAN2BUY_NETLIFY_GIT_PUSH=1\n`
  );
  process.exit(1);
}

/**
 * @param {string[]} argv
 * @returns {{ port?: number, url?: string, gitPush: boolean, noGit: boolean }}
 */
function parseArgs(argv) {
  const out = { gitPush: false, noGit: false };
  for (let i = 2; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--port" && argv[i + 1]) {
      const n = parseInt(String(argv[++i]), 10);
      if (Number.isNaN(n)) usage();
      out.port = n;
    } else if (a === "--url" && argv[i + 1]) {
      out.url = String(argv[++i]).trim();
    } else if (a === "--git-push") {
      out.gitPush = true;
    } else if (a === "--no-git") {
      out.noGit = true;
    } else {
      usage();
    }
  }
  return out;
}

/**
 * @param {{ gitPush: boolean, noGit: boolean }} a
 */
function shouldGitPush(a) {
  if (a.noGit) return false;
  if (a.gitPush) return true;
  const e = (process.env.SCAN2BUY_NETLIFY_GIT_PUSH || "").toLowerCase();
  if (e === "0" || e === "false" || e === "no") return false;
  if (e === "1" || e === "true" || e === "yes") return true;
  return false;
}

const NETLIFY_DIR = join(REPO_ROOT, "deploy/netlify-redirect");

/**
 * @returns {Promise<{ gitRoot: string, rel: string } | null>}
 */
async function resolveNetlifyGit() {
  try {
    await stat(join(NETLIFY_DIR, ".git"));
    const rel = relative(NETLIFY_DIR, REDIRECTS_OUT);
    if (rel.startsWith("..") || rel.includes("..")) return null;
    return { gitRoot: NETLIFY_DIR, rel };
  } catch {
    // not a nested repo
  }
  try {
    const { stdout } = await execFileP("git", ["rev-parse", "--show-toplevel"], {
      cwd: REPO_ROOT,
      maxBuffer: 2 * 1024 * 1024
    });
    const gitRoot = String(stdout).trim();
    const rel = relative(gitRoot, REDIRECTS_OUT);
    if (rel.startsWith("..") || rel.includes("..")) return null;
    return { gitRoot, rel };
  } catch {
    return null;
  }
}

/**
 * @param {string} tunnelBase e.g. https://x.trycloudflare.com
 */
async function gitPushNetlifyRedirect(tunnelBase) {
  const ctx = await resolveNetlifyGit();
  if (!ctx) {
    console.error(
      "[scan2buy] git: no repo (nested deploy/netlify-redirect/ or monorepo); skipping commit/push"
    );
    return;
  }
  const { gitRoot, rel } = ctx;

  const host = tunnelBase
    .replace(/^https?:\/\//, "")
    .replace(/\/$/, "")
    .split("/")[0];
  const msg = `chore(scan2buy): netlify-redirect → ${host}`;

  try {
    await execFileP("git", ["-C", gitRoot, "add", "--", rel], {
      maxBuffer: 2 * 1024 * 1024
    });
  } catch (e) {
    console.error("[scan2buy] git add failed:", (e && e.message) || e);
    return;
  }

  const hasStaged = await new Promise((resolve) => {
    execFile("git", ["-C", gitRoot, "diff", "--staged", "--quiet"], (err) => {
      resolve(!!err);
    });
  });
  if (!hasStaged) {
    console.error("[scan2buy] git: nothing to commit (same as HEAD)");
    return;
  }

  try {
    await execFileP("git", ["-C", gitRoot, "commit", "-m", msg], {
      maxBuffer: 2 * 1024 * 1024
    });
  } catch (e) {
    console.error(
      "[scan2buy] git commit failed:",
      (e && e.stderr) || (e && e.message) || e
    );
    return;
  }

  try {
    const { stdout, stderr } = await execFileP("git", ["-C", gitRoot, "push"], {
      maxBuffer: 2 * 1024 * 1024
    });
    if (stdout) process.stdout.write(String(stdout));
    if (stderr) process.stderr.write(String(stderr));
    console.error(
      "[scan2buy] Pushed netlify-redirect; Netlify can deploy on push (if site is linked to this repo/branch)\n"
    );
  } catch (e) {
    console.error(
      "[scan2buy] git push failed:",
      (e && e.stderr) || (e && e.message) || e
    );
  }
}

async function readPortFromServerEnv() {
  const envPath = join(REPO_ROOT, "server/.env");
  try {
    const text = await readFile(envPath, "utf8");
    const m = text.match(/^\s*PORT\s*=\s*(\d+)\s*$/m);
    if (m) return parseInt(m[1], 10);
  } catch {
    // ignore
  }
  return null;
}

function normalizeOrigin(u) {
  const s = u.trim();
  if (!TRY_CLOUDFLARE_RE.test(s)) {
    throw new Error(`Not a trycloudflare origin: ${s}`);
  }
  return s.replace(/\/+$/, "");
}

/**
 * @param {string} origin
 * @returns {Promise<string>} normalized base URL
 */
async function writeRedirectsFromTemplate(origin) {
  const base = normalizeOrigin(origin);
  let template;
  try {
    template = await readFile(TEMPLATE, "utf8");
  } catch (e) {
    throw new Error(
      `Missing template ${TEMPLATE}: ${(e && e.message) || e}`
    );
  }
  const body = template.replaceAll("__TUNNEL_ORIGIN__", base);
  await writeFile(REDIRECTS_OUT, body, "utf8");
  console.error(
    `\n[scan2buy] Wrote Netlify redirects → ${REDIRECTS_OUT}\n[scan2buy] TUNNEL_ORIGIN=${base}\n`
  );
  return base;
}

async function main() {
  const args = parseArgs(process.argv);
  const { port: portArg, url: urlArg } = args;
  const doPush = shouldGitPush(args);

  if (urlArg) {
    const base = await writeRedirectsFromTemplate(urlArg);
    if (doPush) await gitPushNetlifyRedirect(base);
    return;
  }

  const fromEnv = process.env.SCAN2BUY_TUNNEL_PORT
    ? parseInt(process.env.SCAN2BUY_TUNNEL_PORT, 10)
    : null;
  const fromFile = await readPortFromServerEnv();
  const p =
    portArg ?? fromEnv ?? fromFile ?? (parseInt(process.env.PORT, 10) || 8788);

  if (!p || p < 1 || p > 65535) {
    console.error("Invalid port:", p);
    process.exit(1);
  }

  const cloudflaredArgs = ["tunnel", "--url", `http://127.0.0.1:${p}`];
  const child = spawn("cloudflared", cloudflaredArgs, {
    stdio: ["inherit", "pipe", "pipe"]
  });

  let buf = "";
  let synced = false;

  const feed = (chunk) => {
    buf += chunk.toString();
    process.stdout.write(chunk);
    if (synced) return;
    const m = buf.match(TRY_CLOUDFLARE_RE);
    if (!m) return;
    synced = true;
    (async () => {
      try {
        const base = await writeRedirectsFromTemplate(m[0]);
        if (doPush) await gitPushNetlifyRedirect(base);
      } catch (err) {
        console.error("[scan2buy] Failed to write or push _redirects:", err);
      }
    })();
  };

  child.stdout.on("data", feed);
  child.stderr.on("data", feed);

  child.on("error", (err) => {
    if (err && err.code === "ENOENT") {
      console.error(
        "[scan2buy] cloudflared not found. Install: brew install cloudflared\n"
      );
    } else {
      console.error(err);
    }
    process.exit(1);
  });

  const code = await new Promise((resolve) => {
    child.on("close", resolve);
  });
  process.exit(code === null ? 1 : code);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
