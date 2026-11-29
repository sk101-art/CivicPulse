import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { z } from "zod";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export interface AppNotificationItem {
  id: string;
  title: string;
  description: string;
  timestamp: string;
  issueId?: string;
  link: string;
  type: "AUDIT_TASK" | "ISSUE_UPDATE" | "POINTS" | "SLA_BREACH" | "CRITICAL_HAZARD" | "SYSTEM";
  read?: boolean;
}

function mapKindToType(kind: string): AppNotificationItem["type"] {
  if (kind === "SLA_BREACHED") return "SLA_BREACH";
  if (kind === "CLAIMED_FIXED") return "AUDIT_TASK";
  if (kind === "CREW_BLOCKED" || kind === "DISPUTED" || kind === "REOPENED_IN_WARRANTY") {
    return "CRITICAL_HAZARD";
  }
  return "ISSUE_UPDATE";
}

export async function GET() {
  try {
    const session = await getServerSession(authOptions);
    if (!session || !session.user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const rows = await prisma.notification.findMany({
      where: { userId: session.user.id },
      orderBy: { createdAt: "desc" },
      take: 30,
    });

    const notifications: AppNotificationItem[] = rows.map((n) => ({
      id: n.id,
      title: n.title,
      description: n.body,
      timestamp: n.createdAt.toISOString(),
      ...(n.issueId ? { issueId: n.issueId } : {}),
      link: n.link,
      type: mapKindToType(n.kind),
      read: Boolean(n.readAt),
    }));

    // Keep legacy computed SLA breach alerts for AUTHORITY when no stored SLA_BREACHED row exists
    if (session.user.role === "AUTHORITY") {
      try {
        const coveredIssueIds = new Set(
          rows.filter((n) => n.kind === "SLA_BREACHED" && n.issueId).map((n) => n.issueId as string)
        );
        const breachedIssues = await prisma.issue.findMany({
          where: {
            slaBreached: true,
            status: { in: ["OPEN", "CONFIRMED", "ASSIGNED", "IN_PROGRESS", "DISPUTED"] },
          },
          select: { id: true, category: true, address: true, slaDueAt: true },
          orderBy: { slaDueAt: "asc" },
          take: 5,
        });
        for (const issue of breachedIssues) {
          if (coveredIssueIds.has(issue.id)) continue;
          const cat = (issue.category || "Civic issue").replace(/_/g, " ");
          const loc = issue.address || "assigned sector";
          notifications.push({
            id: `sla-${issue.id}`,
            title: `SLA Breached • ${issue.id}`,
            description: `${cat} at ${loc} overdue`,
            timestamp: issue.slaDueAt.toISOString(),
            issueId: issue.id,
            link: "/desk/dashboard",
            type: "SLA_BREACH",
            read: false,
          });
        }
      } catch {
        // Ignore fallback failure
      }
    }

    return NextResponse.json(
      {
        notifications,
        unreadCount: notifications.filter((n) => !n.read).length,
      },
      { headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (error) {
    console.error("Notifications API failed:", error);
    return NextResponse.json({ error: "Internal Server Error" }, { status: 500 });
  }
}

const patchSchema = z.union([
  z.object({ markAllRead: z.literal(true) }),
  z.object({ id: z.string().min(1) }),
]);

export async function PATCH(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session || !session.user?.id) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const json = await req.json().catch(() => null);
  const parsed = patchSchema.safeParse(json);
  if (!parsed.success) {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }

  const now = new Date();
  if ("markAllRead" in parsed.data) {
    const updated = await prisma.notification.updateMany({
      where: { userId: session.user.id, readAt: null },
      data: { readAt: now },
    });
    return NextResponse.json({ updated: updated.count });
  }

  const updated = await prisma.notification.updateMany({
    where: { id: parsed.data.id, userId: session.user.id, readAt: null },
    data: { readAt: now },
  });
  return NextResponse.json({ updated: updated.count });
}
