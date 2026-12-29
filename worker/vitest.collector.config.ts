import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    include: ["test/collector.test.ts", "h5/test/*.test.ts"],
  },
});
