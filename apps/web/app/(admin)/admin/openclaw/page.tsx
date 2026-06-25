import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";
import { OpenClawShell } from "./_components/openclaw-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "OpenClaw Controller · AgencyOS" };

export default async function OpenClawPage() {
  return (
    <Suspense fallback={<PageSkeleton />}>
      <OpenClawShell />
    </Suspense>
  );
}