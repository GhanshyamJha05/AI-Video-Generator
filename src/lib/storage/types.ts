export const ALLOWED_VIDEO_CONTENT_TYPES = [
  "video/mp4",
  "video/webm",
  "video/quicktime",
] as const;

export type AllowedVideoContentType = (typeof ALLOWED_VIDEO_CONTENT_TYPES)[number];

export function normalizeVideoContentType(
  rawContentType: string | null | undefined,
): AllowedVideoContentType | null {
  if (!rawContentType) {
    return null;
  }
  const base = rawContentType.split(";")[0]?.trim().toLowerCase();
  if (
    base === "video/mp4" ||
    base === "video/webm" ||
    base === "video/quicktime"
  ) {
    return base;
  }
  return null;
}

export function extensionForContentType(contentType: AllowedVideoContentType): string {
  switch (contentType) {
    case "video/mp4":
      return "mp4";
    case "video/webm":
      return "webm";
    case "video/quicktime":
      return "mov";
  }
}

export interface StoredObject {
  storageKey: string;
  contentType: AllowedVideoContentType;
  fileSizeBytes: number;
}

export interface Storage {
  put(
    jobId: string,
    bytes: Uint8Array,
    contentType: AllowedVideoContentType,
  ): Promise<StoredObject>;
  read(storageKey: string): Promise<Uint8Array | null>;
  deleteByJobId(jobId: string): Promise<void>;
  exists(storageKey: string): Promise<boolean>;
  getServingUrl(jobId: string, download?: boolean): string;
}
