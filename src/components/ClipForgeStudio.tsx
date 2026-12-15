"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ASPECT_RATIOS,
  type AspectRatioValue,
  calculateJobCostCredits,
  DURATIONS,
  type DurationValue,
  type JobDto,
  MAX_PROMPT_CHARS,
  RESOLUTIONS,
  type ResolutionValue,
} from "@/lib/domain/types";

interface UserDto {
  id: string;
  email: string;
  balance: number;
}

interface CreditEntryDto {
  id: string;
  jobId: string | null;
  delta: number;
  reason: string;
  note: string | null;
  createdAt: string;
}

interface ClipForgeStudioProps {
  initialUser: UserDto | null;
  initialJobs: JobDto[];
  enableDemoAuth: boolean;
}

function AspectFrameIcon({ ratio }: { ratio: AspectRatioValue }) {
  if (ratio === "16:9") {
    return (
      <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <rect x="2" y="5" width="16" height="10" rx="1.5" />
      </svg>
    );
  }
  if (ratio === "9:16") {
    return (
      <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
        <rect x="5.5" y="2" width="9" height="16" rx="1.5" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <rect x="3.5" y="3.5" width="13" height="13" rx="1.5" />
    </svg>
  );
}

function SparklesIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M10 2.5 11.7 7l4.8 1.7-4.8 1.7L10 15l-1.7-4.6L3.5 8.7 8.3 7 10 2.5Z" />
      <path strokeLinecap="round" strokeLinejoin="round" d="M15.5 13.5 16.2 15.3l1.8.7-1.8.7-.7 1.8-.7-1.8-1.8-.7 1.8-.7.7-1.8Z" />
    </svg>
  );
}

function DownloadIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-4 w-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" d="M10 3v10m0 0-3.5-3.5M10 13l3.5-3.5M4 15.5h12" />
    </svg>
  );
}

function FilmIcon() {
  return (
    <svg viewBox="0 0 20 20" className="h-5 w-5 shrink-0 text-amber-400" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
      <rect x="2.5" y="4" width="15" height="12" rx="2" />
      <path strokeLinecap="round" d="M6.5 4v12M13.5 4v12M2.5 8h4M2.5 12h4M13.5 8h4M13.5 12h4" />
    </svg>
  );
}

