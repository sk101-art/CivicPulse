import { getServerSession } from "next-auth/next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";

export const dynamic = "force-dynamic";

export default async function CrewPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    redirect("/login/staff");
  }
  if (session.user.mustChangePassword) {
    redirect("/account/security");
  }
  if (session.user.role === "CITIZEN") {
    redirect("/citizen/dashboard");
  }
  if (session.user.role !== "FIELD" && session.user.role !== "AUTHORITY") {
    redirect("/login/staff");
  }

  const personnel =
    session.user.role === "FIELD"
      ? await prisma.personnel.findUnique({
          where: { userId: session.user.id },
          select: { id: true, name: true, role: true, active: true },
        })
      : null;

  return (
    <main className="mx-auto min-h-screen w-full max-w-xl space-y-4 bg-[#F3F2EB] p-6 text-[#293732]">
      <header className="flex items-center justify-between border-b border-[#DDDCD3] pb-4">
        <div>
          <p className="text-xs font-mono uppercase tracking-wider text-[#527B7A]">
            CivicPulse Field Crew
          </p>
          <h1 className="text-2xl font-bold">
            {personnel ? personnel.name : "Field Crew Portal"}
          </h1>
          {personnel && (
            <p className="text-xs text-[#65736B]">{personnel.role}</p>
          )}
        </div>
        <Link
          href="/account/security"
          className="rounded-lg border border-[#DDDCD3] bg-white px-3 py-1.5 text-xs font-medium hover:bg-[#FAF9F5]"
        >
          Account Security
        </Link>
      </header>

      {session.user.role === "AUTHORITY" && (
        <div className="rounded-xl border border-[#DDDCD3] bg-white p-4 text-sm text-[#65736B]">
          Viewing in desk support mode (read-only).
        </div>
      )}

      <section className="rounded-2xl border border-[#DDDCD3] bg-white p-5">
        <h2 className="text-base font-semibold">Today&apos;s Assigned Jobs</h2>
        <p className="mt-1 text-sm text-[#65736B]">
          Your dispatched road repair jobs and arrival check-ins will appear here.
        </p>
      </section>
    </main>
  );
}
