import { requireAdmin } from "@/lib/auth/guards";
import { getOutboundDashboard, getOutboundCampaigns, getOutboundProspects, getOutboundEmails, getOutboundDnc, getOutboundTemplates, getOutboundSmtpProfiles } from "@/lib/api/admin";
import { OutboundShell } from "./_components/outbound-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Outbound Pipeline" };

export default async function OutboundPage() {
  await requireAdmin();
  const [dashboard, campaigns, prospects, emails, dnc, templates, smtp] = await Promise.all([
    getOutboundDashboard(),
    getOutboundCampaigns(),
    getOutboundProspects(50),
    getOutboundEmails(30),
    getOutboundDnc(),
    getOutboundTemplates(),
    getOutboundSmtpProfiles(),
  ]);

  return (
    <OutboundShell
      dashboard={dashboard}
      campaigns={campaigns?.campaigns ?? []}
      prospects={prospects?.rows ?? []}
      emails={emails?.emails ?? []}
      templates={templates?.templates ?? []}
      smtpProfiles={smtp?.profiles ?? []}
      dncItems={dnc?.entries ?? []}
    />
  );
}
