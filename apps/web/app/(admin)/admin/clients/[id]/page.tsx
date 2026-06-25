import { Suspense } from "react";
import { notFound } from "next/navigation";
import { requireAdmin } from "@/lib/auth/guards";
import {
  getClientDetail,
  getClientsRich,
  getClientDataStatus,
  getClientCompleteness,
  getClientAdsDetail,
  getClientSeoDetail,
  getClientAiInsights,
  getClientWorkers,
  getClientArticles,
  getClientCredentials,
  getClientDrive,
} from "@/lib/api/admin";
import { ClientDetailShell } from "./_components/client-detail-shell";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import { PageHeader } from "@/components/admin";

export const dynamic = "force-dynamic";
export const metadata = { title: "Client detail · AgencyOS" };

type Params = Promise<{ id: string }>;

export default async function ClientDetailPage({ params }: { params: Params }) {
  const user = await requireAdmin();
  const { id } = await params;

  const [
    detail,
    rich,
    dataStatus,
    completeness,
    adsDetail,
    seoDetail,
    aiInsights,
    workers,
    articles,
    credentials,
    drive,
  ] = await Promise.all([
    getClientDetail(id),
    getClientsRich(),
    getClientDataStatus(id),
    getClientCompleteness(id),
    getClientAdsDetail(id),
    getClientSeoDetail(id),
    getClientAiInsights(id),
    getClientWorkers(id),
    getClientArticles(id),
    getClientCredentials(id),
    getClientDrive(id),
  ]);

  if (!detail) {
    notFound();
  }

  const richRow = rich.find((r) => r.clientId === id) ?? null;

  return (
    <div className="space-y-4">
      <PageHeader
        title={detail.nama}
        breadcrumbs={[
          { label: "Admin", href: "/admin/dashboard" },
          { label: "Clients", href: "/admin/clients" },
          { label: detail.nama },
        ]}
        description={`${detail.domain || "no domain"} · ${detail.layanan || "no services"} · ${detail.status}`}
      />

      <Suspense fallback={<PageSkeleton />}>
        <ClientDetailShell
          client={detail}
          rich={richRow}
          userName={user.name}
          dataStatus={dataStatus}
          completeness={completeness}
          adsDetail={adsDetail}
          seoDetail={seoDetail}
          aiInsights={aiInsights}
          workers={workers}
          articles={articles}
          credentials={credentials}
          drive={drive}
        />
      </Suspense>
    </div>
  );
}