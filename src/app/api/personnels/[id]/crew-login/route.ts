import crypto from "node:crypto";
import bcrypt from "bcryptjs";
import { NextResponse } from "next/server";
import { z } from "zod";
import { withAuth } from "@/lib/api/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

const createCrewLoginSchema = z
  .object({
    email: z.string().trim().email().max(180).optional(),
  })
  .optional();

const PASSWORD_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789";

function generateOneTimePassword(length = 12): string {
  const bytes = crypto.randomBytes(length);
  let out = "";
  for (let i = 0; i < length; i++) {
    out += PASSWORD_ALPHABET[bytes[i] % PASSWORD_ALPHABET.length];
  }
  return out;
}

export async function POST(
  req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await withAuth("AUTHORITY");
  if (auth.error) return auth.error;

  const { id } = await params;
  const rawBody = await req.json().catch(() => undefined);
  const parsed = createCrewLoginSchema.safeParse(rawBody);
  if (!parsed.success) {
    return NextResponse.json(
      { error: parsed.error.issues[0]?.message || "Invalid email" },
      { status: 400 }
    );
  }

  const personnel = await prisma.personnel.findUnique({ where: { id } });
  if (!personnel) {
    return NextResponse.json({ error: "Personnel not found" }, { status: 404 });
  }
  if (personnel.userId) {
    return NextResponse.json({ error: "Crew login already exists for this personnel" }, { status: 409 });
  }

  const email = (
    parsed.data?.email || `crew-${personnel.id.slice(-8).toLowerCase()}@crew.civicpulse.local`
  ).toLowerCase();

  const existingEmail = await prisma.user.findFirst({
    where: { email: { equals: email, mode: "insensitive" } },
    select: { id: true },
  });
  if (existingEmail) {
    return NextResponse.json({ error: "A user with this email already exists" }, { status: 409 });
  }

  const temporaryPassword = generateOneTimePassword(12);
  const passwordHash = await bcrypt.hash(temporaryPassword, 12);

  const created = await prisma.$transaction(async (tx) => {
    const user = await tx.user.create({
      data: {
        email,
        name: personnel.name,
        role: "FIELD",
        isActive: personnel.active,
        mustChangePassword: true,
        passwordHash,
      },
    });

    await tx.personnel.update({
      where: { id: personnel.id },
      data: { userId: user.id },
    });

    await tx.adminAudit.create({
      data: {
        actor: auth.user.email || auth.user.id,
        action: "CREW_LOGIN_CREATED",
        note: `Created FIELD login for ${personnel.name} (${email})`,
        details: { personnelId: personnel.id, userId: user.id, email },
      },
    });

    return user;
  });

  return NextResponse.json(
    {
      userId: created.id,
      email: created.email,
      temporaryPassword,
    },
    { status: 201 }
  );
}

export async function DELETE(
  _req: Request,
  { params }: { params: Promise<{ id: string }> }
) {
  const auth = await withAuth("AUTHORITY");
  if (auth.error) return auth.error;

  const { id } = await params;
  const personnel = await prisma.personnel.findUnique({ where: { id } });
  if (!personnel) {
    return NextResponse.json({ error: "Personnel not found" }, { status: 404 });
  }

  await prisma.$transaction(async (tx) => {
    await tx.personnel.update({
      where: { id },
      data: { active: false },
    });
    if (personnel.userId) {
      await tx.user.update({
        where: { id: personnel.userId },
        data: { isActive: false },
      });
    }
    await tx.adminAudit.create({
      data: {
        actor: auth.user.email || auth.user.id,
        action: "CREW_LOGIN_DISABLED",
        note: `Disabled crew login for ${personnel.name}`,
        details: { personnelId: id, userId: personnel.userId },
      },
    });
  });

  return NextResponse.json({ disabled: true });
}
