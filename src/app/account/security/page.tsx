import { getServerSession } from "next-auth/next";
import { authOptions } from "@/lib/auth";
import { redirect } from "next/navigation";
import Link from "next/link";
import { PasswordChangeForm } from "@/components/settings/PasswordChangeForm";
export default async function AccountSecurityPage() {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id) redirect("/login");
  const backHref =
    session.user.role === "AUTHORITY"
      ? "/desk"
      : session.user.role === "FIELD"
        ? "/crew"
        : "/citizen/settings";
  return <main className="mx-auto w-full max-w-xl space-y-5 p-6 text-[#293732]">
    {!session.user.mustChangePassword && (
      <Link className="underline" href={backHref}>Back to your workspace</Link>
    )}
    <h1 className="text-3xl font-semibold">Account security</h1>
    {session.user.mustChangePassword && (
      <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900" role="alert">
        First-time login: please change your temporary password before accessing your workspace.
      </div>
    )}
    <PasswordChangeForm />
    <p>Forgotten passwords currently require the project administrator to verify your identity and perform recovery. Automated email recovery is not configured.</p>
  </main>;
}
