import type { JobStatus } from "@prisma/client";

export const TERMINAL_JOB_STATUSES: ReadonlySet<JobStatus> = new Set<JobStatus>([
  "SUCCEEDED",
  "FAILED",
]);

export const ALLOWED_TRANSITIONS: Record<JobStatus, readonly JobStatus[]> = {
  QUEUED: ["QUEUED", "RUNNING", "FINALIZING", "FAILED"],
  RUNNING: ["FINALIZING", "FAILED"],
  FINALIZING: ["SUCCEEDED", "FAILED"],
  SUCCEEDED: [],
  FAILED: [],
};

export function isTerminalStatus(status: JobStatus): boolean {
  return TERMINAL_JOB_STATUSES.has(status);
}

export function canTransition(from: JobStatus, to: JobStatus): boolean {
  return ALLOWED_TRANSITIONS[from].includes(to);
}

export function assertValidTransition(from: JobStatus, to: JobStatus): void {
  if (!canTransition(from, to)) {
    throw new Error(`Invalid job state transition: ${from} -> ${to}`);
  }
}
