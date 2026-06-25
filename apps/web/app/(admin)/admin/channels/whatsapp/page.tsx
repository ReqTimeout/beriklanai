import { getChannelWhatsappSummary } from "@/lib/api/admin";
import { WhatsappShell } from "./_components/whatsapp-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "WhatsApp" };

export default async function WhatsappChannelPage() {
  const summary = await getChannelWhatsappSummary();
  return <WhatsappShell summary={summary} />;
}