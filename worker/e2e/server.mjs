// Starts the Worker with a new, empty local database for each run. Nothing here reaches Cloudflare.
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { ADMIN, PASSWORD, PORT, STATE } from "./data.mjs";

rmSync(STATE, { recursive: true, force: true });
const vars = { BOOTSTRAP_ADMIN_USER: ADMIN.username, BOOTSTRAP_ADMIN_PASSWORD: ADMIN.password, SEED_DEMO_ACCOUNTS: "true", DEMO_ACCOUNT_PASSWORD: PASSWORD };
const child = spawn(
  process.execPath,
  ["node_modules/wrangler/bin/wrangler.js", "dev", "--local", "--ip", "127.0.0.1", "--port", String(PORT), "--persist-to", STATE, "--show-interactive-dev-session=false", ...Object.entries(vars).flatMap(([k, v]) => ["--var", `${k}:${v}`])],
  { stdio: "inherit", env: { ...process.env, WRANGLER_SEND_METRICS: "false", CI: "1" } },
);
const stop = () => child.kill();
process.on("SIGINT", stop);
process.on("SIGTERM", stop);
child.on("exit", (code) => {
  try {
    rmSync(STATE, { recursive: true, force: true });
  } catch {
    // Windows can still hold the file for a moment. It is in the temp folder.
  }
  process.exit(code ?? 0);
});
