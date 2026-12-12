import { z } from "zod";
import { ASPECT_RATIOS, DURATIONS, RESOLUTIONS } from "@/lib/domain/types";

export const providerSubmitInputSchema = z.object({
  jobId: z.string().min(1),
  prompt: z.string().min(1),
  aspectRatio: z.enum(ASPECT_RATIOS),
  resolution: z.enum(RESOLUTIONS),
  durationSeconds: z
    .number()
    .int()
    .refine((d) => (DURATIONS as readonly number[]).includes(d)),
  webhookUrl: z.string().url().optional(),
});

export type ProviderSubmitInput = z.infer<typeof providerSubmitInputSchema>;

export const providerSubmitResultSchema = z.object({
  providerJobId: z.string().min(1),
  modelEndpointId: z.string().min(1),
});

export type ProviderSubmitResult = z.infer<typeof providerSubmitResultSchema>;

export const providerStatusResultSchema = z.discriminatedUnion("state", [
  z.object({
    state: z.literal("IN_QUEUE"),
    queuePosition: z.number().int().nonnegative().optional(),
  }),
  z.object({
    state: z.literal("IN_PROGRESS"),
  }),
  z.object({
    state: z.literal("COMPLETED"),
  }),
  z.object({
    state: z.literal("FAILED"),
    errorMessage: z.string().min(1),
    errorCode: z.string().optional(),
    retryable: z.boolean().default(false),
  }),
]);

export type ProviderStatusResult = z.infer<typeof providerStatusResultSchema>;

export const providerVideoResultSchema = z.object({
  videoUrl: z.string().min(1),
  contentType: z.string().optional(),
  fileSizeBytes: z.number().int().nonnegative().optional(),
  seed: z.number().int().optional(),
});

export type ProviderVideoResult = z.infer<typeof providerVideoResultSchema>;

export interface VideoProvider {
  readonly name: string;
  readonly modelEndpointId: string;
  submit(params: ProviderSubmitInput): Promise<ProviderSubmitResult>;
  getStatus(providerJobId: string): Promise<ProviderStatusResult>;
  getResult(providerJobId: string): Promise<ProviderVideoResult>;
  cancel?(providerJobId: string): Promise<void>;
}
