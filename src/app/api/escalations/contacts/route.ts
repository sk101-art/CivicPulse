import { NextResponse } from "next/server";
import { EscalationLevel, Role } from "@prisma/client";
import { withAuth } from "@/lib/api/auth";
import { apiError } from "@/lib/api/errors";
import { prisma } from "@/lib/db/prisma";

const VALID_LEVELS = new Set<string>(["L1", "L2", "L3"]);

export async function GET() {
  try {
    const auth = await withAuth(Role.AUTHORITY);
    if (auth.error) return auth.error;

    const [contacts, recentEscalations, wards] = await Promise.all([
      prisma.escalationContact.findMany({
        include: {
          ward: { select: { id: true, code: true, name: true, zoneName: true } },
        },
        orderBy: [{ level: "asc" }, { isSeed: "asc" }, { createdAt: "desc" }],
      }),
      prisma.escalation.findMany({
        take: 50,
        orderBy: { triggeredAt: "desc" },
        include: {
          contact: { select: { id: true, level: true, title: true, name: true } },
          issue: {
            select: {
              id: true,
              category: true,
              status: true,
              address: true,
              wardId: true,
            },
          },
        },
      }),
      prisma.ward.findMany({
        select: { id: true, code: true, name: true, zoneName: true },
        orderBy: [{ wardNumber: "asc" }, { name: "asc" }],
      }),
    ]);

    return NextResponse.json(
      { contacts, recentEscalations, wards },
      { status: 200, headers: { "Cache-Control": "no-store, max-age=0" } }
    );
  } catch (error: unknown) {
    console.error("Failed to fetch escalation contacts:", error);
    return apiError(500, "INTERNAL_ERROR", "Failed to load escalation contacts");
  }
}

export async function POST(req: Request) {
  try {
    const auth = await withAuth(Role.AUTHORITY);
    if (auth.error) return auth.error;

    const body = (await req.json().catch(() => ({}))) as {
      wardId?: string | null;
      zone?: string | null;
      level?: string;
      title?: string;
      name?: string;
      email?: string | null;
      whatsapp?: string | null;
    };

    if (!body.level || !VALID_LEVELS.has(body.level)) {
      return apiError(400, "INVALID_INPUT", "Level must be L1, L2, or L3.");
    }
    const title = typeof body.title === "string" ? body.title.trim() : "";
    const name = typeof body.name === "string" ? body.name.trim() : "";
    if (!title || !name) {
      return apiError(400, "INVALID_INPUT", "Title and name are required.");
    }

    const email = typeof body.email === "string" && body.email.trim() ? body.email.trim() : null;
    const whatsapp =
      typeof body.whatsapp === "string" && body.whatsapp.trim() ? body.whatsapp.trim() : null;
    if (!email && !whatsapp) {
      return apiError(400, "INVALID_INPUT", "Provide at least an email or WhatsApp number.");
    }

    const contact = await prisma.escalationContact.create({
      data: {
        wardId: body.wardId?.trim() || null,
        zone: body.zone?.trim() || null,
        level: body.level as EscalationLevel,
        title,
        name,
        email,
        whatsapp,
        active: true,
        isSeed: false,
      },
      include: {
        ward: { select: { id: true, code: true, name: true, zoneName: true } },
      },
    });

    return NextResponse.json({ contact }, { status: 201 });
  } catch (error: unknown) {
    console.error("Failed to create escalation contact:", error);
    return apiError(500, "INTERNAL_ERROR", "Failed to create escalation contact");
  }
}

export async function PATCH(req: Request) {
  try {
    const auth = await withAuth(Role.AUTHORITY);
    if (auth.error) return auth.error;

    const body = (await req.json().catch(() => ({}))) as {
      id?: string;
      active?: boolean;
      title?: string;
      name?: string;
      email?: string | null;
      whatsapp?: string | null;
    };

    if (!body.id) {
      return apiError(400, "INVALID_INPUT", "Contact id is required.");
    }

    const contact = await prisma.escalationContact.update({
      where: { id: body.id },
      data: {
        ...(typeof body.active === "boolean" ? { active: body.active } : {}),
        ...(typeof body.title === "string" && body.title.trim() ? { title: body.title.trim() } : {}),
        ...(typeof body.name === "string" && body.name.trim() ? { name: body.name.trim() } : {}),
        ...(body.email !== undefined ? { email: body.email?.trim() || null } : {}),
        ...(body.whatsapp !== undefined ? { whatsapp: body.whatsapp?.trim() || null } : {}),
      },
      include: {
        ward: { select: { id: true, code: true, name: true, zoneName: true } },
      },
    });

    return NextResponse.json({ contact }, { status: 200 });
  } catch (error: unknown) {
    console.error("Failed to update escalation contact:", error);
    return apiError(500, "INTERNAL_ERROR", "Failed to update escalation contact");
  }
}
