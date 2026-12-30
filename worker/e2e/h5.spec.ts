import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";
import { PASSWORD, PEOPLE } from "./data.mjs";
import { addPatient, login as appLogin, addPhone, post, sendReading } from "./seed";

const PAGES = ["home", "monitoring", "history", "medications", "devices", "profile", "help"];

async function signIn(page: Page, who: { username: string }): Promise<void> {
  await page.goto("/h5/login");
  await page.getByLabel("Username or Gmail address").fill(who.username);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("heading", { level: 1, name: "Home" })).toBeVisible();
}

/** Anyone's own account, so tests that change data do not meet each other. */
async function newPatient(name: string): Promise<{ username: string; token: string }> {
  const username = `${name.replace(/\W/g, "")}.${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}@gmail.com`;
  await addPatient(username, `Demo ${name}`);
  return { username, token: await appLogin(username) };
}

const settled = (page: Page) => expect(page.getByText("Loading…")).toHaveCount(0);

test("sign-in, wrong password, sign-out and what stays on the phone", async ({ page, context }) => {
  await page.goto("/h5/medications");
  await expect(page).toHaveURL(/\/h5\/login\?error=expired/);
  await page.getByLabel("Username or Gmail address").fill(PEOPLE.patient.username);
  await page.getByLabel("Password", { exact: true }).fill("not-the-password");
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toHaveText("The username or password is not correct.");
  await signIn(page, PEOPLE.patient);
  await expect(page.getByText("Hello, Demo Patient A")).toBeVisible();

  const session = (await context.cookies("http://127.0.0.1/api/v1/h5")).find((c) => c.name === "h5_session");
  expect(session).toMatchObject({ httpOnly: true, sameSite: "Strict", path: "/api/v1/h5" });
  for (const name of PAGES) {
    await page.goto(`/h5/${name}`);
    await settled(page);
  }
  const kept = await page.evaluate(async () => ({ cookie: document.cookie, local: Object.keys(localStorage), session: Object.keys(sessionStorage), caches: "caches" in window ? await caches.keys() : [], workers: "serviceWorker" in navigator ? (await navigator.serviceWorker.getRegistrations()).length : 0 }));
  expect(kept).toEqual({ cookie: "", local: [], session: [], caches: [], workers: 0 });

  await page.goto("/h5/profile");
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.getByText("You are signed out.")).toBeVisible();
  await page.goBack();
  await expect(page.getByRole("heading", { level: 1, name: "Sign in" })).toBeVisible();
  await expect(page.getByText("Demo Patient A")).toHaveCount(0);
});

