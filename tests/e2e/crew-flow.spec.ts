import { test, expect } from "@playwright/test";
import bcrypt from "bcryptjs";
import { PrismaClient } from "@prisma/client";
import { PrismaPg } from "@prisma/adapter-pg";
import { Pool } from "pg";

const CREW_EMAIL = "g03-e2e-crew@crew.civicpulse.local";
const CREW_PASSWORD = "CrewE2EPassword#2026";
const ISSUE_LAT = 12.9575;
const ISSUE_LNG = 77.7011;

test.describe("G03 E2E: Crew flow (arrive -> start -> claim with signed photo -> CLAIMED_FIXED)", () => {
  let pool: Pool;
  let prisma: PrismaClient;
  let userId = "";
  let personnelId = "";
  let issueId = "";

  test.beforeAll(async () => {
    const testUrl = process.env.DATABASE_URL_TEST;
    if (!testUrl || !testUrl.includes("schema=test")) {
      throw new Error("DATABASE_URL_TEST with schema=test is required");
    }
    pool = new Pool({ connectionString: testUrl, options: "-c search_path=test,public" });
    prisma = new PrismaClient({ adapter: new PrismaPg(pool, { schema: "test" }) });

    const passwordHash = await bcrypt.hash(CREW_PASSWORD, 10);
    const user = await prisma.user.upsert({
      where: { email: CREW_EMAIL },
      update: { role: "FIELD", isActive: true, mustChangePassword: false, passwordHash },
      create: {
        email: CREW_EMAIL,
        name: "G03 E2E Crew",
        role: "FIELD",
        isActive: true,
        mustChangePassword: false,
        passwordHash,
      },
    });
    userId = user.id;

    const personnel = await prisma.personnel.upsert({
      where: { userId },
      update: { active: true, name: "G03 E2E Crew" },
      create: {
        name: "G03 E2E Crew",
        role: "Road Works Supervisor",
        contact: `+91 98111 ${Date.now().toString().slice(-5)}`,
        active: true,
        userId,
      },
    });
    personnelId = personnel.id;

    const issue = await prisma.issue.create({
      data: {
        category: "POTHOLES",
        status: "ASSIGNED",
        lat: ISSUE_LAT,
        lng: ISSUE_LNG,
        address: "Outer Ring Road, Bellandur",
        slaDueAt: new Date(Date.now() + 86400000),
        isSeed: false,
      },
    });
    issueId = issue.id;

    await prisma.assignment.create({
      data: {
        issueId,
        personnelId,
        status: "PENDING",
      },
    });
  });

  test.afterAll(async () => {
    await prisma?.$disconnect();
    await pool?.end();
  });

  test("crew arrives with mocked geolocation, starts work, claims fixed with signed photo, and citizen sees CLAIMED_FIXED", async ({
    browser,
  }) => {
    test.setTimeout(180000);
    const context = await browser.newContext({
      permissions: ["geolocation", "camera"],
      geolocation: { latitude: ISSUE_LAT, longitude: ISSUE_LNG, accuracy: 10 },
    });
    const page = await context.newPage();

    // 1. Crew logs in on /login/staff -> lands on /crew
    await page.goto("/login/staff");
    await page.fill('input[type="email"], input[name="email"]', CREW_EMAIL);
    await page.fill('input[type="password"], input[name="password"]', CREW_PASSWORD);
    await page.click('button[type="submit"]');
    await page.waitForURL("**/crew", { timeout: 30000 });

    const jobCard = page.getByTestId(`crew-job-${issueId}`);
    await expect(jobCard).toBeVisible({ timeout: 15000 });

    // 2. Click "I'm here" (mocked geolocation at issue coords)
    await jobCard.getByRole("button", { name: /I'm here/i }).click();
    await expect(jobCard.getByText(/Checked in/i)).toBeVisible({ timeout: 15000 });

    // 3. Click "Start work"
    await jobCard.getByRole("button", { name: /Start work/i }).click();
    await expect(jobCard.getByText(/IN PROGRESS/i)).toBeVisible({ timeout: 15000 });

    // 4. Click "Claim fixed" -> capture signed photo -> submit
    await jobCard.getByRole("button", { name: /Claim fixed/i }).click();
    const captureBtn = page.getByRole("button", { name: /Capture.*Sign|Take Photo/i });
    await expect(captureBtn).toBeVisible({ timeout: 15000 });
    await captureBtn.click();

    const submitClaimBtn = page.getByRole("button", { name: /Submit Claim Fixed/i });
    await expect(submitClaimBtn).toBeVisible({ timeout: 15000 });
    await submitClaimBtn.click();

    await expect(page.getByText(/Repair claimed with signed after-photo/i)).toBeVisible({
      timeout: 20000,
    });

    // 5. Public citizen issue page shows CLAIMED_FIXED
    await page.goto(`/issue/${issueId}`, { waitUntil: "domcontentloaded", timeout: 30000 });
    await expect(page.getByText(/Claimed Fixed|Repair Claimed/i).first()).toBeVisible({
      timeout: 15000,
    });

    await context.close();
  });
});
