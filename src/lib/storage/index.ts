import { getEnv } from "@/lib/env";
import { LocalDiskStorage } from "@/lib/storage/local";
import type { Storage } from "@/lib/storage/types";

let cachedStorage: Storage | null = null;

export function getStorage(): Storage {
  if (cachedStorage) {
    return cachedStorage;
  }
  const env = getEnv();
  switch (env.STORAGE_DRIVER) {
    case "local":
      cachedStorage = new LocalDiskStorage(env.STORAGE_LOCAL_DIR);
      return cachedStorage;
  }
}

export function resetStorageForTests(): void {
  cachedStorage = null;
}

export * from "@/lib/storage/types";
