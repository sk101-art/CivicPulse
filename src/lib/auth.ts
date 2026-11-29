import { createHash } from "node:crypto";
import { NextAuthOptions } from "next-auth";
import CredentialsProvider from "next-auth/providers/credentials";
import { prisma } from "@/lib/prisma";
import bcrypt from "bcryptjs";
import { reserveLoginAttempt, clearLoginAttempts } from "@/lib/auth/sharedRateLimit";

export const authOptions: NextAuthOptions = {
  session: {
    strategy: "jwt",
  },
  providers: [
    CredentialsProvider({
      name: "Credentials",
      credentials: {
        email: { label: "Email", type: "text" },
        password: { label: "Password", type: "password" },
        portal: { label: "Portal", type: "text" }, // "CITIZEN" | "STAFF"
      },
      async authorize(credentials) {
        if (!credentials?.email || !credentials?.password) return null;

        const email = credentials.email.trim().toLowerCase();
        const portal = (credentials.portal || "").trim().toUpperCase();

        // 1. Rate Limiting Protection against brute-force attacks
        const rateCheck = await reserveLoginAttempt(email);
        if (!rateCheck.allowed) {
          throw new Error(`RATE_LIMITED:${rateCheck.retryAfterSeconds || 60}`);
        }

        // 2. Fetch User from trusted database record
        const user = await prisma.user.findFirst({
          where: { email: { equals: email, mode: "insensitive" } },
          include: { personnel: { select: { active: true } } },
        });

        // Use generic failure if user not found or has no password hash
        if (!user || !user.passwordHash) {
          return null;
        }

        // Check if account has been suspended or deactivated (or linked crew personnel disabled)
        if (user.isActive === false || (user.role === "FIELD" && user.personnel && !user.personnel.active)) {
          throw new Error("ACCOUNT_INACTIVE");
        }

        // 3. Verify Password Hash
        const isValid = await bcrypt.compare(credentials.password, user.passwordHash);
        if (!isValid) {
          return null;
        }

        // Successful authentication clears rate-limiting
        await clearLoginAttempts(email);

        // 4. Strict Role & Portal Verification (Server-Side Enforced)
        // Never allow a staff/crew account through citizen portal or citizen account through staff portal
        if (portal === "CITIZEN" && user.role !== "CITIZEN") {
          throw new Error("STAFF_ACCOUNT_ON_CITIZEN_PORTAL");
        }

        if (portal === "STAFF" && user.role !== "AUTHORITY" && user.role !== "FIELD") {
          throw new Error("CITIZEN_ACCOUNT_ON_STAFF_PORTAL");
        }

        return {
          id: user.id,
          email: user.email,
          role: user.role,
          mustChangePassword: user.mustChangePassword,
        };
      },
    }),
  ],
  callbacks: {
    async jwt({ token, user }) {
      if (user) {
        token.role = user.role;
        token.id = user.id;
        token.mustChangePassword = Boolean(user.mustChangePassword);
      }
      if (token.id) {
        const account = await prisma.user.findUnique({
          where: { id: String(token.id) },
          select: {
            isActive: true,
            role: true,
            passwordHash: true,
            mustChangePassword: true,
            personnel: { select: { active: true } },
          },
        });
        const version = account ? createHash("sha256").update(account.passwordHash).digest("hex") : null;
        if (user && version) token.passwordVersion = version;
        if (
          !account?.isActive ||
          (account.role === "FIELD" && account.personnel && !account.personnel.active) ||
          account.role !== token.role ||
          token.passwordVersion !== version
        ) {
          throw new Error("SESSION_REVOKED");
        }
        token.mustChangePassword = account.mustChangePassword;
      }
      return token;
    },
    async session({ session, token }) {
      if (session.user) {
        session.user.role = token.role;
        session.user.id = token.id;
        session.user.mustChangePassword = Boolean(token.mustChangePassword);
      }
      return session;
    },
    async redirect({ url, baseUrl }) {
      // Allows relative callback URLs to stay on current host/port
      if (url.startsWith("/")) return url;
      try {
        const parsed = new URL(url);
        // Allows callback URLs on the same origin or localhost
        if (parsed.origin === baseUrl || parsed.hostname === "localhost" || parsed.hostname === "127.0.0.1") {
          return url;
        }
      } catch {
        // Fallback to baseUrl
      }
      return baseUrl;
    },
  },

  pages: {
    signIn: "/login",
  },
};