test("a doctor account is turned away", async ({ page }) => {
  await page.goto("/h5/login");
  await page.getByLabel("Username or Gmail address").fill(PEOPLE.doctor.username);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByRole("button", { name: "Sign in", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("for patients and caregivers");
});

test("empty account shows no invented data", async ({ page }) => {
  await signIn(page, PEOPLE.empty);
  for (const name of ["home", "monitoring", "history", "medications", "devices"]) {
    await page.goto(`/h5/${name}`);
    await settled(page);
    await expect(page.getByText("No Data Available").first()).toBeVisible();
    await expect(page.locator(".value")).toHaveCount(0);
  }
});

test("a phone that signed in uploads a reading and it appears without a reload", async ({ page }) => {
  const user = await newPatient("ble");
  await signIn(page, user);
  await page.goto("/h5/devices");
  await expect(page.getByText("sign in with this same account")).toBeVisible();
  const phone = await addPhone(user.token);
  await page.goto("/h5/monitoring");
  await expect(page.getByText("The server has not received any data yet.")).toBeVisible();
  await expect(page.getByText("not a live signal from the device")).toBeVisible();
  await sendReading(phone.device, phone.token, "e2e-1", Date.now() - 20_000, "blood_pressure", { systolic: 131, diastolic: 84, pulse: 73 });
  // The page asks on its own every 30 seconds.
  await expect(page.getByText("131/84")).toBeVisible({ timeout: 40_000 });
  await sendReading(phone.device, phone.token, "e2e-2", Date.now() - 3 * 86_400_000, "heart_rate", { bpm: 66 });
  await page.getByRole("button", { name: "Refresh" }).click();
  const late = page.locator("section", { has: page.getByRole("heading", { name: "Heart rate", exact: true }) });
  await expect(late.getByText("Older than 24 hours")).toBeVisible();
  await expect(late.getByText("Uploaded later")).toBeVisible();

  await page.goto("/h5/devices");
  await expect(page.getByText(/Demo BP Monitor/)).toBeVisible();
  await page.getByRole("button", { name: "Remove: Demo phone (healthApp)" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("The phone was removed.")).toBeVisible();
  await expect(sendReading(phone.device, phone.token, "e2e-3", Date.now(), "heart_rate", { bpm: 70 })).rejects.toThrow(/401/);
  await page.goto("/h5/history");
  await expect(page.getByText("2 records shown")).toBeVisible();
});

test("a reading from a clock that runs ahead is marked and does not stay on top", async ({ page }) => {
  const user = await newPatient("ahead");
  const phone = await addPhone(user.token);
  await sendReading(phone.device, phone.token, "ah-1", Date.now() + 400 * 86_400_000, "heart_rate", { bpm: 61 });
  await signIn(page, user);
  await page.goto("/h5/monitoring");
  await settled(page);
  await expect(page.getByText("Device clock ahead")).toBeVisible();
  await expect(page.getByText("Both times are kept.")).toBeVisible();
  await expect(page.getByText("Device clock said")).toBeVisible();
  await sendReading(phone.device, phone.token, "ah-2", Date.now(), "heart_rate", { bpm: 72 });
  await page.getByRole("button", { name: "Refresh" }).click();
  await expect(page.locator(".value").first()).toHaveText("72 bpm");
  await expect(page.getByText("Device clock ahead")).toHaveCount(0);
});

test("a phone set to another time zone still shows Philippine time", async ({ browser }) => {
  const user = await newPatient("abroad");
  const phone = await addPhone(user.token);
  // 00:30 in Manila is still the day before in UTC and in New York.
  const night = new Date(Date.now() - 86_400_000);
  night.setUTCHours(16, 30, 0, 0);
  const midnight = night.getTime() > Date.now() - 3600_000 ? night.getTime() - 86_400_000 : night.getTime();
  await sendReading(phone.device, phone.token, "tz-1", midnight, "heart_rate", { bpm: 64 });
  const { defaultBrowserType: _type, ...options } = test.info().project.use as Record<string, unknown>;
  const context = await browser.newContext({ ...options, timezoneId: "America/New_York" });
  const page = await context.newPage();
  await signIn(page, user);
  await page.goto("/h5/history");
  await settled(page);
  await expect(page.getByText(/12:30\sAM/).first()).toBeVisible();
  await expect(page.getByText("All times are Philippine time (Manila).")).toBeVisible();
  const day = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(midnight);
  await page.getByLabel("From date").fill(day);
  await page.getByLabel("To date").fill(day);
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("1 records shown")).toBeVisible();
  await context.close();
});

test("a dose sent again after a lost answer is one dose", async ({ page }) => {
  const medicine = { id: 1, name: "Synthetic Tablet", dosage: "1", frequency: "x", duration_days: 9, instructions: "", status: "active", doctor_name: "d", created_at: "2026-12-29T00:00:00Z", ends_at: "2027-01-07T00:00:00Z", reminders: [] };
  const sent: string[] = [];
  await signIn(page, PEOPLE.patient);
  await page.route("**/api/v1/h5/medications*", (route) => route.fulfill({ json: { medications: [medicine], intakes: [] } }));
  await page.route("**/api/v1/h5/medications/1/intakes", async (route) => {
    const at = (route.request().postDataJSON() as { scheduled_time: string }).scheduled_time;
    sent.push(at);
    if (sent.length === 1) return route.abort();
    return route.fulfill({ json: { intake: { id: 1, prescription_id: 1, scheduled_time: at, status: "taken", confirmed_by_role: "patient" } } });
  });
  await page.clock.install({ time: new Date("2026-12-30T07:59:50+08:00") });
  await page.goto("/h5/medications");
  await settled(page);
  await page.getByText("Record a dose now").click();
  const button = page.getByRole("button", { name: "Mark as taken: Synthetic Tablet" });
  await button.click();
  await expect.poll(() => sent.length).toBe(1);
  await expect(button).toBeEnabled();
  await page.clock.runFor(30_000);
  await button.click();
  await expect.poll(() => sent.length).toBe(2);
  expect(sent[1], "the minute changed, the dose did not").toBe(sent[0]);
});

test("each status has words and an icon, and is no diagnosis", async ({ page }) => {
  const user = await newPatient("status");
  const phone = await addPhone(user.token);
  const now = Date.now();
  await sendReading(phone.device, phone.token, "st-1", now, "blood_pressure", { systolic: 186, diastolic: 104, pulse: 80 });
  await sendReading(phone.device, phone.token, "st-2", now, "heart_rate", { bpm: 108 });
  await sendReading(phone.device, phone.token, "st-3", now, "spo2", { spo2: 97 });
  await sendReading(phone.device, phone.token, "st-4", now, "temperature", { celsius: 98.6 });
  await signIn(page, user);
  await page.goto("/h5/monitoring");
  await settled(page);
  for (const [type, words, kind] of [["Blood pressure", "Needs prompt assessment", "bad"], ["Heart rate", "Needs attention", "warn"], ["Blood oxygen", "Within reference range", "ok"], ["Temperature", "Invalid data", "neutral"]]) {
    const badge = page.locator("section", { has: page.getByRole("heading", { level: 2, name: type, exact: true }) }).locator(`.tag.${kind}`, { hasText: words });
    await expect(badge, type).toBeVisible();
    await expect(badge.locator("svg"), type).toBeVisible();
  }
  await expect(page.getByText("90–134 / 60–84 mmHg")).toBeVisible();
  await expect(page.getByText("One reading is not a diagnosis.")).toBeVisible();
  expect((await new AxeBuilder({ page }).analyze()).violations).toEqual([]);
});

test("history filters, pages and exports", async ({ page }) => {
  await signIn(page, PEOPLE.patient);
  await page.getByRole("link", { name: "History" }).click();
  await expect(page.getByText("20 records shown")).toBeVisible();
  await page.getByRole("button", { name: "Load more" }).click();
  await expect(page.getByText("40 records shown")).toBeVisible();
  await page.getByLabel("Type").selectOption("heart_rate");
  const day = (back: number) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Manila" }).format(Date.now() - back * 86_400_000);
  await page.getByLabel("From date").fill(day(5));
  await page.getByLabel("To date").fill(day(2));
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("4 records shown")).toBeVisible();
  await expect(page.locator("main li h2").first()).toHaveText("Heart rate");
  const file = page.waitForEvent("download");
  await page.getByRole("link", { name: "Download CSV" }).click();
  expect((await file).suggestedFilename()).toBe("health-records.csv");
  await page.getByLabel("From date").fill(day(1));
  await page.getByRole("button", { name: "Apply" }).click();
  await expect(page.getByText("The From date is after the To date.")).toBeVisible();
});

test("trends have a chart, a readout and a table", async ({ page }) => {
  await signIn(page, PEOPLE.patient);
  await page.goto("/h5/monitoring");
  const chart = page.getByRole("img", { name: /Blood pressure, \d+ readings/ });
  await expect(chart).toBeVisible();
  await page.getByLabel("Period").selectOption("7");
  await expect(page.getByRole("img", { name: /Blood pressure, 7 readings/ })).toBeVisible();
  await page.getByText("Show as table").first().click();
  await expect(page.getByRole("columnheader", { name: "Diastolic" })).toBeVisible();
});

test("medication: times are added by a person, a dose is recorded once", async ({ page, request }) => {
  const user = await newPatient("med");
  const doctor = await appLogin(PEOPLE.doctor.username);
  const id = async (token: string): Promise<number> => (await (await request.get("/api/v1/auth/me", { headers: { Authorization: `Bearer ${token}` } })).json()).id;
  const doctorID = await id(doctor);
  await post("/api/v1/patient/select-doctor", { doctor_user_id: doctorID }, user.token);
  await post("/api/v1/doctor/prescriptions", { patient_user_id: await id(user.token), medication_name: "Demo Medicine C", dosage: "1 tablet", frequency: "Twice a day", duration_days: 7, instructions: "" }, doctor);
  await signIn(page, user);
  await page.goto("/h5/medications");
  await expect(page.getByText("Twice a day")).toBeVisible();
  await expect(page.getByText("no time is assumed")).toBeVisible();
  await page.getByLabel("Add a reminder time").first().fill("08:00");
  await page.getByRole("button", { name: /Add a reminder time/ }).click();
  const today = page.getByRole("region", { name: "Today" });
  await expect(today.getByText("Not recorded")).toBeVisible();
  await today.getByRole("button", { name: /Mark as taken/ }).click();
  await expect(today.getByText("Taken", { exact: true })).toBeVisible();
  await expect(today.getByRole("button")).toHaveCount(0);
  await expect(page.getByText(/by the patient/)).toBeVisible();
  await expect(page.getByText("Missed")).toHaveCount(0);
  await page.getByRole("button", { name: /Remove 08:00/ }).click();
  await expect(today.getByText("No reminder times are set.")).toBeVisible();
});

test("a due reminder appears on the open page", async ({ page }) => {
  await signIn(page, PEOPLE.empty);
  await page.route("**/api/v1/h5/medications*", async (route) => {
    await route.fulfill({ json: { medications: [{ id: 1, name: "Private name", dosage: "1", frequency: "x", duration_days: 1, instructions: "", status: "active", doctor_name: "d", created_at: "2026-12-29T00:00:00Z", ends_at: "2026-12-31T00:00:00Z", reminders: [{ id: 1, time: "21:15", zone: "Asia/Manila" }] }], intakes: [] } });
  });
  await page.clock.install({ time: new Date("2026-12-29T21:14:30+08:00") });
  await page.goto("/h5/help");
  await settled(page);
  await page.clock.runFor(60_000);
  await expect(page.locator("#due")).toHaveText("It is 21:15. Please check your medication list.");
  await expect(page.locator("#due")).not.toContainText("Private name");
  // The next day's dose is a new one, even in a page that stayed open.
  await page.locator("#due").evaluate((node) => node.remove());
  await page.clock.pauseAt(new Date("2026-12-30T21:14:30+08:00"));
  await page.clock.runFor(60_000);
  await expect(page.locator("#due")).toHaveText("It is 21:15. Please check your medication list.");
});

test("a dose that came due on a locked phone is announced on return, unless it is recorded", async ({ page }) => {
  await signIn(page, PEOPLE.empty);
  const medicine = { id: 1, name: "x", dosage: "1", frequency: "x", duration_days: 2, instructions: "", status: "active", doctor_name: "d", created_at: "2026-12-29T00:00:00Z", ends_at: "2026-12-31T00:00:00Z", reminders: [{ id: 1, time: "21:15", zone: "Asia/Manila" }] };
  let intakes: unknown[] = [];
  await page.route("**/api/v1/h5/medications*", (route) => route.fulfill({ json: { medications: [medicine], intakes } }));
  await page.clock.install({ time: new Date("2026-12-29T21:14:00+08:00") });
  await page.goto("/h5/help");
  await settled(page);
  // A locked phone runs no timers: the clock jumps and then the page is shown again.
  await page.clock.setSystemTime(new Date("2026-12-29T21:20:00+08:00"));
  await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(page.locator("#due")).toHaveText("It is 21:15. Please check your medication list.");
  intakes = [{ id: 1, prescription_id: 1, scheduled_time: "2026-12-29T13:15:00Z", status: "taken", confirmed_by_role: "patient" }];
  await page.reload();
  await settled(page);
  await page.clock.runFor(30_000);
  await expect(page.locator("#due")).toHaveCount(0);
});

test("nobody's readings stay on the screen while the next page loads", async ({ page }) => {
  const first = await newPatient("picka");
  const second = await newPatient("pickb");
  const carer = `carer.${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}@gmail.com`;
  await addPatient(carer, "Demo carer", "caregiver");
  for (const user of [first, second]) await post("/api/v1/patient/caregivers", { email: carer }, user.token);
  await signIn(page, { username: carer });
  await page.goto("/h5/home");
  await settled(page);
  await expect(page.getByRole("heading", { name: "Latest readings" })).toBeVisible();
  let release = () => {};
  const held = async (route: Route) => {
    await new Promise<void>((done) => { release = done; });
    await route.continue();
  };
  await page.route("**/api/v1/h5/me", held);
  const pick = page.locator("#person");
  const other = (await pick.locator("option:not(:checked)").getAttribute("value"))!;
  await pick.selectOption(other);
  await expect(page.locator("main")).toHaveText("Loading…");
  release();
  await expect(pick).toHaveValue(other);
  await page.unroute("**/api/v1/h5/me", held);

  await page.goto("/h5/profile");
  await settled(page);
  await page.route("**/api/v1/h5/config", held);
  await page.getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(page.locator("main")).toHaveText("Loading…");
  release();
  await expect(page.getByLabel("Password", { exact: true })).toBeVisible();
});

test("a caregiver sees only the patients who added them, and loses access at once", async ({ page, browser }) => {
  // Both browsers run this at the same time with the same caregiver.
  const name = `cared ${Date.now().toString(36)}${test.info().workerIndex}`;
  const patient = await newPatient(name);
  await signIn(page, patient);
  await page.goto("/h5/profile");
  await page.getByLabel("Caregiver's username or Gmail address").fill(PEOPLE.caregiver.username);
  await page.getByRole("button", { name: "Add a caregiver" }).click();
  await expect(page.getByRole("heading", { name: "Demo Caregiver A" })).toBeVisible();

  const { defaultBrowserType: _type, ...options } = test.info().project.use as Record<string, unknown>;
  const context = await browser.newContext(options);
  const other = await context.newPage();
  await signIn(other, PEOPLE.caregiver);
  await other.getByLabel("Viewing").selectOption({ label: `Demo ${name}` });
  await expect(other.getByText("You are viewing this person as a caregiver.")).toBeVisible();
  await other.goto("/h5/devices");
  await expect(other.getByText("Only the patient can add or remove a phone.")).toBeVisible();
  await expect(other.locator("#person option", { hasText: "Demo Patient B" })).toHaveCount(0);

  await page.getByRole("button", { name: "Remove: Demo Caregiver A" }).click();
  await page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
  await expect(page.getByText("No caregiver added.")).toBeVisible();
  await other.goto("/h5/monitoring");
  await settled(other);
  await expect(other.locator("#person option", { hasText: `Demo ${name}` })).toHaveCount(0);
  await context.close();
});

test("network loss is shown and the page recovers", async ({ page, context }) => {
  await signIn(page, PEOPLE.patient);
  await page.getByRole("link", { name: "Monitoring" }).click();
  await expect(page.locator(".value").first()).toBeVisible();
  await context.setOffline(true);
  await expect(page.getByText("You are offline.")).toBeVisible();
  await page.getByRole("link", { name: "History" }).click();
  await expect(page.getByText("There is no connection to the server.")).toBeVisible();
  await context.setOffline(false);
  await expect(page.getByText("20 records shown")).toBeVisible();
  await expect(page.getByText("You are offline.")).toBeHidden();
});

test("a server fault offers a retry, an ended session goes to sign-in", async ({ page }) => {
  const user = await newPatient("ended");
  await signIn(page, user);
  await page.route("**/api/v1/h5/records*", (route) => route.fulfill({ status: 503, json: { error: "schema unavailable" } }));
  await page.getByRole("link", { name: "History" }).click();
  await expect(page.getByText("The server did not answer correctly.")).toBeVisible();
  await page.unroute("**/api/v1/h5/records*");
  await page.getByRole("button", { name: "Try again" }).click();
  await expect(page.getByText("No Data Available")).toBeVisible();
  await post("/api/v1/auth/logout", { all: true }, user.token);
  await page.getByRole("link", { name: "Medications" }).click();
  await expect(page.getByText("Your session has ended.")).toBeVisible();
});

test("every page fits, is large enough to touch and passes the accessibility rules", async ({ page }) => {
  test.setTimeout(120_000);
  const problems: string[] = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(String(e)));
  const check = async (label: string) => {
    const small = await page.evaluate(() => {
      const wide = document.documentElement.scrollWidth - document.documentElement.clientWidth;
      const targets = [...document.querySelectorAll<HTMLElement>("button, select, input, summary, .button, nav a")].filter((n) => n.offsetParent !== null || getComputedStyle(n).position === "fixed").map((n) => ({ n: n.textContent?.slice(0, 20) || n.id, r: n.getBoundingClientRect() })).filter(({ r }) => r.width > 0 && (r.width < 44 || r.height < 44)).map(({ n, r }) => `${n} ${r.width}x${r.height}`);
      return { wide, targets, body: parseFloat(getComputedStyle(document.body).fontSize) };
    });
    expect(small, label).toMatchObject({ wide: 0, targets: [] });
    expect(small.body).toBeGreaterThanOrEqual(16);
  };
  await page.goto("/h5/login");
  await expect(page.getByLabel("Language")).toBeVisible();
  await check("login");
  expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0].html}`), "login").toEqual([]);
  await signIn(page, PEOPLE.patient);
  for (const name of PAGES) {
    await page.goto(`/h5/${name}`);
    await settled(page);
    await check(name);
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => `${v.id}: ${v.nodes[0].html}`), name).toEqual([]);
  }
  await page.getByRole("link", { name: "Profile" }).click();
  await page.getByRole("button", { name: "Large" }).click();
  await page.getByLabel("Language").selectOption("zh-CN");
  await expect(page.getByRole("heading", { level: 1, name: "我的" })).toBeVisible();
  await page.setViewportSize({ width: 320, height: 640 });
  for (const name of PAGES) {
    await page.goto(`/h5/${name}`);
    await expect(page.getByText("正在加载…")).toHaveCount(0);
    await check(`${name}, 320 px, large text, Chinese`);
  }
  await page.goto("/h5/profile");
  await page.getByLabel("语言").selectOption("en");
  for (const name of PAGES) {
    await page.goto(`/h5/${name}`);
    await settled(page);
    await check(`${name}, 320 px, large text, English`);
  }
  // No content security policy report, script error or failed request.
  expect(problems.filter((p) => !p.includes("401"))).toEqual([]);
});

test("server text cannot become markup", async ({ page }) => {
  const username = `markup.${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}@gmail.com`;
  await addPatient(username, "<img src=x onerror=alert(1)>");
  await signIn(page, { username });
  await expect(page.getByText("Hello, <img src=x onerror=alert(1)>")).toBeVisible();
  await expect(page.locator("main img")).toHaveCount(0);
});
