import { prisma } from "@/lib/db/prisma";
import { triageEvidenceSignals } from "@/lib/ai/triageSignals";

export interface ReviewContext {
  /** Name of the citizen who filed the original report (null for desk-filed issues). */
  reporterName: string | null;
  /** AI photo-triage findings on the original report that the desk should weigh before confirming. */
  photoFlags: string[];
}

/** Adds who filed each issue and what AI photo triage found, for the desk review decision. */
export async function withReviewContext<T extends { id: string }>(issues: T[]): Promise<Array<T & ReviewContext>> {
  if (issues.length === 0) return [];
  const originals = await prisma.report.findMany({
    where: { issueId: { in: issues.map((i) => i.id) }, role: "REPORT" },
    orderBy: { createdAt: "asc" },
    select: { issueId: true, userId: true, aiTriage: true },
  });
  const originalByIssue = new Map<string, (typeof originals)[number]>();
  for (const r of originals) if (!originalByIssue.has(r.issueId)) originalByIssue.set(r.issueId, r);
  const reporters = await prisma.user.findMany({
    where: { id: { in: [...new Set(originals.map((r) => r.userId))] } },
    select: { id: true, name: true },
  });
  const names = new Map(reporters.map((u) => [u.id, u.name]));

  return issues.map((issue) => {
    const original = originalByIssue.get(issue.id);
    const signals = original ? triageEvidenceSignals(original.aiTriage) : null;
    const photoFlags: string[] = [];
    if (signals?.showsReportedIssue === false) photoFlags.push("AI: photo does not show the reported issue");
    if (signals?.recaptureSuspected) photoFlags.push("AI: possible photo of a screen");
    return {
      ...issue,
      reporterName: original ? names.get(original.userId) || "Citizen" : null,
      photoFlags,
    };
  });
}
