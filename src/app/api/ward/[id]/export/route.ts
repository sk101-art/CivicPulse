import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { visibleIssueWhere } from "@/lib/issues/visibility";
import { buildRedactedWardExport } from "@/lib/export/redaction";
import { renderWardExportHtml } from "@/lib/export/html";

export async function GET(
  req: Request,
  context: { params: Promise<{ id: string }> }
) {
  const { id } = await context.params;
  const { searchParams } = new URL(req.url);
  const format = (searchParams.get("format") || "html").toLowerCase();

  const ward = await prisma.ward.findFirst({
    where: { OR: [{ id }, { code: id }] },
    select: { id: true, code: true, name: true },
  });

  if (!ward) {
    return NextResponse.json({ error: "Ward not found" }, { status: 404 });
  }

  const issues = await prisma.issue.findMany({
    where: { wardId: ward.id, ...visibleIssueWhere(null) },
    select: {
      id: true,
      category: true,
      status: true,
      address: true,
      lat: true,
      lng: true,
      slaDueAt: true,
      slaBreached: true,
      contractorName: true,
      tenderId: true,
    },
    orderBy: { createdAt: "desc" },
    take: 500,
  });

  const exported = buildRedactedWardExport(ward, issues);

  if (format === "json") {
    return NextResponse.json(exported, {
      status: 200,
      headers: { "Cache-Control": "no-store" },
    });
  }

  return new NextResponse(renderWardExportHtml(exported), {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
