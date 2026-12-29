import { defineConfig, devices } from "@playwright/test";
import { BASE } from "./e2e/data.mjs";

// Phone emulation in a desktop browser engine. It is not a test on a real phone.
const common = { baseURL: BASE, locale: "en-US", timezoneId: "Asia/Manila", trace: "retain-on-failure" as const };
export default defineConfig({
  testDir: "e2e",
  forbidOnly: !!process.env.CI,
  globalSetup: "./e2e/seed.ts",
  outputDir: "../.e2e-results",
  workers: 4,
  timeout: 60_000,
  reporter: [["list"]],
  webServer: { command: "node e2e/server.mjs", url: `${BASE}/h5/login`, timeout: 90_000, reuseExistingServer: false },
  projects: [
    { name: "android-chrome", testMatch: /h5\.spec|console\.spec/, use: { ...devices["Pixel 7"], channel: "chrome", ...common } },
    { name: "ios-webkit", testMatch: /h5\.spec/, use: { ...devices["iPhone 14"], ...common } },
    ...(process.env.H5_SHOTS ? [{ name: "shots", testMatch: /[\\/]shots\.ts/, use: { ...common, channel: "chrome", viewport: { width: 390, height: 844 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true } }] : []),
    ...(process.env.CONSOLE_SHOTS ? [{ name: "console-shots", testMatch: /console-shots\.ts/, use: { ...common, channel: "chrome", viewport: { width: 1440, height: 900 }, deviceScaleFactor: 2 } }] : []),
  ],
});
