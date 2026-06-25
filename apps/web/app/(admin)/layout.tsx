import { AdminShell } from "@/components/layout/admin-shell";
import { requireAdmin } from "@/lib/auth/guards";

export default async function AdminLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // Gate the entire /admin tree behind admin auth.
  await requireAdmin();
  return (
    <AdminShell>
      <div className="min-h-screen bg-background">{children}</div>
    </AdminShell>
  );
}
