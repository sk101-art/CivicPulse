import { describe, expect, it } from "vitest";
import { resolveConnectionString } from "@/lib/db/prisma";
import { scrubSentryEvent } from "../../sentry.common";

describe("G01: Prisma pooling URL builder", () => {
  it("adds pgbouncer=true and connect_timeout=30 for port 6543 without injecting connection_limit", () => {
    const url = resolveConnectionString(
      "postgresql://postgres:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?schema=test"
    );
    expect(url).toContain("pgbouncer=true");
    expect(url).not.toContain("connection_limit=");
    expect(url).toContain("connect_timeout=30");
  });

  it("preserves explicit connection_limit and pgbouncer flags untouched", () => {
    const url = resolveConnectionString(
      "postgresql://postgres:pw@aws-0-ap-south-1.pooler.supabase.com:6543/postgres?pgbouncer=true&connection_limit=5&connect_timeout=15"
    );
    expect(url.match(/pgbouncer=/g)?.length).toBe(1);
    expect(url.match(/connection_limit=/g)?.length).toBe(1);
    expect(url).toContain("connection_limit=5");
    expect(url).toContain("connect_timeout=15");
  });

  it("does not add pgbouncer or connection_limit for direct port 5432", () => {
    const url = resolveConnectionString(
      "postgresql://postgres:pw@db.example.supabase.co:5432/postgres?schema=public"
    );
    expect(url).not.toContain("pgbouncer=true");
    expect(url).not.toContain("connection_limit=1");
    expect(url).toContain("connect_timeout=30");
  });

  it("throws when database URL is missing", () => {
    expect(() => resolveConnectionString(undefined)).toThrow("Database URL is missing");
  });
});

describe("G01: Sentry beforeSend scrubber", () => {
  it("strips request body, cookies, and auth/job headers", () => {
    const scrubbed = scrubSentryEvent({
      type: undefined,
      event_id: "evt-1",
      request: {
        url: "https://civic-pulse-cyan-ten.vercel.app/api/jobs/sla-check",
        method: "POST",
        data: { secret: "payload" },
        cookies: { session: "abc" },
        headers: {
          authorization: "Bearer secret",
          Authorization: "Bearer secret2",
          cookie: "next-auth.session-token=xyz",
          "x-job-secret": "top-secret",
          "content-type": "application/json",
        },
      },
    } as Parameters<typeof scrubSentryEvent>[0]);

    expect(scrubbed.request?.data).toBeUndefined();
    expect(scrubbed.request?.cookies).toBeUndefined();
    expect(scrubbed.request?.headers?.authorization).toBeUndefined();
    expect(scrubbed.request?.headers?.Authorization).toBeUndefined();
    expect(scrubbed.request?.headers?.cookie).toBeUndefined();
    expect(scrubbed.request?.headers?.["x-job-secret"]).toBeUndefined();
    expect(scrubbed.request?.headers?.["content-type"]).toBe("application/json");
  });
});
