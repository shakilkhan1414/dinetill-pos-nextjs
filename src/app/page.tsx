import { Suspense } from "react";
import { redirect } from "next/navigation";
import { postLoginRedirect } from "@/lib/rbac/routes";
import { currentUser } from "@/lib/rbac/page";

/** Sends signed-in users to their home (/admin or /pos), everyone else to /login. */
async function HomeRedirect(): Promise<null> {
  const user = await currentUser();
  redirect(user ? postLoginRedirect(user) : "/login");
}

export default function Home() {
  return (
    <Suspense fallback={null}>
      <HomeRedirect />
    </Suspense>
  );
}
