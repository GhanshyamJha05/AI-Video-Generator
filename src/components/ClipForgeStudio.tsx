"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ASPECT_RATIOS,
  type AspectRatioValue,
  calculateJobCostCredits,
  DURATIONS,
  type DurationValue,
  type JobDto,
  RESOLUTIONS,
  type ResolutionValue,
} from "@/lib/domain/types";

interface UserDto {
  id: string;
  email: string;
  balance: number;
}

interface ClipForgeStudioProps {
  initialUser: UserDto | null;
  initialJobs: JobDto[];
  enableDemoAuth: boolean;
}

function StatusBadge({ status }: { status: JobDto["status"] }) {
  const styles: Record<JobDto["status"], string> = {
    queued: "bg-amber-500/15 text-amber-300 border-amber-500/30",
    running: "bg-sky-500/15 text-sky-300 border-sky-500/30 animate-pulse",
    succeeded: "bg-emerald-500/15 text-emerald-300 border-emerald-500/30",
    failed: "bg-rose-500/15 text-rose-300 border-rose-500/30",
  };
  return (
    <span
      data-testid={`job-status-${status}`}
      className={`inline-flex items-center rounded-full border px-2.5 py-0.5 text-xs font-medium capitalize ${styles[status]}`}
    >
      {status}
    </span>
  );
}

