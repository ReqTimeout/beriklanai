import { getDeadLetter } from "@/lib/api/admin";
import { DeadLetterShell } from "./_components/dead-letter-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Dead Letter · AgencyOS" };

export default async function DeadLetterPage() {
  // Fetch the dead-letter queue server-side. Admin cookie auto-forwarded.
  // Backend currently exposes GET /api/admin/supervision/dead-letters (broader,
  // includes failed+rejected). Falls back gracefully to empty list if both
  // endpoints error.
  const data = await getDeadLetter();

  return <DeadLetterShell data={data} />;
}
