import { Suspense } from "react";
import { PageSkeleton } from "@/components/admin/page-skeleton";
import { getCredentials } from "@/lib/api/admin";
import { CredentialsShell } from "./_components/credentials-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Credentials · AgencyOS" };

export default async function CredentialsPage({
  searchParams,
}: {
  searchParams: Promise<{
    client_id?: string;
    platform?: string;
    status?: string;
    limit?: string;
  }>;
}) {
  const sp = await searchParams;
  const limit = sp.limit ? Math.min(parseInt(sp.limit, 10) || 100, 500) : 100;
  const status =
    sp.status === "valid" || sp.status === "invalid" ? sp.status : undefined;

  const data = await getCredentials({
    client_id: sp.client_id || undefined,
    platform: sp.platform || undefined,
    status,
    limit,
  });

  return (
    <Suspense fallback={<PageSkeleton />}>
      <CredentialsShell
        credentials={data?.credentials ?? []}
        healthChecks={data?.health_checks ?? []}
        credentialStatus={data?.credential_status ?? []}
        summary={
          data?.summary ?? {
            credential_total: 0,
            credential_valid: 0,
            credential_invalid: 0,
            credential_active: 0,
            credential_with_own_token: 0,
            credential_valid_pct: 0,
            by_platform: {},
            by_client: [],
            health_check_total: 0,
            health_check_valid: 0,
            health_check_valid_pct: 0,
            health_check_last_24h: 0,
            status_total: 0,
            status_all_valid: true,
            status_invalid: [],
            unique_clients: 0,
          }
        }
        timestamp={data?.timestamp ?? new Date().toISOString()}
        initialClientId={sp.client_id ?? ""}
        initialPlatform={sp.platform ?? ""}
        initialStatus={sp.status ?? ""}
        initialLimit={limit}
      />
    </Suspense>
  );
}
