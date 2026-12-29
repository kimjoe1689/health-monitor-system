// Screenshots for the user guide and the thesis. H5_SHOTS=<folder> npx playwright test --project=shots
import { join } from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { PASSWORD, PEOPLE } from "./data.mjs";
import { addPhone, login, sendReading } from "./seed";

const dir = process.env.H5_SHOTS!;
let count = 0;
/** One phone screen, 390 x 844 CSS pixels at 3x. */
async function shot(page: Page, name: string, at?: string): Promise<void> {
  await expect(page.getByText("Loading…")).toHaveCount(0);
  await expect(page.locator(".toast")).toHaveCount(0, { timeout: 10_000 });
  await page.evaluate((selector) => {
    const node = selector ? document.querySelector(selector) : null;
    scrollTo(0, node ? node.getBoundingClientRect().top + scrollY - 12 : 0);
    if (document.activeElement instanceof HTMLElement) document.activeElement.blur();
  }, at ?? "");
  count += 1;
  await page.screenshot({ path: join(dir, `H5-${String(count).padStart(2, "0")}-${name}.png`) });
}

test("screens", async ({ page }) => {
  test.setTimeout(120_000);
  page.setDefaultTimeout(10_000);
  // Two times a person typed in, and one recorded dose.
  await page.goto("/h5/login");
  await page.getByLabel("Username or Gmail address").fill(PEOPLE.patient.username);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await shot(page, "login");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByText("Hello, Demo Patient A").waitFor();
  await page.goto("/h5/medications");
  const add = async (name: string, time: string) => {
    const card = page.locator("section.card", { has: page.getByRole("heading", { level: 3, name, exact: true }) }).filter({ hasText: "Prescribed by" });
    await card.locator("input[type=time]").fill(time);
    await card.getByRole("button", { name: /Add a reminder time/ }).click();
    await card.getByRole("button", { name: `Remove ${time}` }).waitFor();
  };
  await add("Demo Medicine A", "08:00");
  await add("Demo Medicine B", "09:00");
  await add("Demo Medicine B", "21:00");
  await page.goto("/h5/home");
  await shot(page, "home");
  await page.goto("/h5/devices");
  await shot(page, "devices");
  await shot(page, "add-phone", "main .stack > section:last-child");
  await page.goto("/h5/monitoring");
  await shot(page, "monitoring");
  await shot(page, "trends", "label[for=period]");
  // A reading sent by the phone that just signed in.
  const phone = await addPhone(await login(PEOPLE.patient.username));
  await sendReading(phone.device, phone.token, "shot-1", Date.now() - 60_000, "blood_pressure", { systolic: 122, diastolic: 78, pulse: 71 });
  await page.goto("/h5/history");
  await page.getByLabel("Type").selectOption("blood_pressure");
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.locator("main li h2").nth(1)).toHaveText("Blood pressure");
  await expect(page.getByText("122/78")).toBeVisible();
  await shot(page, "history");
  await shot(page, "export", "a[download]");
  await page.goto("/h5/medications");
  await page.getByRole("region", { name: "Today" }).getByRole("button", { name: "Mark as taken: Demo Medicine A, 08:00" }).click();
  await expect(page.getByRole("region", { name: "Today" }).getByText("Taken", { exact: true })).toBeVisible();
  await shot(page, "medications-today");
  await shot(page, "reminder-times", "main .heading");
  await page.goto("/h5/profile");
  await shot(page, "profile");
  await shot(page, "caregivers", "main section.card:nth-of-type(3)");
  await shot(page, "settings-sign-out", "main section.card:nth-of-type(4)");
  await page.goto("/h5/help");
  await shot(page, "help");
  await page.getByRole("link", { name: "Profile" }).click();
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.getByText("You are signed out.").waitFor();
  await page.getByLabel("Username or Gmail address").fill(PEOPLE.caregiver.username);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByText("You are viewing this person as a caregiver.").waitFor();
  await shot(page, "caregiver-view");
  await page.goto("/h5/profile");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await page.getByLabel("Username or Gmail address").fill(PEOPLE.empty.username);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await page.getByText("Hello, Demo Patient B").waitFor();
  await shot(page, "no-data");
});
