import { NextResponse } from "next/server";
import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/db/prisma";
import { canViewIssue } from "@/lib/issues/visibility";
import { buildRedactedIssueExport } from "@/lib/export/redaction";
import { renderIssueExportHtml } from "@/lib/export/html";
import { renderRtiDraftText } from "@/lib/export/rti";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const [{ id }, session] = await Promise.all([
    context.params,
    getServerSession(authOptions),
  ]);
  const { searchParams } = new URL(req.url);
  const format = (searchParams.get("format") || "html").toLowerCase();

  const issue = await prisma.issue.findUnique({
    where: { id },
    include: {
      agency: { select: { name: true } },
      segment: { select: { name: true, roadClass: true } },
      reports: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          role: true,
          photoUrl: true,
          photoSha256: true,
          signature: true,
          gpsAccuracyM: true,
          capturedAt: true,
          note: true,
          createdAt: true,
        },
      },
      actions: {
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          action: true,
          actorId: true,
          toStatus: true,
          note: true,
          createdAt: true,
        },
      },
      verifications: { orderBy: { createdAt: "desc" } },
      auditTasks: {
        include: {
          votes: {
            select: { id: true, observed: true, createdAt: true },
          },
        },
      },
      assignments: {
        orderBy: { createdAt: "desc" },
        take: 1,
        include: { personnel: { select: { name: true, role: true } } },
      },
      escalations: {
        orderBy: { triggeredAt: "asc" },
        select: {
          id: true,
          level: true,
          triggeredAt: true,
          acknowledgedAt: true,
          contact: { select: { title: true } },
        },
      },
    },
  });

  if (
    !issue ||
    !canViewIssue(
      session?.user ? { id: session.user.id, role: session.user.role } : null,
      issue
    )
  ) {
    return NextResponse.json({ error: "Not found" }, { status: 404 });
  }

  const exported = buildRedactedIssueExport(issue);

  if (format === "json") {
    return NextResponse.json(
      { export: exported, rtiDraft: renderRtiDraftText(exported) },
      { status: 200, headers: { "Cache-Control": "no-store" } }
    );
  }

  if (format === "rti") {
    return new NextResponse(renderRtiDraftText(exported), {
      status: 200,
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Content-Disposition": `attachment; filename="rti-${issue.id}.txt"`,
        "Cache-Control": "no-store",
      },
    });
  }

  const html = renderIssueExportHtml(exported, { includeRti: true });
  return new NextResponse(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
