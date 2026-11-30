import { execSync } from "child_process";

const vercelEnv = process.env.VERCEL_ENV || "local";

execSync("node scripts/verify-deploy-schema.mjs", { stdio: "inherit" });

if (vercelEnv === "production") {
  console.log("[build] VERCEL_ENV=production: running prisma migrate deploy...");
  execSync("npx prisma migrate deploy", { stdio: "inherit" });
} else {
  console.log(`[build] Skipping prisma migrate deploy (VERCEL_ENV=${vercelEnv}).`);
}

execSync("npx next build --webpack", { stdio: "inherit" });