export function ClipForgeStudio({
  initialUser,
  initialJobs,
  enableDemoAuth,
}: ClipForgeStudioProps) {
  const [user, setUser] = useState<UserDto | null>(initialUser);
  const [jobs, setJobs] = useState<JobDto[]>(initialJobs);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authError, setAuthError] = useState<string | null>(null);
  const [authBusy, setAuthBusy] = useState(false);

  const [prompt, setPrompt] = useState("");
  const [aspectRatio, setAspectRatio] = useState<AspectRatioValue>("16:9");
  const [resolution, setResolution] = useState<ResolutionValue>("480p");
  const [durationSeconds, setDurationSeconds] = useState<DurationValue>(5);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [activeJobId, setActiveJobId] = useState<string | null>(
    initialJobs.find((j) => j.status === "queued" || j.status === "running")?.id ??
      initialJobs[0]?.id ??
      null,
  );

  const estimatedCost = useMemo(
    () => calculateJobCostCredits(resolution, durationSeconds),
    [resolution, durationSeconds],
  );

  const refreshJobs = useCallback(async () => {
    const res = await fetch("/api/jobs", { cache: "no-store" });
    if (!res.ok) return;
    const data = (await res.json()) as { jobs: JobDto[]; balance: number };
    setJobs(data.jobs);
    setUser((prev) => (prev ? { ...prev, balance: data.balance } : prev));
  }, []);

  // Poll any active non-terminal jobs
  const activePollIds = useMemo(
    () =>
      jobs
        .filter((j) => j.status === "queued" || j.status === "running")
        .map((j) => j.id),
    [jobs],
  );

  useEffect(() => {
    if (!user || activePollIds.length === 0) {
      return;
    }

    const timer = setInterval(async () => {
      for (const jobId of activePollIds) {
        try {
          const res = await fetch(`/api/jobs/${jobId}`, { cache: "no-store" });
          if (!res.ok) continue;
          const data = (await res.json()) as { job: JobDto; balance: number };
          setJobs((prev) =>
            prev.map((item) => (item.id === data.job.id ? data.job : item)),
          );
          setUser((prev) =>
            prev ? { ...prev, balance: data.balance } : prev,
          );
        } catch {
          // Ignore transient poll errors; next interval retries
        }
      }
    }, 800);

    return () => clearInterval(timer);
  }, [user, activePollIds]);

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    setAuthError(null);
    setAuthBusy(true);
    try {
      const endpoint =
        authMode === "login" ? "/api/auth/login" : "/api/auth/register";
      const res = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = (await res.json()) as {
        user?: UserDto;
        error?: { message: string };
      };
      if (!res.ok || !data.user) {
        setAuthError(data.error?.message ?? "Authentication failed");
        return;
      }
      setUser(data.user);
      setEmail("");
      setPassword("");
      await refreshJobs();
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleDemoLogin() {
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await fetch("/api/auth/demo", { method: "POST" });
      const data = (await res.json()) as {
        user?: UserDto;
        error?: { message: string };
      };
      if (!res.ok || !data.user) {
        setAuthError(data.error?.message ?? "Demo sign-in failed");
        return;
      }
      setUser(data.user);
      await refreshJobs();
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" });
    setUser(null);
    setJobs([]);
    setActiveJobId(null);
  }

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    setSubmitError(null);
    setSubmitting(true);
    try {
      const idempotencyKey = crypto.randomUUID();
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          aspectRatio,
          resolution,
          durationSeconds,
          idempotencyKey,
        }),
      });
      const data = (await res.json()) as {
        job?: JobDto;
        balance?: number;
        error?: { message: string };
      };
      if (!res.ok || !data.job) {
        setSubmitError(data.error?.message ?? "Failed to create generation job");
        return;
      }
      const created = data.job;
      setJobs((prev) => [created, ...prev.filter((j) => j.id !== created.id)]);
      setActiveJobId(created.id);
      if (typeof data.balance === "number") {
        setUser((prev) => (prev ? { ...prev, balance: data.balance! } : prev));
      }
    } finally {
      setSubmitting(false);
    }
  }

  const activeJob = useMemo(
    () => jobs.find((j) => j.id === activeJobId) ?? jobs[0] ?? null,
    [jobs, activeJobId],
  );

  if (!user) {
    return (
      <main className="mx-auto flex w-full max-w-md flex-1 flex-col justify-center px-4 py-12">
        <div className="rounded-2xl border border-zinc-800 bg-zinc-900/70 p-6 shadow-xl">
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            ClipForge
          </h1>
          <p className="mt-1 text-sm text-zinc-400">
            Sign in to generate and manage AI video clips.
          </p>

          <div className="mt-5 flex gap-2 rounded-lg bg-zinc-950 p-1">
            <button
              type="button"
              onClick={() => {
                setAuthMode("login");
                setAuthError(null);
              }}
              className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition ${
                authMode === "login"
                  ? "bg-zinc-800 text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Sign in
            </button>
            <button
              type="button"
              onClick={() => {
                setAuthMode("register");
                setAuthError(null);
              }}
              className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition ${
                authMode === "register"
                  ? "bg-zinc-800 text-white"
                  : "text-zinc-400 hover:text-zinc-200"
              }`}
            >
              Create account
            </button>
          </div>

          <form onSubmit={handleAuthSubmit} className="mt-4 space-y-3">
            <div>
              <label className="block text-xs font-medium text-zinc-400">
                Email
              </label>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-zinc-400">
                Password
              </label>
              <input
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-3 py-2 text-sm text-white outline-none focus:border-indigo-500"
              />
            </div>
            {authError && (
              <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {authError}
              </p>
            )}
            <button
              type="submit"
              disabled={authBusy}
              className="w-full rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white transition hover:bg-indigo-500 disabled:opacity-50"
            >
              {authBusy
                ? "Please wait..."
                : authMode === "login"
                  ? "Sign in"
                  : "Create account"}
            </button>
          </form>

          {enableDemoAuth && (
            <div className="mt-4 border-t border-zinc-800 pt-4">
              <button
                type="button"
                disabled={authBusy}
                onClick={handleDemoLogin}
                className="w-full rounded-lg border border-zinc-700 bg-zinc-800/70 px-4 py-2 text-sm font-medium text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50"
              >
                Continue as Demo User
              </button>
            </div>
          )}
        </div>
      </main>
    );
  }

  return (
    <div className="mx-auto flex w-full max-w-5xl flex-1 flex-col px-4 py-6 sm:px-6">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4">
        <div>
          <h1 className="text-xl font-semibold tracking-tight text-white">
            ClipForge
          </h1>
          <p className="text-xs text-zinc-400">Text-to-Video Studio</p>
        </div>
        <div className="flex items-center gap-3">
          <div className="rounded-full border border-zinc-700 bg-zinc-900 px-3 py-1 text-xs font-medium text-zinc-200">
            Credits:{" "}
            <span className="font-mono text-indigo-300">{user.balance}</span>
          </div>
          <span className="hidden text-xs text-zinc-400 sm:inline">
            {user.email}
          </span>
          <button
            type="button"
            onClick={handleLogout}
            className="rounded-lg border border-zinc-700 px-3 py-1 text-xs text-zinc-300 hover:bg-zinc-800"
          >
            Sign out
          </button>
        </div>
      </header>

      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 lg:col-span-5">
          <h2 className="text-sm font-semibold text-white">New Clip</h2>
          <form onSubmit={handleGenerate} className="mt-4 space-y-4">
            <div>
              <label className="block text-xs font-medium text-zinc-400">
                Prompt
              </label>
              <textarea
                required
                minLength={3}
                maxLength={1500}
                rows={4}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                placeholder="A cinematic drone shot gliding over misty pine mountains at sunrise..."
                className="mt-1 w-full rounded-xl border border-zinc-700 bg-zinc-950 p-3 text-sm text-white outline-none focus:border-indigo-500"
              />
            </div>

            <div className="grid grid-cols-3 gap-2">
              <div>
                <label className="block text-xs font-medium text-zinc-400">
                  Aspect
                </label>
                <select
                  value={aspectRatio}
                  onChange={(e) =>
                    setAspectRatio(e.target.value as AspectRatioValue)
                  }
                  className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-2 text-xs text-white"
                >
                  {ASPECT_RATIOS.map((ratio) => (
                    <option key={ratio} value={ratio}>
                      {ratio}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-400">
                  Resolution
                </label>
                <select
                  value={resolution}
                  onChange={(e) =>
                    setResolution(e.target.value as ResolutionValue)
                  }
                  className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-2 text-xs text-white"
                >
                  {RESOLUTIONS.map((res) => (
                    <option key={res} value={res}>
                      {res}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-zinc-400">
                  Duration
                </label>
                <select
                  value={durationSeconds}
                  onChange={(e) =>
                    setDurationSeconds(Number(e.target.value) as DurationValue)
                  }
                  className="mt-1 w-full rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-2 text-xs text-white"
                >
                  {DURATIONS.map((sec) => (
                    <option key={sec} value={sec}>
                      {sec}s
                    </option>
                  ))}
                </select>
              </div>
            </div>

            {submitError && (
              <p className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-300">
                {submitError}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting || prompt.trim().length < 3}
              className="w-full rounded-xl bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-indigo-500 disabled:opacity-50"
            >
              {submitting
                ? "Submitting..."
                : `Generate Clip (${estimatedCost} credits)`}
            </button>
          </form>
        </section>

        <section className="rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5 lg:col-span-7">
          <h2 className="text-sm font-semibold text-white">Active Preview</h2>
          {activeJob ? (
            <div className="mt-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <StatusBadge status={activeJob.status} />
                <span className="font-mono text-xs text-zinc-400">
                  {activeJob.aspectRatio} · {activeJob.resolution} ·{" "}
                  {activeJob.durationSeconds}s · {activeJob.costCredits} credits
                </span>
              </div>

              <p className="text-sm text-zinc-200">{activeJob.finalPrompt}</p>

              {activeJob.status === "succeeded" && activeJob.videoUrl && (
                <div className="space-y-2">
                  <video
                    key={activeJob.videoUrl}
                    src={activeJob.videoUrl}
                    controls
                    playsInline
                    className="w-full rounded-xl border border-zinc-800 bg-black"
                  />
                  {activeJob.downloadUrl && (
                    <a
                      href={activeJob.downloadUrl}
                      download
                      className="inline-flex items-center rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-zinc-700"
                    >
                      Download Video
                    </a>
                  )}
                </div>
              )}

              {(activeJob.status === "queued" ||
                activeJob.status === "running") && (
                <div className="flex h-44 items-center justify-center rounded-xl border border-dashed border-zinc-700 bg-zinc-950/60 text-sm text-zinc-400">
                  {activeJob.status === "queued"
                    ? "Queued — waiting for video runner..."
                    : "Running — generating & saving your clip..."}
                </div>
              )}

              {activeJob.status === "failed" && (
                <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
                  {activeJob.failureReason ?? "Generation failed."} Credits
                  refunded.
                </div>
              )}
            </div>
          ) : (
            <div className="mt-4 flex h-44 items-center justify-center rounded-xl border border-dashed border-zinc-800 text-sm text-zinc-500">
              Submit a prompt to generate your first clip.
            </div>
          )}
        </section>
      </div>

      <section className="mt-6 rounded-2xl border border-zinc-800 bg-zinc-900/60 p-5">
        <h2 className="text-sm font-semibold text-white">My Videos</h2>
        {jobs.length === 0 ? (
          <p className="mt-3 text-xs text-zinc-500">No generations yet.</p>
        ) : (
          <div className="mt-3 divide-y divide-zinc-800">
            {jobs.map((job) => (
              <div
                key={job.id}
                onClick={() => setActiveJobId(job.id)}
                className="flex cursor-pointer flex-wrap items-center justify-between gap-3 py-3 hover:bg-zinc-800/30 px-2 rounded-lg"
              >
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm text-zinc-100">
                    {job.finalPrompt}
                  </p>
                  <p className="mt-0.5 font-mono text-xs text-zinc-400">
                    {job.aspectRatio} · {job.resolution} · {job.durationSeconds}s
                    · {job.costCredits} credits
                  </p>
                  {job.status === "failed" && job.failureReason && (
                    <p className="mt-1 text-xs text-rose-300">
                      {job.failureReason}
                    </p>
                  )}
                </div>
                <div className="flex items-center gap-2">
                  <StatusBadge status={job.status} />
                </div>
              </div>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
