import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import { getInvoices } from "@/lib/api/admin";
import { InvoicingShell } from "./_components/invoicing-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Invoicing · AgencyOS" };

const emptySummary = {
  total_invoices: 0,
  by_status: {},
  by_client_count: {},
  total_issued_idr: 0,
  total_paid_idr: 0,
  total_outstanding_idr: 0,
  total_overdue_idr: 0,
  overdue_count: 0,
};

export default async function InvoicingPage({
  searchParams,
}: {
  searchParams: Promise<{
    client_id?: string;
    status?: string;
    overdue_only?: string;
    limit?: string;
    offset?: string;
  }>;
}) {
  const sp = await searchParams;
  const limit = Math.min(parseInt(sp.limit || "100", 10) || 100, 500);
  const offset = Math.max(parseInt(sp.offset || "0", 10) || 0, 0);
  const overdueOnly = sp.overdue_only === "1";

  const res = await getInvoices({
    client_id: sp.client_id,
    status: (sp.status as "draft" | "sent" | "paid" | "overdue" | "cancelled" | undefined),
    overdue_only: overdueOnly,
    limit,
    offset,
  });

  return (
    <Suspense fallback={<PageSkeleton />}>
      <InvoicingShell
        invoices={res?.invoices ?? []}
        summary={res?.summary ?? emptySummary}
        total={res?.total ?? 0}
        timestamp={res?.timestamp ?? new Date().toISOString()}
        initialClientId={sp.client_id ?? ""}
        initialStatus={sp.status ?? ""}
        initialOverdueOnly={overdueOnly}
      />
    </Suspense>
  );
}
