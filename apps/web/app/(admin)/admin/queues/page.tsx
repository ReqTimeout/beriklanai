import {
  getBrainQueue,
  getHumanQueue,
  getWorkerQueue,
  getQueuesStats,
} from "@/lib/api/admin";
import { QueuesShell } from "./_components/queues-shell";

export const dynamic = "force-dynamic";
export const metadata = { title: "Queues" };

export default async function QueuesPage() {
  const [brain, human, worker, aggregate] = await Promise.all([
    getBrainQueue(),
    getHumanQueue(),
    getWorkerQueue(),
    getQueuesStats(),
  ]);

  return (
    <QueuesShell
      brain={brain}
      human={human}
      worker={worker}
      aggregate={aggregate}
    />
  );
}
