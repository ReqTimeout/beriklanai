import { requireAdmin } from "@/lib/auth/guards";
import {
  getWinningCampaigns,
  getWinningPatterns,
  getWorkerStatus,
} from "@/lib/api/admin";
import { WinningShell } from "./_components/winning-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Winning Campaigns · AgencyOS" };

export default async function WinningCampaignsPage() {
  await requireAdmin();
  const [data, patterns, workers] = await Promise.all([
    getWinningCampaigns(),
    getWinningPatterns(undefined, 0.67, 3, 50),
    getWorkerStatus(),
  ]);
  return <WinningShell data={data} patterns={patterns} workers={workers} />;
}