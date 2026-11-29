export type NotificationEventKind =
  | "CONFIRMED"
  | "ASSIGNED"
  | "CREW_ARRIVED"
  | "IN_PROGRESS"
  | "REJECTED"
  | "CLAIMED_FIXED"
  | "VERIFIED_FIXED"
  | "DISPUTED"
  | "REOPENED_IN_WARRANTY"
  | "SLA_BREACHED"
  | "CREW_BLOCKED"
  | "CREW_ASSIGNED"
  | "ESCALATION_L1"
  | "ESCALATION_L2"
  | "ESCALATION_L3";

export interface NotificationTemplateParams {
  issueId: string;
  category?: string | null;
  plannedVisit?: string | null;
  reason?: string | null;
  escalationTitle?: string | null;
  language?: string;
}

export interface RenderedNotification {
  title: string;
  body: string;
  link: string;
}

function formatCategory(category?: string | null): string {
  return (category || "Road issue").replace(/_/g, " ").toLowerCase();
}

export function renderNotificationTemplate(
  kind: NotificationEventKind,
  params: NotificationTemplateParams
): RenderedNotification {
  const cat = formatCategory(params.category);
  const issueLink = `/issue/${params.issueId}`;

  switch (kind) {
    case "CONFIRMED":
      return {
        title: "Report confirmed by operations desk",
        body: `Your ${cat} report has been verified as an active work item.`,
        link: issueLink,
      };
    case "ASSIGNED":
      return {
        title: "Field crew assigned",
        body: params.plannedVisit
          ? `A crew has been assigned to the ${cat}. ${params.plannedVisit}`
          : `A field crew has been assigned to the ${cat}.`,
        link: issueLink,
      };
    case "CREW_ARRIVED":
      return {
        title: "Crew arrived on site",
        body: `A field crew has checked in at the ${cat} location.`,
        link: issueLink,
      };
    case "IN_PROGRESS":
      return {
        title: "Repair work started",
        body: `Repair work is now underway on the ${cat}.`,
        link: issueLink,
      };
    case "REJECTED":
      return {
        title: "Report closed by desk",
        body: params.reason
          ? `Your ${cat} report was closed: ${params.reason}`
          : `Your ${cat} report was closed by the operations desk.`,
        link: issueLink,
      };
    case "CLAIMED_FIXED":
      return {
        title: "Crew says it's fixed — check and verify",
        body: `A repair photo was submitted for the ${cat}. Check the site and submit your verification.`,
        link: `/citizen/audit`,
      };
    case "VERIFIED_FIXED":
      return {
        title: "Repair verified by citizens",
        body: `The ${cat} repair has been independently verified as fixed.`,
        link: issueLink,
      };
    case "DISPUTED":
      return {
        title: "Claimed repair disputed",
        body: `Citizens disputed the claimed repair for the ${cat}; it has been returned for action.`,
        link: issueLink,
      };
    case "REOPENED_IN_WARRANTY":
      return {
        title: "Issue reopened under warranty",
        body: `The ${cat} failed a warranty durability check and was reopened.`,
        link: issueLink,
      };
    case "SLA_BREACHED":
      return {
        title: "SLA deadline breached",
        body: `Action required: SLA deadline missed for ${cat} (${params.issueId}).`,
        link: `/desk/dashboard`,
      };
    case "CREW_BLOCKED":
      return {
        title: "Crew reported a blocker",
        body: params.reason
          ? `Field crew cannot complete ${cat}: ${params.reason}`
          : `Field crew reported a blocker on ${cat}.`,
        link: `/desk/dashboard`,
      };
    case "CREW_ASSIGNED":
      return {
        title: "New field job assigned",
        body: params.plannedVisit
          ? `You have been assigned a ${cat} job. ${params.plannedVisit}`
          : `You have been assigned a ${cat} job.`,
        link: `/crew`,
      };
    case "ESCALATION_L1":
    case "ESCALATION_L2":
    case "ESCALATION_L3": {
      const level = kind.replace("ESCALATION_", "");
      const roleTitle =
        params.escalationTitle?.trim() ||
        (level === "L1"
          ? "Ward engineer"
          : level === "L2"
            ? "Zonal officer"
            : "Corporator");
      return {
        title: `Escalated to ${roleTitle} (${level})`,
        body: `Action required: ${cat} issue (${params.issueId}) has been escalated to ${roleTitle} (${level}).`,
        link: `/desk/dashboard`,
      };
    }
  }
}
