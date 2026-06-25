import { redirect } from "next/navigation";

export default function RootIndexPage() {
  // / → /admin/dashboard
  redirect("/admin/dashboard");
}
