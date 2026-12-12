import type {
  AspectRatio as PrismaAspectRatio,
  Job,
  JobStatus as PrismaJobStatus,
  VideoResolution as PrismaVideoResolution,
} from "@prisma/client";
import { z } from "zod";

export const ASPECT_RATIOS = ["16:9", "9:16", "1:1"] as const;
export type AspectRatioValue = (typeof ASPECT_RATIOS)[number];

export const RESOLUTIONS = ["480p", "720p"] as const;
export type ResolutionValue = (typeof RESOLUTIONS)[number];

export const DURATIONS = [3, 5, 8] as const;
export type DurationValue = (typeof DURATIONS)[number];

export const MAX_DURATION_SECONDS = 8;
export const MAX_PROMPT_CHARS = 1500;

export const createJobRequestSchema = z.object({
  prompt: z
    .string()
    .trim()
    .min(3, "Prompt must be at least 3 characters")
    .max(MAX_PROMPT_CHARS, `Prompt must be at most ${MAX_PROMPT_CHARS} characters`),
  enhancedPrompt: z
    .string()
    .trim()
    .max(MAX_PROMPT_CHARS, `Enhanced prompt must be at most ${MAX_PROMPT_CHARS} characters`)
    .optional(),
  aspectRatio: z.enum(ASPECT_RATIOS).default("16:9"),
  resolution: z.enum(RESOLUTIONS).default("480p"),
  durationSeconds: z
    .number()
    .int()
    .refine(
      (d): d is DurationValue => (DURATIONS as readonly number[]).includes(d),
      `Duration must be one of ${DURATIONS.join(", ")} seconds (max ${MAX_DURATION_SECONDS}s)`,
    )
    .default(5),
  idempotencyKey: z
    .string()
    .trim()
    .min(8, "idempotencyKey must be at least 8 characters")
    .max(128, "idempotencyKey must be at most 128 characters"),
});

export type CreateJobInput = z.infer<typeof createJobRequestSchema>;

export function calculateJobCostCredits(
  resolution: ResolutionValue,
  durationSeconds: number,
): number {
  const ratePerSecond = resolution === "720p" ? 4 : 2;
  return durationSeconds * ratePerSecond;
}

export function toPrismaAspectRatio(value: AspectRatioValue): PrismaAspectRatio {
  switch (value) {
    case "16:9":
      return "RATIO_16_9";
    case "9:16":
      return "RATIO_9_16";
    case "1:1":
      return "RATIO_1_1";
  }
}

export function fromPrismaAspectRatio(value: PrismaAspectRatio): AspectRatioValue {
  switch (value) {
    case "RATIO_16_9":
      return "16:9";
    case "RATIO_9_16":
      return "9:16";
    case "RATIO_1_1":
      return "1:1";
  }
}

export function toPrismaResolution(value: ResolutionValue): PrismaVideoResolution {
  switch (value) {
    case "480p":
      return "RES_480P";
    case "720p":
      return "RES_720P";
  }
}

export function fromPrismaResolution(value: PrismaVideoResolution): ResolutionValue {
  switch (value) {
    case "RES_480P":
      return "480p";
    case "RES_720P":
      return "720p";
  }
}

export type UiJobStatus = "queued" | "running" | "succeeded" | "failed";

export function toUiJobStatus(status: PrismaJobStatus): UiJobStatus {
  switch (status) {
    case "QUEUED":
      return "queued";
    case "RUNNING":
    case "FINALIZING":
      return "running";
    case "SUCCEEDED":
      return "succeeded";
    case "FAILED":
      return "failed";
  }
}

export interface JobDto {
  id: string;
  status: UiJobStatus;
  rawStatus: PrismaJobStatus;
  originalPrompt: string;
  enhancedPrompt: string | null;
  finalPrompt: string;
  aspectRatio: AspectRatioValue;
  resolution: ResolutionValue;
  durationSeconds: number;
  costCredits: number;
  providerName: string;
  modelEndpointId: string;
  providerJobId: string | null;
  attempt: number;
  maxAttempts: number;
  videoUrl: string | null;
  downloadUrl: string | null;
  contentType: string | null;
  fileSizeBytes: number | null;
  failureCode: string | null;
  failureReason: string | null;
  createdAt: string;
  updatedAt: string;
  completedAt: string | null;
}

export function serializeJob(job: Job): JobDto {
  const hasVideo = job.status === "SUCCEEDED" && Boolean(job.storageKey);
  return {
    id: job.id,
    status: toUiJobStatus(job.status),
    rawStatus: job.status,
    originalPrompt: job.originalPrompt,
    enhancedPrompt: job.enhancedPrompt,
    finalPrompt: job.finalPrompt,
    aspectRatio: fromPrismaAspectRatio(job.aspectRatio),
    resolution: fromPrismaResolution(job.resolution),
    durationSeconds: job.durationSeconds,
    costCredits: job.costCredits,
    providerName: job.providerName,
    modelEndpointId: job.modelEndpointId,
    providerJobId: job.providerJobId,
    attempt: job.attempt,
    maxAttempts: job.maxAttempts,
    videoUrl: hasVideo ? `/api/jobs/${job.id}/video` : null,
    downloadUrl: hasVideo ? `/api/jobs/${job.id}/video?download=1` : null,
    contentType: job.contentType,
    fileSizeBytes: job.fileSizeBytes,
    failureCode: job.failureCode,
    failureReason: job.failureReason,
    createdAt: job.createdAt.toISOString(),
    updatedAt: job.updatedAt.toISOString(),
    completedAt: job.completedAt ? job.completedAt.toISOString() : null,
  };
}
