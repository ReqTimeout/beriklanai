import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import { getTags, getClientsBasic } from "@/lib/api/admin";
import { TagsShell } from "./_components/tags-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Tags · AgencyOS" };

interface TagPageProps {
  searchParams: Promise<{
    category?: string;
    target_type?: string;
    limit?: string;
    offset?: string;
  }>;
}

export default async function TagsPage({ searchParams }: TagPageProps) {
  const sp = await searchParams;
  const limit = Math.min(parseInt(sp.limit || "100", 10) || 100, 500);
  const offset = Math.max(parseInt(sp.offset || "0", 10) || 0, 0);
  const validCategories = ["priority", "status", "segment", "custom"];
  const validTargets = ["client", "invoice", "keyword", "campaign"];
  const category = validCategories.includes(sp.category || "")
    ? (sp.category as "priority" | "status" | "segment" | "custom")
    : undefined;
  const target_type = validTargets.includes(sp.target_type || "")
    ? (sp.target_type as "client" | "invoice" | "keyword" | "campaign")
    : undefined;

  const [res, clientsList] = await Promise.all([
    getTags({ category, target_type, limit, offset }),
    getClientsBasic(),
  ]);

  const clients = (clientsList || []).map((c: { client_id: string; nama: string; domain?: string | null }) => ({
    client_id: c.client_id,
    nama: c.nama,
    domain: c.domain,
  }));

  return (
    <Suspense fallback={<PageSkeleton />}>
      <TagsShell
        tags={res?.tags?.items ?? []}
        total={res?.tags?.total ?? 0}
        filters={res?.tags?.filters ?? { categories: validCategories as ("priority" | "status" | "segment" | "custom")[], target_types: validTargets as ("client" | "invoice" | "keyword" | "campaign")[], applied: { category: null, target_type: null } }}
        initialCategory={category ?? ""}
        initialTargetType={target_type ?? ""}
        availableClients={clients}
      />
    </Suspense>
  );
}