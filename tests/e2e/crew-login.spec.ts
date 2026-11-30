import { test, expect } from "@playwright/test";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

const E2E_DESK_EMAIL = "g02-e2e-desk@civicpulse.local";
const E2E_DESK_PASSWORD = "DeskE2EPassword#2026";

test.describe("G02 E2E: Field crew login creation, first-login password change, and /crew", () => {
  let pool: Pool;
  let prisma: PrismaClient;

  test.beforeAll(async () => {
    const testUrl = process.env.DATABASE_URL_TEST;
    if (!testUrl || !testUrl.includes("schema=test")) {
      throw new Error("DATABASE_URL_TEST with schema=test is required");
    }
    pool = new Pool({ connectionString: testUrl, options: "-c search_path=test,public" });
    prisma = new PrismaClient({ adapter: new PrismaPg(pool, { schema: "test" }) });

    const passwordHash = await bcrypt.hash(E2E_DESK_PASSWORD, 10);
    await prisma.user.upsert({
      where: { email: E2E_DESK_EMAIL },
      update: { role: "AUTHORITY", isActive: true, mustChangePassword: false, passwordHash },
      create: {
        email: E2E_DESK_EMAIL,
        name: "G02 E2E Desk",
        role: "AUTHORITY",
        isActive: true,
        mustChangePassword: false,
        passwordHash,
      },
    });
  });

  test.afterAll(async () => {
    await prisma?.$disconnect();
    await pool?.end();
  });

  test("desk creates a crew login, crew logs in, changes password, and sees /crew", async ({ page }) => {
    test.setTimeout(180000);

    // 1. Desk signs in
    await page.goto("/login/staff");
    await page.fill('input[type="email"], input[name="email"]', E2E_DESK_EMAIL);
    await page.fill('input[type="password"], input[name="password"]', E2E_DESK_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForResponse(
      (resp) => resp.url().includes("/api/auth/callback/credentials"),
      { timeout: 30000 }
    );
    await page.waitForURL("**/desk**", { timeout: 30000 });

    // 2. Navigate to Field Personnel manager and add a new personnel row
    await page.goto("/desk/personnels", { waitUntil: "domcontentloaded", timeout: 60000 });
    await expect(page.getByRole("heading", { name: "Field Personnel" })).toBeVisible();

    const uniqueContact = `+91 98${Math.floor(10000000 + Math.random() * 89999999)}`;
    const uniqueName = `Crew E2E ${Date.now().toString().slice(-5)}`;
    await page.getByRole("button", { name: /Add Personnel/i }).click();
    await page.fill('input[placeholder="e.g. Ramesh Kumar"]', uniqueName);
    await page.fill('input[placeholder="+91 98765 00000"]', uniqueContact);
    await page.getByRole("button", { name: /Save Record/i }).click();

    await expect(page.getByText(uniqueName, { exact: true })).toBeVisible({ timeout: 15000 });

    // 3. Create crew login for the new personnel
    const row = page.locator("tr", { hasText: uniqueName });
    await row.locator('button[title="Create crew login"]').click();

    const credsBanner = page.getByTestId("crew-login-credentials");
    await expect(credsBanner).toBeVisible({ timeout: 15000 });
    const crewEmail = (await page.getByTestId("crew-login-email").textContent())?.trim() || "";
    const tempPassword = (await page.getByTestId("crew-login-password").textContent())?.trim() || "";
    expect(crewEmail).toContain("@crew.civicpulse.local");
    expect(tempPassword).toHaveLength(12);

    // 4. Sign out desk and sign in as the new FIELD crew on /login/staff
    await page.goto("/api/auth/signout");
    const confirmSignout = page.locator('button[type="submit"]');
    if (await confirmSignout.isVisible().catch(() => false)) {
      await confirmSignout.click();
    }

    await page.goto("/login/staff");
    await page.fill('input[type="email"], input[name="email"]', crewEmail);
    await page.fill('input[type="password"], input[name="password"]', tempPassword);
    await page.click('button[type="submit"]');

    // 5. First login forces password change on /account/security
    await page.waitForURL("**/account/security", { timeout: 30000 });
    await expect(page.getByText(/First-time login/i)).toBeVisible();

    const newPassword = "CrewSecurePass#2026";
    await page.fill('input[name="currentPassword"]', tempPassword);
    await page.fill('input[name="newPassword"]', newPassword);
    await page.fill('input[name="confirmation"]', newPassword);
    await page.getByRole("button", { name: /Change password/i }).click();

    // 6. PasswordChangeForm signs out; log back in with the new password -> lands on /crew
    await page.waitForURL("**/login**", { timeout: 30000 });
    await page.goto("/login/staff");
    await page.fill('input[type="email"], input[name="email"]', crewEmail);
    await page.fill('input[type="password"], input[name="password"]', newPassword);
    await page.click('button[type="submit"]');

    await page.waitForURL("**/crew", { timeout: 30000 });
    await expect(page.getByRole("heading", { name: uniqueName })).toBeVisible();
  });
});
