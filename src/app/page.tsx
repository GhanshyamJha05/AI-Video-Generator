import { Suspense } from "react";
import { ClipForgeStudio } from "@/components/ClipForgeStudio";
import { getSessionUserFromCookies } from "@/lib/auth/session";
import { getDerivedBalance } from "@/lib/credits/ledger";
import { prisma } from "@/lib/db";
import { getEnv } from "@/lib/env";
import { listUserJobs } from "@/lib/jobs/service";

async function StudioContainer() {
  const env = getEnv();
  const session = await getSessionUserFromCookies();

  if (!session) {
    return (
      <ClipForgeStudio
        initialUser={null}
        initialJobs={[]}
        enableDemoAuth={env.ENABLE_DEMO_AUTH}
      />
    );
  }

  const [balance, jobs] = await Promise.all([
    getDerivedBalance(prisma, session.userId),
    listUserJobs(session.userId),
  ]);

  return (
    <ClipForgeStudio
      initialUser={{
        id: session.userId,
        email: session.email,
        balance,
      }}
      initialJobs={jobs}
      enableDemoAuth={env.ENABLE_DEMO_AUTH}
    />
  );
}

export default function HomePage() {
  return (
    <Suspense
      fallback={
        <div className="flex flex-1 items-center justify-center text-sm text-zinc-400">
          Loading ClipForge...
        </div>
      }
    >
      <StudioContainer />
    </Suspense>
  );
}
