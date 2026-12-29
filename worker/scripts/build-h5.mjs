// Bundles h5/ into public/h5/, which the asset binding serves. The output is
// committed, like src/admin-page.ts. `--check` fails when it is out of date.
import { build } from "esbuild";
import { createHash } from "node:crypto";
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const out = join(root, "public", "h5");
const lf = (path) => readFileSync(path, "utf8").replace(/\r\n/g, "\n");

const bundle = async (entry) => {
  const result = await build({ entryPoints: [join(root, "h5", "src", entry)], bundle: true, minify: true, write: false, format: "esm", target: ["es2022", "safari16"], legalComments: "none", charset: "utf8" });
  return result.outputFiles[0].text;
};
const named = (body, ext) => `app.${createHash("sha256").update(body).digest("hex").slice(0, 10)}.${ext}`;

const [js, css] = await Promise.all([bundle("main.ts"), bundle("styles.css")]);
const files = {
  [named(js, "js")]: js,
  [named(css, "css")]: css,
  "icon.svg": lf(join(root, "h5", "icon.svg")),
  "index.html": lf(join(root, "h5", "index.html")).replace("%CSS%", `/h5/${named(css, "css")}`).replace("%JS%", `/h5/${named(js, "js")}`),
};

if (process.argv.includes("--check")) {
  const have = readdirSync(out).sort().join();
  const stale = have !== Object.keys(files).sort().join() || Object.entries(files).some(([name, body]) => lf(join(out, name)) !== body);
  if (stale) {
    console.error("public/h5 is out of date. Run npm run build:h5.");
    process.exit(1);
  }
  console.log("public/h5 is up to date");
} else {
  mkdirSync(out, { recursive: true });
  // The folder itself stays, so a running `wrangler dev` keeps watching it.
  for (const name of readdirSync(out)) if (!(name in files)) rmSync(join(out, name));
  for (const [name, body] of Object.entries(files)) writeFileSync(join(out, name), body);
  console.log(Object.entries(files).map(([name, body]) => `${name} ${Buffer.byteLength(body)} B`).join("\n"));
}
