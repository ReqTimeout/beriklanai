import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import { requireAdmin } from "@/lib/auth/guards";
import {
  getClientsBasic,
  getClientDrive,
  getClientDriveLinks,
} from "@/lib/api/admin";
import { DriveShell } from "./_components/drive-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Drive · AgencyOS" };

export default async function DrivePage() {
  await requireAdmin();
  const clients = await getClientsBasic();
  const activeWithFolder = clients.filter((c: any) => c.drive_folder_id);

  const folderResults = await Promise.allSettled(
    activeWithFolder.map(async (c: any) => {
      const [links, drive] = await Promise.all([
        getClientDriveLinks(c.client_id),
        getClientDrive(c.client_id),
      ]);
      return { client: c, links, drive };
    }),
  );

  const folders = folderResults
    .filter((r) => r.status === "fulfilled")
    .map((r: any) => r.value);

  const totalMapped = folders.reduce((acc: number, f: any) => {
    const arr = Array.isArray(f.drive?.folders) ? f.drive.folders : [];
    const mapped = arr.filter((x: any) => x.folder_id).length;
    return acc + mapped;
  }, 0);

  const stats = {
    totalFiles: 0,
    totalClients: activeWithFolder.length,
    lastSync: null as string | null,
    storageBytes: 0,
    storageFormatted: "—",
    mappedFolders: totalMapped,
    totalFolders: folders.length * 6,
  };

  return (
    <Suspense fallback={<PageSkeleton />}>
      <DriveShell folders={folders} stats={stats} />
    </Suspense>
  );
}