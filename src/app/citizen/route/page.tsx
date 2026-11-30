import { SafeRouteView } from "@/components/map/SafeRouteView";

export const revalidate = 0;

// Role is enforced by src/app/citizen/layout.tsx.
export default function CitizenSafeRoutePage() {
  return (
    <div className="flex h-full w-full flex-col bg-[#F3F2EB] font-body">
      <SafeRouteView audience="citizen" />
    </div>
  );
}
