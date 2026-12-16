import { redirect } from "next/navigation";
import { getCurrentUser } from "@/server/security/auth";
import { getOverviewPayload } from "@/server/queries/dashboard";
import { OverviewClient } from "@/components/overview/OverviewClient";

export const dynamic = "force-dynamic";

export default async function OverviewPage() {
  const user = await getCurrentUser();
  if (!user) {
    redirect("/login");
  }

  const data = await getOverviewPayload(user);
  return <OverviewClient initialData={JSON.parse(JSON.stringify(data))} />;
}
