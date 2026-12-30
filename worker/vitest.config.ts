import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

const webDir = path.join(import.meta.dirname, "..", "server", "internal", "web");
const readJSON = (file: string) => JSON.parse(readFileSync(file, "utf8"));
const localeFiles = Object.fromEntries(
  readdirSync(path.join(webDir, "locales"))
    .filter((name) => name.endsWith(".json"))
    .map((name) => [name.slice(0, -".json".length), readJSON(path.join(webDir, "locales", name))]),
);

export default defineConfig({
  plugins: [
    cloudflareTest(async () => ({
      wrangler: { configPath: "./wrangler.toml" },
      miniflare: {
        bindings: {
          TEST_MIGRATIONS: await readD1Migrations(path.join(import.meta.dirname, "migrations")),
          TEST_ACCEPT_LANGUAGE: readJSON(path.join(webDir, "testdata", "accept_language.json")),
          TEST_LOCALE_FILES: localeFiles,
          BOOTSTRAP_ADMIN_USER: "admin",
          BOOTSTRAP_ADMIN_PASSWORD: "admin-pass-1",
          SEED_DEMO_ACCOUNTS: "true",
          DEMO_ACCOUNT_PASSWORD: "qwe123",
          STALE_AFTER: "1m",
        },
      },
    })),
  ],
  test: {
    include: ["test/**/*.test.ts"],
    // Some tests send some 200 requests. 5 seconds is too short on a busy computer.
    testTimeout: 30_000,
    exclude: ["test/empty-schema.test.ts", "test/legacy-role-check.test.ts", "test/collector.test.ts", "node_modules/**"],
    setupFiles: ["./test/apply-migrations.ts"],
  },
});
