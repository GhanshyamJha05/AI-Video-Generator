import { constants } from "node:fs";
import { access, mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  type AllowedVideoContentType,
  extensionForContentType,
  type Storage,
  type StoredObject,
} from "@/lib/storage/types";

const SAFE_JOB_ID_REGEX = /^[a-zA-Z0-9_-]{4,64}$/;
const SAFE_STORAGE_KEY_REGEX = /^[a-zA-Z0-9_-]{4,64}\.(mp4|webm|mov)$/;

export class LocalDiskStorage implements Storage {
  private readonly baseDir: string;

  constructor(baseDir: string) {
    this.baseDir = path.resolve(baseDir);
  }

  private assertSafeJobId(jobId: string): void {
    if (!SAFE_JOB_ID_REGEX.test(jobId)) {
      throw new Error(`Invalid jobId for storage: ${jobId}`);
    }
  }

  private assertSafeStorageKey(storageKey: string): void {
    if (!SAFE_STORAGE_KEY_REGEX.test(storageKey)) {
      throw new Error(`Invalid storageKey: ${storageKey}`);
    }
  }

  private resolveSafePath(filename: string): string {
    const resolved = path.resolve(this.baseDir, filename);
    const relative = path.relative(this.baseDir, resolved);
    if (relative.startsWith("..") || path.isAbsolute(relative)) {
      throw new Error("Path traversal detected in storage");
    }
    return resolved;
  }

  async put(
    jobId: string,
    bytes: Uint8Array,
    contentType: AllowedVideoContentType,
  ): Promise<StoredObject> {
    this.assertSafeJobId(jobId);
    await mkdir(this.baseDir, { recursive: true });

    const ext = extensionForContentType(contentType);
    const storageKey = `${jobId}.${ext}`;
    const targetPath = this.resolveSafePath(storageKey);
    const tempPath = this.resolveSafePath(`${storageKey}.tmp-${Date.now()}`);

    await writeFile(tempPath, bytes);
    await rename(tempPath, targetPath);

    return {
      storageKey,
      contentType,
      fileSizeBytes: bytes.byteLength,
    };
  }

  async read(storageKey: string): Promise<Uint8Array | null> {
    this.assertSafeStorageKey(storageKey);
    const targetPath = this.resolveSafePath(storageKey);
    try {
      const buf = await readFile(targetPath);
      return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === "ENOENT") {
        return null;
      }
      throw err;
    }
  }

  async deleteByJobId(jobId: string): Promise<void> {
    this.assertSafeJobId(jobId);
    const extensions = ["mp4", "webm", "mov"];
    await Promise.all(
      extensions.map(async (ext) => {
        const targetPath = this.resolveSafePath(`${jobId}.${ext}`);
        try {
          await unlink(targetPath);
        } catch (err) {
          if ((err as NodeJS.ErrnoException).code !== "ENOENT") {
            throw err;
          }
        }
      }),
    );
  }

  async exists(storageKey: string): Promise<boolean> {
    this.assertSafeStorageKey(storageKey);
    const targetPath = this.resolveSafePath(storageKey);
    try {
      await access(targetPath, constants.F_OK);
      return true;
    } catch {
      return false;
    }
  }

  getServingUrl(jobId: string, download = false): string {
    this.assertSafeJobId(jobId);
    return download
      ? `/api/jobs/${jobId}/video?download=1`
      : `/api/jobs/${jobId}/video`;
  }
}
