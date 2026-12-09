import { cloudflareTest } from "@cloudflare/vitest-plugin";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [
    cloudflareTest({
      wrangler: { configPath: "./wrangler.toml" },
      miniflare: {
        bindings: {
          BOOTSTRAP_ADMIN_USER: "admin",
          BOOTSTRAP_ADMIN_PASSWORD: "admin-pass-1",
          STALE_AFTER: "1m",
        },
      },
    }),
  ],
  test: {
    include: ["test/empty-schema.test.ts", "test/legacy-role-check.test.ts"],
    exclude: ["node_modules/**"],
  },
});