function StatusBadge({ status }: { status: JobDto["status"] }) {
  const styles: Record<JobDto["status"], string> = {
    queued: "bg-amber-500/15 text-amber-300 border-amber-500/35",
    running: "bg-sky-500/15 text-sky-300 border-sky-500/35 animate-pulse",
    succeeded: "bg-emerald-500/15 text-emerald-300 border-emerald-500/35",
    failed: "bg-rose-500/15 text-rose-300 border-rose-500/35",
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

function stageAspectClass(ratio: AspectRatioValue): string {
  switch (ratio) {
    case "16:9":
      return "aspect-video w-full";
    case "9:16":
      return "aspect-[9/16] w-full max-w-[260px] sm:max-w-[300px] mx-auto";
    case "1:1":
      return "aspect-square w-full max-w-[360px] mx-auto";
  }
}

async function readJsonSafe<T>(res: Response): Promise<T | null> {
  try {
    return (await res.json()) as T;
  } catch {
    return null;
  }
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
  const [enhancedPrompt, setEnhancedPrompt] = useState<string | null>(null);
  const [enhancing, setEnhancing] = useState(false);
  const [enhanceError, setEnhanceError] = useState<string | null>(null);

  const [aspectRatio, setAspectRatio] = useState<AspectRatioValue>("16:9");
  const [resolution, setResolution] = useState<ResolutionValue>("480p");
  const [durationSeconds, setDurationSeconds] = useState<DurationValue>(5);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const pendingIdemKeyRef = useRef<string | null>(null);
  const [ledgerOpen, setLedgerOpen] = useState(false);
  const [ledgerEntries, setLedgerEntries] = useState<CreditEntryDto[]>([]);
  const [ledgerLoading, setLedgerLoading] = useState(false);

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
    const data = await readJsonSafe<{ jobs: JobDto[]; balance: number }>(res);
    if (!data) return;
    setJobs(data.jobs);
    setUser((prev) => (prev ? { ...prev, balance: data.balance } : prev));
  }, []);

  const isSignedIn = Boolean(user);
  const activePollKey = useMemo(
    () =>
      jobs
        .filter((j) => j.status === "queued" || j.status === "running")
        .map((j) => j.id)
        .join(","),
    [jobs],
  );

  useEffect(() => {
    if (!isSignedIn || !activePollKey) {
      return;
    }

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const ids = activePollKey.split(",");

    const pollOnce = async () => {
      for (const jobId of ids) {
        if (cancelled) return;
        try {
          const res = await fetch(`/api/jobs/${jobId}`, { cache: "no-store" });
          if (!res.ok) continue;
          const data = await readJsonSafe<{ job: JobDto; balance: number }>(res);
          if (!data || cancelled) continue;
          setJobs((prev) =>
            prev.map((item) => (item.id === data.job.id ? data.job : item)),
          );
          setUser((prev) =>
            prev ? { ...prev, balance: data.balance } : prev,
          );
        } catch {
          // Retry on next cycle
        }
      }
      if (!cancelled) {
        timer = setTimeout(pollOnce, 800);
      }
    };

    timer = setTimeout(pollOnce, 800);
    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [isSignedIn, activePollKey]);

  async function authenticate(
    endpoint: string,
    payload?: Record<string, string>,
    fallbackError = "Authentication failed",
  ): Promise<boolean> {
    setAuthError(null);
    setAuthBusy(true);
    try {
      const res = await fetch(endpoint, {
        method: "POST",
        headers: payload ? { "Content-Type": "application/json" } : undefined,
        body: payload ? JSON.stringify(payload) : undefined,
      });
      const data = await readJsonSafe<{
        user?: UserDto;
        error?: { message: string };
      }>(res);
      if (!res.ok || !data?.user) {
        setAuthError(data?.error?.message ?? fallbackError);
        return false;
      }
      setUser(data.user);
      await refreshJobs();
      return true;
    } catch {
      setAuthError("Network error while signing in. Please try again.");
      return false;
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleAuthSubmit(e: React.FormEvent) {
    e.preventDefault();
    const endpoint =
      authMode === "login" ? "/api/auth/login" : "/api/auth/register";
    const ok = await authenticate(endpoint, { email, password });
    if (ok) {
      setEmail("");
      setPassword("");
    }
  }

  async function handleDemoLogin() {
    await authenticate("/api/auth/demo", undefined, "Demo sign-in failed");
  }

  async function handleLogout() {
    await fetch("/api/auth/logout", { method: "POST" }).catch(() => undefined);
    setUser(null);
    setJobs([]);
    setActiveJobId(null);
    setLedgerOpen(false);
    setLedgerEntries([]);
  }

  async function handleToggleLedger() {
    const next = !ledgerOpen;
    setLedgerOpen(next);
    if (!next) return;
    setLedgerLoading(true);
    try {
      const res = await fetch("/api/credits", { cache: "no-store" });
      if (res.ok) {
        const data = await readJsonSafe<{
          balance: number;
          entries: CreditEntryDto[];
        }>(res);
        if (data) {
          setLedgerEntries(data.entries);
          setUser((prev) => (prev ? { ...prev, balance: data.balance } : prev));
        }
      }
    } finally {
      setLedgerLoading(false);
    }
  }

  async function handleEnhancePrompt() {
    if (prompt.trim().length < 3 || enhancing) return;
    setEnhanceError(null);
    setEnhancing(true);
    try {
      const res = await fetch("/api/prompts/enhance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ prompt }),
      });
      const data = await readJsonSafe<{
        enhancedPrompt?: string;
        error?: { message: string };
      }>(res);
      if (!res.ok || !data?.enhancedPrompt) {
        setEnhanceError(data?.error?.message ?? "Could not enhance prompt");
        return;
      }
      setEnhancedPrompt(data.enhancedPrompt);
      pendingIdemKeyRef.current = null;
    } catch {
      setEnhanceError("Network error while enhancing prompt");
    } finally {
      setEnhancing(false);
    }
  }

  async function handleGenerate(e: React.FormEvent) {
    e.preventDefault();
    if (submitting) return;
    setSubmitError(null);
    setSubmitting(true);

    // Reuse pending idempotency key for identical double-submit protection
    if (!pendingIdemKeyRef.current) {
      pendingIdemKeyRef.current = crypto.randomUUID();
    }
    const idempotencyKey = pendingIdemKeyRef.current;

    try {
      const res = await fetch("/api/jobs", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          prompt,
          enhancedPrompt:
            enhancedPrompt && enhancedPrompt.trim().length > 0
              ? enhancedPrompt.trim()
              : undefined,
          aspectRatio,
          resolution,
          durationSeconds,
          idempotencyKey,
        }),
      });
      const data = await readJsonSafe<{
        job?: JobDto;
        balance?: number;
        error?: { message: string };
      }>(res);
      if (!res.ok || !data?.job) {
        setSubmitError(data?.error?.message ?? "Failed to create generation job");
        return;
      }
      pendingIdemKeyRef.current = null;
      const created = data.job;
      setJobs((prev) => [created, ...prev.filter((j) => j.id !== created.id)]);
      setActiveJobId(created.id);
      if (typeof data.balance === "number") {
        setUser((prev) => (prev ? { ...prev, balance: data.balance! } : prev));
      }
    } catch {
      setSubmitError("Network error while creating generation job. Please retry.");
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
        <div className="rounded-2xl border border-zinc-800 bg-[#121216] p-6 shadow-2xl shadow-black/50">
          <div className="flex items-center gap-2.5">
            <FilmIcon />
            <h1 className="text-2xl font-semibold tracking-tight text-white">
              ClipForge
            </h1>
          </div>
          <p className="mt-1.5 text-sm text-zinc-400">
            Sign in to direct and download AI video clips.
          </p>

          <div className="mt-5 flex gap-1.5 rounded-xl bg-[#0a0a0c] p-1 border border-zinc-800/80">
            <button
              type="button"
              onClick={() => {
                setAuthMode("login");
                setAuthError(null);
              }}
              className={`min-h-[40px] flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-amber-400 ${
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
              className={`min-h-[40px] flex-1 rounded-lg px-3 py-1.5 text-sm font-medium transition focus-visible:outline-2 focus-visible:outline-amber-400 ${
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
              <label htmlFor="auth-email" className="block text-xs font-medium text-zinc-300">
                Email
              </label>
              <input
                id="auth-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-zinc-700 bg-[#0a0a0c] px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-amber-400"
              />
            </div>
            <div>
              <label htmlFor="auth-password" className="block text-xs font-medium text-zinc-300">
                Password
              </label>
              <input
                id="auth-password"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="At least 8 characters"
                className="mt-1 min-h-[44px] w-full rounded-xl border border-zinc-700 bg-[#0a0a0c] px-3 py-2 text-sm text-white placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-amber-400"
              />
            </div>
            {authError && (
              <p role="alert" className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {authError}
              </p>
            )}
            <button
              type="submit"
              disabled={authBusy}
              className="min-h-[44px] w-full rounded-xl bg-amber-400 px-4 py-2 text-sm font-semibold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-amber-400 focus-visible:outline-offset-2"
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
                className="min-h-[44px] w-full rounded-xl border border-zinc-700 bg-zinc-900 px-4 py-2 text-sm font-medium text-zinc-200 transition hover:bg-zinc-800 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-amber-400"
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
    <div className="mx-auto flex w-full max-w-6xl flex-1 flex-col px-4 py-5 sm:px-6 lg:px-8">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/90 pb-4">
        <div className="flex items-center gap-2.5">
          <FilmIcon />
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-white">
              ClipForge
            </h1>
            <p className="text-xs text-zinc-400">Text-to-Video Studio</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <button
            type="button"
            onClick={handleToggleLedger}
            className="min-h-[36px] rounded-full border border-amber-400/30 bg-amber-400/10 px-3.5 py-1.5 text-xs font-medium text-amber-200 tabular-nums transition hover:bg-amber-400/20 focus-visible:outline-2 focus-visible:outline-amber-400"
          >
            Credits: <span className="font-mono font-semibold text-amber-300">{user.balance}</span>
          </button>
          <span className="hidden text-xs text-zinc-400 sm:inline">
            {user.email}
          </span>
          <button
            type="button"
            onClick={handleLogout}
            className="min-h-[36px] rounded-lg border border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-amber-400"
          >
            Sign out
          </button>
        </div>
      </header>

      {ledgerOpen && (
        <section className="mt-4 rounded-2xl border border-zinc-800 bg-[#121216] p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-white">Credit Ledger</h2>
            <button
              type="button"
              onClick={() => setLedgerOpen(false)}
              className="text-xs text-zinc-400 hover:text-zinc-200"
            >
              Close
            </button>
          </div>
          {ledgerLoading ? (
            <p className="mt-2 text-xs text-zinc-400">Loading credit history...</p>
          ) : ledgerEntries.length === 0 ? (
            <p className="mt-2 text-xs text-zinc-400">No ledger entries yet.</p>
          ) : (
            <div className="mt-3 max-h-56 overflow-y-auto divide-y divide-zinc-800/80 text-xs">
              {ledgerEntries.map((entry) => (
                <div key={entry.id} className="flex items-center justify-between gap-3 py-2">
                  <div className="min-w-0">
                    <span className="font-mono text-zinc-200">{entry.reason}</span>
                    {entry.note && (
                      <p className="truncate text-zinc-400">{entry.note}</p>
                    )}
                  </div>
                  <span
                    className={`font-mono font-semibold tabular-nums ${
                      entry.delta >= 0 ? "text-emerald-300" : "text-amber-300"
                    }`}
                  >
                    {entry.delta >= 0 ? `+${entry.delta}` : entry.delta}
                  </span>
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      <div className="mt-6 grid gap-6 lg:grid-cols-12">
        <section className="rounded-2xl border border-zinc-800 bg-[#121216] p-4 sm:p-5 lg:col-span-5">
          <h2 className="text-base font-semibold text-white">Shot Composer</h2>
          <form onSubmit={handleGenerate} className="mt-4 space-y-4">
            <div>
              <div className="flex items-center justify-between gap-2">
                <label htmlFor="original-prompt" className="text-xs font-medium text-zinc-300">
                  Prompt
                </label>
                <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                  {prompt.length}/{MAX_PROMPT_CHARS}
                </span>
              </div>
              <textarea
                id="original-prompt"
                required
                minLength={3}
                maxLength={MAX_PROMPT_CHARS}
                rows={4}
                value={prompt}
                onChange={(e) => {
                  setPrompt(e.target.value);
                  pendingIdemKeyRef.current = null;
                }}
                placeholder="Describe your scene: subject, motion, mood..."
                className="mt-1.5 w-full rounded-xl border border-zinc-700 bg-[#0a0a0c] p-3 text-sm text-white placeholder:text-zinc-500 focus-visible:outline-2 focus-visible:outline-amber-400"
              />
              <div className="mt-2 flex flex-wrap items-center justify-between gap-2">
                <button
                  type="button"
                  onClick={handleEnhancePrompt}
                  disabled={enhancing || prompt.trim().length < 3}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-xl border border-amber-400/35 bg-amber-400/10 px-3 py-1.5 text-xs font-medium text-amber-200 transition hover:bg-amber-400/20 disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-amber-400"
                >
                  <SparklesIcon />
                  {enhancing ? "Enhancing..." : "Enhance prompt"}
                </button>
                {enhancedPrompt !== null && (
                  <button
                    type="button"
                    onClick={() => {
                      setEnhancedPrompt(null);
                      setEnhanceError(null);
                      pendingIdemKeyRef.current = null;
                    }}
                    className="min-h-[36px] rounded-lg px-2.5 py-1 text-xs text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-200"
                  >
                    Use original only
                  </button>
                )}
              </div>
              {enhanceError && (
                <p role="alert" className="mt-2 rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                  {enhanceError}
                </p>
              )}
            </div>

            {enhancedPrompt !== null && (
              <div className="rounded-xl border border-amber-400/25 bg-[#0d0d11] p-3">
                <div className="flex items-center justify-between gap-2">
                  <label htmlFor="enhanced-prompt" className="text-xs font-medium text-amber-200">
                    Enhanced shot description (editable)
                  </label>
                  <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                    {enhancedPrompt.length}/{MAX_PROMPT_CHARS}
                  </span>
                </div>
                <textarea
                  id="enhanced-prompt"
                  rows={4}
                  maxLength={MAX_PROMPT_CHARS}
                  value={enhancedPrompt}
                  onChange={(e) => {
                    setEnhancedPrompt(e.target.value);
                    pendingIdemKeyRef.current = null;
                  }}
                  className="mt-1.5 w-full rounded-lg border border-zinc-700 bg-[#0a0a0c] p-2.5 text-xs leading-relaxed text-zinc-100 focus-visible:outline-2 focus-visible:outline-amber-400"
                />
                <p className="mt-1 text-[11px] text-zinc-400">
                  Original prompt preserved above. Generation will use this enhanced shot description.
                </p>
              </div>
            )}

            <div>
              <span className="block text-xs font-medium text-zinc-300">
                Aspect Ratio
              </span>
              <div className="mt-1.5 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Aspect Ratio">
                {ASPECT_RATIOS.map((ratio) => {
                  const selected = aspectRatio === ratio;
                  return (
                    <button
                      key={ratio}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => {
                        setAspectRatio(ratio);
                        pendingIdemKeyRef.current = null;
                      }}
                      className={`flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-2 py-2 text-xs font-medium tabular-nums transition focus-visible:outline-2 focus-visible:outline-amber-400 ${
                        selected
                          ? "border-amber-400 bg-amber-400/15 text-amber-200"
                          : "border-zinc-700/90 bg-[#0a0a0c] text-zinc-300 hover:border-zinc-500"
                      }`}
                    >
                      <AspectFrameIcon ratio={ratio} />
                      <span>{ratio}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <span className="block text-xs font-medium text-zinc-300">
                  Resolution
                </span>
                <div className="mt-1.5 grid grid-cols-2 gap-2" role="radiogroup" aria-label="Resolution">
                  {RESOLUTIONS.map((resOption) => {
                    const selected = resolution === resOption;
                    return (
                      <button
                        key={resOption}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          setResolution(resOption);
                          pendingIdemKeyRef.current = null;
                        }}
                        className={`min-h-[44px] rounded-xl border px-2.5 py-2 text-xs font-medium tabular-nums transition focus-visible:outline-2 focus-visible:outline-amber-400 ${
                          selected
                            ? "border-amber-400 bg-amber-400/15 text-amber-200"
                            : "border-zinc-700/90 bg-[#0a0a0c] text-zinc-300 hover:border-zinc-500"
                        }`}
                      >
                        {resOption}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <span className="block text-xs font-medium text-zinc-300">
                  Duration
                </span>
                <div className="mt-1.5 grid grid-cols-3 gap-2" role="radiogroup" aria-label="Duration">
                  {DURATIONS.map((sec) => {
                    const selected = durationSeconds === sec;
                    return (
                      <button
                        key={sec}
                        type="button"
                        role="radio"
                        aria-checked={selected}
                        onClick={() => {
                          setDurationSeconds(sec);
                          pendingIdemKeyRef.current = null;
                        }}
                        className={`min-h-[44px] rounded-xl border px-2 py-2 text-xs font-medium tabular-nums transition focus-visible:outline-2 focus-visible:outline-amber-400 ${
                          selected
                            ? "border-amber-400 bg-amber-400/15 text-amber-200"
                            : "border-zinc-700/90 bg-[#0a0a0c] text-zinc-300 hover:border-zinc-500"
                        }`}
                      >
                        {sec}s
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {submitError && (
              <p role="alert" className="rounded-xl border border-rose-500/35 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
                {submitError}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting || prompt.trim().length < 3}
              className="min-h-[48px] w-full rounded-xl bg-amber-400 px-4 py-2.5 text-sm font-semibold text-zinc-950 transition hover:bg-amber-300 disabled:opacity-50 tabular-nums focus-visible:outline-2 focus-visible:outline-amber-400 focus-visible:outline-offset-2"
            >
              {submitting
                ? "Submitting..."
                : `Generate Clip · ${estimatedCost} credits`}
            </button>
          </form>
        </section>

        <section className="rounded-2xl border border-zinc-800 bg-[#121216] p-4 sm:p-5 lg:col-span-7 flex flex-col">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-base font-semibold text-white">Screening Stage</h2>
            {activeJob && <StatusBadge status={activeJob.status} />}
          </div>

          {activeJob ? (
            <div className="mt-4 flex flex-1 flex-col gap-3">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400 font-mono tabular-nums">
                <span>
                  {activeJob.aspectRatio} · {activeJob.resolution} · {activeJob.durationSeconds}s
                </span>
                <span>{activeJob.costCredits} credits</span>
              </div>

              <div className="rounded-xl border border-zinc-800/90 bg-[#070709] p-3">
                <div className={`${stageAspectClass(activeJob.aspectRatio)} overflow-hidden rounded-lg bg-black flex items-center justify-center`}>
                  {activeJob.status === "succeeded" && activeJob.videoUrl ? (
                    <video
                      key={activeJob.videoUrl}
                      src={activeJob.videoUrl}
                      controls
                      playsInline
                      className="h-full w-full object-contain"
                    />
                  ) : activeJob.status === "failed" ? (
                    <div className="px-4 text-center">
                      <p className="text-sm font-medium text-rose-300">
                        Generation Failed
                      </p>
                      <p className="mt-1 text-xs text-rose-200/90">
                        {activeJob.failureReason ?? "Provider returned an error."}
                      </p>
                      <p className="mt-2 text-[11px] text-zinc-400">
                        Credits refunded to your balance.
                      </p>
                    </div>
                  ) : (
                    <div className="px-4 text-center">
                      <p className="text-sm font-medium text-zinc-200">
                        {activeJob.status === "queued"
                          ? "Queued for rendering"
                          : "Rendering & saving clip..."}
                      </p>
                      <p className="mt-1 text-xs text-zinc-400">
                        Polling /api/jobs/{activeJob.id.slice(0, 8)}…
                      </p>
                    </div>
                  )}
                </div>
              </div>

              <div className="space-y-1">
                <p className="text-sm text-zinc-100 leading-relaxed">
                  {activeJob.finalPrompt}
                </p>
                {activeJob.enhancedPrompt && (
                  <p className="text-xs text-zinc-400">
                    Original: {activeJob.originalPrompt}
                  </p>
                )}
              </div>

              {activeJob.status === "succeeded" && activeJob.downloadUrl && (
                <div className="pt-1">
                  <a
                    href={activeJob.downloadUrl}
                    download
                    className="inline-flex min-h-[40px] items-center gap-2 rounded-xl border border-zinc-700 bg-zinc-800 px-3.5 py-2 text-xs font-medium text-white transition hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-amber-400"
                  >
                    <DownloadIcon />
                    Download MP4
                  </a>
                </div>
              )}
            </div>
          ) : (
            <div className="mt-4 flex flex-1 items-center justify-center rounded-xl border border-dashed border-zinc-800 bg-[#0a0a0c] p-6">
              <div className={`${stageAspectClass(aspectRatio)} flex max-h-60 items-center justify-center rounded-lg border border-zinc-800/80 bg-[#101014] px-4 text-center text-xs text-zinc-400`}>
                Frame preview: {aspectRatio} · {resolution} · {durationSeconds}s
              </div>
            </div>
          )}
        </section>
      </div>

      <section className="mt-8">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-base font-semibold text-white">My Videos</h2>
          <span className="font-mono text-xs text-zinc-400 tabular-nums">
            {jobs.length} {jobs.length === 1 ? "clip" : "clips"}
          </span>
        </div>

        {jobs.length === 0 ? (
          <div className="mt-3 rounded-2xl border border-dashed border-zinc-800 bg-[#121216] p-8 text-center text-sm text-zinc-400">
            No generations yet. Compose a prompt above to render your first clip.
          </div>
        ) : (
          <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {jobs.map((job) => {
              const isSelected = activeJob?.id === job.id;
              return (
                <article
                  key={job.id}
                  className={`flex flex-col rounded-2xl border bg-[#121216] p-3.5 transition ${
                    isSelected
                      ? "border-amber-400/60"
                      : "border-zinc-800 hover:border-zinc-700"
                  }`}
                >
                  <div className="relative aspect-video w-full overflow-hidden rounded-xl bg-black border border-zinc-800/80 flex items-center justify-center">
                    {job.status === "succeeded" && job.videoUrl ? (
                      <video
                        src={job.videoUrl}
                        preload="metadata"
                        playsInline
                        muted
                        controls
                        className="h-full w-full object-contain"
                      />
                    ) : job.status === "failed" ? (
                      <div className="px-3 text-center text-xs text-rose-300">
                        Failed · Credits refunded
                      </div>
                    ) : (
                      <div className="px-3 text-center text-xs text-zinc-400 capitalize">
                        {job.status}…
                      </div>
                    )}
                  </div>

                  <div className="mt-3 flex items-center justify-between gap-2">
                    <StatusBadge status={job.status} />
                    <span className="font-mono text-xs text-zinc-400 tabular-nums">
                      {job.aspectRatio} · {job.resolution} · {job.durationSeconds}s · {job.costCredits} cr
                    </span>
                  </div>

                  <p className="mt-2 line-clamp-2 text-sm text-zinc-100">
                    {job.finalPrompt}
                  </p>

                  {job.status === "failed" && job.failureReason && (
                    <p className="mt-2 rounded-lg border border-rose-500/30 bg-rose-500/10 px-2.5 py-1.5 text-xs text-rose-200">
                      {job.failureReason}
                    </p>
                  )}

                  <div className="mt-auto flex flex-wrap items-center gap-2 pt-3">
                    <button
                      type="button"
                      onClick={() => setActiveJobId(job.id)}
                      className="min-h-[36px] flex-1 rounded-lg border border-zinc-700 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:bg-zinc-800 focus-visible:outline-2 focus-visible:outline-amber-400"
                    >
                      {isSelected ? "In Stage" : "Inspect"}
                    </button>
                    {job.status === "succeeded" && job.downloadUrl && (
                      <a
                        href={job.downloadUrl}
                        download
                        className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-800 px-3 py-1.5 text-xs font-medium text-white transition hover:bg-zinc-700 focus-visible:outline-2 focus-visible:outline-amber-400"
                      >
                        <DownloadIcon />
                        Save
                      </a>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
