import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import { OnboardingWizard } from "./_components/onboarding-wizard";

export const dynamic = "force-dynamic";
export const metadata = { title: "Onboarding Client Baru · AgencyOS" };

export default function OnboardingPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <OnboardingWizard />
    </Suspense>
  );
}