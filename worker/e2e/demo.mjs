// Starts a local copy with synthetic data for the defense demo: npm run demo. Ctrl+C stops it.
// The database is new at each start and is deleted at the end. Nothing here reaches Cloudflare.
import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { build } from "esbuild";
import { BASE } from "./data.mjs";

const server = spawn(process.execPath, ["e2e/server.mjs"], { stdio: "inherit" });
let ended = false;
server.on("exit", (code) => {
  ended = true;
  process.exitCode ||= code ?? 0;
});
process.on("SIGINT", () => {});
process.on("SIGTERM", () => server.kill());

for (let i = 0; i < 90 && !ended; i += 1) {
  if (await fetch(`${BASE}/h5/login`).then((r) => r.ok, () => false)) break;
  await new Promise((done) => setTimeout(done, 1000));
}
if (!ended) {
  const file = join(tmpdir(), `h5-demo-${process.pid}.mjs`);
  try {
    await build({ entryPoints: ["e2e/demo-data.ts"], bundle: true, platform: "node", format: "esm", outfile: file, logLevel: "error" });
    await import(pathToFileURL(file).href);
    console.log(`\nReady, synthetic data only.\n  H5 client:  ${BASE}/h5/\n  Dashboard:  ${BASE}/\n  Accounts:   see worker/e2e/data.mjs\n`);
  } catch (error) {
    console.error("The demo data could not be loaded:", error.message);
    process.exitCode = 1;
    server.kill();
  } finally {
    rmSync(file, { force: true });
  }
}
