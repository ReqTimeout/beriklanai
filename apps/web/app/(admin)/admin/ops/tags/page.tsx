import { Tag } from "lucide-react";
import { EmptyState } from "@/components/layout/empty-state";
import { PageHeader } from "@/components/admin";
import { WorkflowGuide } from "@/components/admin/workflow-patterns";

export const metadata = { title: "Tags · AgencyOS" };

export default function TagsPage() {
  return (
    <div className="space-y-4">
      <PageHeader
        title="Tags"
        breadcrumbs={[
          { label: "Admin", href: "/admin/dashboard" },
          { label: "Ops", href: "/admin/ops" },
          { label: "Tags" },
        ]}
        description="Cross-client tags for filtering, segmentation, and grouping"
      />

      {/* WORKFLOW GUIDE — explains what this page will do when activated */}
      <WorkflowGuide
        title="Tags (coming soon)"
        steps={[
          {
            emoji: "1",
            title: "Status saat ini: Not active",
            description: "Sistem tag lintas-client belum aktif. Saat ini pakai status client (active/paused) untuk segmentasi.",
          },
          {
            emoji: "2",
            title: "Saat aktif, kamu bisa:",
            description: "Buat tag kategori (Priority/Status/Niche), assign ke client, filter berdasarkan tag.",
          },
          {
            emoji: "3",
            title: "Pakai Tags page (root) dulu",
            description: "Tags utama (priority, niche) sudah live di /admin/tags. Pakai itu dulu.",
          },
        ]}
        tips={[
          "Backend table `client_tags` belum dibuat. Akan di-aktifkan di Q3 2026.",
          "Sementara ini, pakai filter di Clients page (by status/channel).",
          "Untuk diskusi kapan fitur ini launch, hubungi tim Brain.",
        ]}
      />

      <EmptyState
        icon={Tag}
        title="Tags belum tersedia"
        description="Sistem tag lintas-client belum aktif. Saat ini segmentasi hanya dilakukan via status client (active/paused) dan channel tag. Tabel `client_tags` dan route akan dibuat saat fitur ini diaktifkan."
      />
    </div>
  );
}
