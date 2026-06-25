import { redirect } from "next/navigation";
import { getSession, type SessionUser } from "./session";

export async function requireAdmin(): Promise<SessionUser> {
  const user = await getSession();
  if (!user) {
    redirect("/login?from=/admin/dashboard");
  }
  if (user.role !== "admin" && user.role !== "viewer") {
    redirect("/login?error=forbidden");
  }
  return user;
}

export async function requireAuth(): Promise<SessionUser> {
  const user = await getSession();
  if (!user) {
    redirect("/login");
  }
  return user;
}

export async function requireClient(): Promise<SessionUser> {
  const user = await getSession();
  if (!user || user.role !== "client") {
    redirect("/login?error=client_only");
  }
  return user;
}
