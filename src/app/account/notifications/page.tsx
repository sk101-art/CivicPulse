import { getServerSession } from "next-auth/next";
import { redirect } from "next/navigation";
import Link from "next/link";
import { authOptions } from "@/lib/auth";
import { prisma } from "@/lib/prisma";
import { env } from "@/lib/env";
import { NotificationPreferencesForm } from "@/components/settings/NotificationPreferencesForm";

export const dynamic = "force-dynamic";

export default async function NotificationPreferencesPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) redirect("/login");

  const pref = await prisma.notificationPreference.findUnique({
    where: { userId: session.user.id },
  });

  const backHref =
    session.user.role === "AUTHORITY"
      ? "/desk"
      : session.user.role === "FIELD"
        ? "/crew"
        : "/citizen/settings";

  return (
    <main className="mx-auto w-full max-w-xl space-y-5 p-6 text-[#293732]">
      <Link className="text-xs underline" href={backHref}>
        Back to your workspace
      </Link>
      <h1 className="text-2xl font-bold">Notification Preferences</h1>
      <NotificationPreferencesForm
        vapidPublicKey={env.NEXT_PUBLIC_VAPID_PUBLIC_KEY || null}
        initial={{
          webPush: pref?.webPush ?? true,
          email: pref?.email ?? false,
          whatsapp: pref?.whatsapp ?? false,
          whatsappNumber: pref?.whatsappNumber ?? null,
          whatsappConsentAt: pref?.whatsappConsentAt ? pref.whatsappConsentAt.toISOString() : null,
          language: pref?.language ?? "en",
          quietHours: pref?.quietHours ?? true,
        }}
      />
    </main>
  );
}
