import { getServerSession } from "next-auth/next";
import { redirect } from "next/navigation";
import { authOptions } from "@/lib/auth";
import { GlobalHeader } from "@/components/layout/GlobalHeader";
import { AccountPrivacyView } from "@/components/settings/AccountPrivacyView";

export const revalidate = 0;

export default async function AccountPrivacyPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) {
    redirect("/login/citizen");
  }

  return (
    <div className="min-h-screen bg-[#F3F2EB] flex flex-col font-body">
      <GlobalHeader role={session.user.role} />
      <main className="flex-1 py-6">
        <AccountPrivacyView email={session.user.email || ""} />
      </main>
    </div>
  );
}
