import { getChannelEmailSummary } from "@/lib/api/admin";
import { EmailShell } from "./_components/email-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Email" };

export default async function EmailChannelPage() {
  const summary = await getChannelEmailSummary();
  return <EmailShell summary={summary} />;
}