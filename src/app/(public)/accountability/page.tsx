import { loadAccountabilityScorecards } from "@/lib/accountability/scorecard";
import { AccountabilityView } from "@/components/public/AccountabilityView";

export const dynamic = "force-dynamic";

export default async function AccountabilityPage({
  searchParams,
}: {
  searchParams: Promise<{ period?: string; seed?: string }>;
}) {
  const params = await searchParams;
  const parsedPeriod = Number(params.period);
  const periodDays = [7, 30, 90, 365].includes(parsedPeriod) ? parsedPeriod : 90;
  const includeSeed = params.seed === "1" || params.seed === "true";

  const data = await loadAccountabilityScorecards({ periodDays, includeSeed });

  return (
    <AccountabilityView
      agencies={data.agencies}
      contractors={data.contractors}
      periodDays={data.periodDays}
      includeSeed={data.includeSeed}
    />
  );
}
