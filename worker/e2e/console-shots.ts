// Screenshots of the research console for the thesis, with synthetic data.
// CONSOLE_SHOTS=<folder> npx playwright test --project=console-shots
// It also saves what the server sends to a doctor's healthApp, for app/test/screens_test.dart.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { ADMIN, BASE, PASSWORD, PEOPLE } from "./data.mjs";
import { addPhone, login, sendReading } from "./seed";

const dir = process.env.CONSOLE_SHOTS!;
let count = 0;
async function shot(page: Page, name: string): Promise<void> {
  await expect(page.locator(".toast")).toHaveCount(0, { timeout: 10_000 });
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  count += 1;
  await page.screenshot({ path: join(dir, `CONSOLE-${String(count).padStart(2, "0")}-${name}.png`) });
}

test("console screens", async ({ page }) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(10_000);
  const user = await login(PEOPLE.patient.username);
  const phone = await addPhone(user);
  const now = Date.now();
  await sendReading(phone.device, phone.token, "s-1", now - 400_000, "temperature", { celsius: 36.5 });
  await sendReading(phone.device, phone.token, "s-2", now - 300_000, "spo2", { spo2: 97 });
  await sendReading(phone.device, phone.token, "s-3", now - 200_000, "heart_rate", { bpm: 108 });
  await sendReading(phone.device, phone.token, "s-4", now - 150_000, "blood_pressure", { systolic: 80, diastolic: 118 });
  await sendReading(phone.device, phone.token, "s-5", now - 60_000, "blood_pressure", { systolic: 184, diastolic: 102, pulse: 88 });

  const doctor = await (await fetch(`${BASE}/api/v1/auth/login`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ username: PEOPLE.doctor.username, password: PASSWORD }) })).json();
  const auth = { Authorization: `Bearer ${doctor.token}` };
  const me = await (await fetch(`${BASE}/api/v1/auth/me`, { headers: { Authorization: `Bearer ${user}` } })).json();
  const metrics = await fetch(`${BASE}/api/v1/doctor/patients/${me.user?.id ?? me.id}/metrics?limit=12`, { headers: auth });
  expect(metrics.status).toBe(200);
  writeFileSync(join(dir, "metrics.json"), await metrics.text());

  await page.goto("/");
  await page.locator("input[type=password]").first().waitFor();
  await shot(page, "sign-in");
  await page.locator("input").first().fill(ADMIN.username);
  await page.locator("input[type=password]").first().fill(ADMIN.password);
  await page.locator("input[type=password]").first().press("Enter");
  await expect(page.getByText("Demo phone (healthApp)").first()).toBeAttached();
  await shot(page, "dashboard");
  const view = async (name: string, ready: string) => {
    await page.locator(`#nav button[data-view="${name}"]`).click();
    await page.locator(ready).first().waitFor();
  };
  await view("devices", "#view-devices .panel");
  await shot(page, "devices");
  await view("records", "#records tr");
  await shot(page, "records-with-status");
  await page.locator("#filter-account").selectOption(PEOPLE.patient.username);
  await page.locator("#record-summary .reading").first().waitFor();
  await shot(page, "latest-readings-of-one-person");
  await page.locator("#records tr", { hasText: "184" }).click();
  await page.locator("#drawer-reading .reading-bad").waitFor();
  await shot(page, "reading-detail");
  await page.locator("#drawer-close").click();
  await view("research", "#iso .stat");
  await page.locator("#rq .stat").first().waitFor();
  await shot(page, "iso-25010-and-research-questions");
  await view("doctors", "#doctors-form");
  await page.locator("#doctors-status").selectOption("approved");
  await page.locator("#doctors-form button[type=submit]").click();
  await page.locator("#doctors-table tr").first().waitFor();
  await shot(page, "doctor-verification");
  await view("users", "#view-users tr");
  await shot(page, "accounts");
  await view("settings", "#device-form");
  await page.locator("#device-form [name=device_id]").fill("demo-kiosk-1");
  await page.locator("#device-form [name=name]").fill("Demo bedside kiosk");
  await shot(page, "device-registration-and-pairing");
  await page.locator("#pair-form [name=device_id]").fill("demo-kiosk-1");
  await page.locator("#pair-panel").scrollIntoViewIfNeeded();
  await page.locator("#pair-panel button").scrollIntoViewIfNeeded();
  await shot(page, "pairing-code-form");
  await page.mouse.move(700, 400);
  await view("exports", "#exports > *");
  await shot(page, "exports");
  await view("collect", "#view-collect .panel");
  await shot(page, "browser-collection");
});
