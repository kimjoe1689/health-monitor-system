import { expect, test } from "@playwright/test";
import { ADMIN, PEOPLE } from "./data.mjs";
import { addPatient, addPhone, login, sendReading } from "./seed";

/** An own person, so the readings do not disturb the other tests. */
async function consolePhone(name: string): Promise<{ device: string; token: string }> {
  const email = `e2e.console.${name}@gmail.com`;
  await addPatient(email, `Demo Console ${name}`);
  return addPhone(await login(email));
}

// The research console and its phone layout must behave as before.
for (const [name, viewport] of [["desktop", { width: 1366, height: 850 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`console still works: ${name}`, async ({ page }) => {
    const phone = await consolePhone(name);
    await sendReading(phone.device, phone.token, "console-1", Date.now(), "blood_pressure", { systolic: name === "phone" ? 151 : 152, diastolic: 87, pulse: 70 });
    const problems: string[] = [];
    page.on("pageerror", (e) => problems.push(String(e)));
    await page.setViewportSize(viewport);
    await page.goto("/");
    await page.locator("input[type=password]").first().waitFor();
    await page.locator("input").first().fill(ADMIN.username);
    await page.locator("input[type=password]").first().fill(ADMIN.password);
    await page.locator("input[type=password]").first().press("Enter");
    await expect(page.locator("input[type=password]").first()).toBeHidden();
    await expect(page.getByText("Demo phone (healthApp)").first()).toBeAttached();
    // The status comes from the server, with words and an icon.
    await page.evaluate(() => (document.querySelector('[data-view="records"]') as HTMLElement).click());
    const row = page.locator("#records tr", { hasText: name === "phone" ? "151" : "152" });
    await expect(row.locator(".reading-warn", { hasText: "Needs attention" }).locator("svg")).toBeAttached();
    await row.click();
    await expect(page.locator("#drawer-reading")).toContainText("General adult reference range: 90–134 / 60–84 mmHg");
    await expect(page.locator("#drawer-reading")).toContainText("One reading is not a diagnosis.");
    expect(problems).toEqual([]);
  });
}

test("healthApp's routes are unchanged", async ({ request }) => {
  const res = await request.post("/api/v1/auth/login", { data: { username: PEOPLE.patient.username, password: "local-e2e-user-1" } });
  expect(res.status()).toBe(200);
  const { token, user } = await res.json();
  expect(user.role).toBe("patient");
  for (const path of ["/api/v1/auth/me", "/api/v1/patient/doctor", "/api/v1/patient/prescriptions", "/api/v1/patient/caregivers"]) {
    expect((await request.get(path, { headers: { Authorization: `Bearer ${token}` } })).status(), path).toBe(200);
  }
});
