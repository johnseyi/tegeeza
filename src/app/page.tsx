import { redirect } from "next/navigation";

import { getSessionUser } from "@/features/auth/session";

/** Entry point: signed-in staff go to their workspaces, everyone else to sign-in. */
export default async function HomePage() {
  const user = await getSessionUser();
  redirect(user ? "/workspaces" : "/sign-in");
}
