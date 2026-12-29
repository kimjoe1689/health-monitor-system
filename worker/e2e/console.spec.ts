import { expect, test } from "@playwright/test";
import { ADMIN, PEOPLE } from "./data.mjs";

// The research console and its phone layout must behave as before.
for (const [name, viewport] of [["desktop", { width: 1366, height: 850 }], ["phone", { width: 390, height: 844 }]] as const) {
  test(`console still works: ${name}`, async ({ page }) => {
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
