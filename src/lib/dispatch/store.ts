import "server-only";

import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { EmergencyRequestRecord } from "@/lib/patient/types";
import { emptyDispatchStore, ensureDrivers, expireOffers, type DispatchStore } from "./engine";

/**
 * Shared dispatch store (server only).
 *
 * One durable JSON file holds both the patient emergency records and the demo
 * driver records, so the patient page and the driver portal always read and
 * write the same emergency state. Data lives in the OS temp directory, never
 * in the repository, and is pruned after 24 hours.
 */

const STORE_FILE = path.join(os.tmpdir(), "golden-hour-dispatch.json");
const MAX_AGE_MS = 24 * 60 * 60 * 1000;
const MAX_REQUESTS = 200;

const globalStore = globalThis as unknown as {
  __ghDispatchStore?: DispatchStore;
  __ghDispatchStoreLoad?: Promise<DispatchStore>;
  __ghDispatchQueue?: Promise<unknown>;
};

async function loadStore(): Promise<DispatchStore> {
  if (globalStore.__ghDispatchStore) return globalStore.__ghDispatchStore;
  if (!globalStore.__ghDispatchStoreLoad) {
    globalStore.__ghDispatchStoreLoad = (async () => {
      try {
        const raw = await fs.readFile(STORE_FILE, "utf8");
        const parsed = JSON.parse(raw) as Partial<DispatchStore>;
        if (parsed && typeof parsed === "object" && parsed.requests && parsed.drivers) {
          return { seq: typeof parsed.seq === "number" ? parsed.seq : 1000, requests: parsed.requests, drivers: parsed.drivers };
        }
      } catch {
        // First run or unreadable file: start empty.
      }
      return emptyDispatchStore();
    })();
  }
  const loaded = await globalStore.__ghDispatchStoreLoad;
  globalStore.__ghDispatchStore = loaded;
  return loaded;
}

function prune(store: DispatchStore, now: number) {
  const entries = Object.values(store.requests);
  const fresh = entries.filter((r) => now - r.createdAt < MAX_AGE_MS);
  if (fresh.length !== entries.length) {
    store.requests = Object.fromEntries(fresh.map((r) => [r.id, r]));
  }
  const sorted = Object.values(store.requests).sort((a, b) => a.createdAt - b.createdAt);
  if (sorted.length > MAX_REQUESTS) {
    for (const old of sorted.slice(0, sorted.length - MAX_REQUESTS)) delete store.requests[old.id];
  }
}

async function persist(store: DispatchStore, now: number) {
  try {
    prune(store, now);
    await fs.writeFile(STORE_FILE, JSON.stringify(store), "utf8");
  } catch {
    // Persistence is best-effort; the in-memory store keeps working.
  }
}

/**
 * Serializes all store mutations through a promise queue so concurrent
 * requests (multi-device) cannot race on the shared in-memory store.
 */
export async function withStoreLock<T>(fn: () => Promise<T>): Promise<T> {
  const previous = globalStore.__ghDispatchQueue ?? Promise.resolve();
  let resolveLock: (value: unknown) => void;
  const lock = new Promise((resolve) => {
    resolveLock = resolve;
  });
  globalStore.__ghDispatchQueue = lock;
  try {
    await previous;
    return await fn();
  } finally {
    resolveLock!(undefined);
  }
}

/**
 * Runs a mutation/read against the shared store. Drivers are ensured and
 * expired offers are reassigned before `fn` runs. Results persist to disk.
 * All calls are serialized through withStoreLock.
 */
export async function withDispatchStore<T>(
  fn: (store: DispatchStore, now: number) => T | Promise<T>,
): Promise<T> {
  return withStoreLock(async () => {
    const store = await loadStore();
    const now = Date.now();
    ensureDrivers(store, now);
    expireOffers(store, now);
    const result = await fn(store, now);
    await persist(store, now);
    return result;
  });
}

/** Read-only-style access that still refreshes drivers/offers; for GET handlers. */
export async function readDispatchStore<T>(fn: (store: DispatchStore, now: number) => T): Promise<T> {
  return withDispatchStore(fn);
}

export function isLiveRecord(record: EmergencyRequestRecord): boolean {
  return Boolean(record.live);
}

/* --------------------- compatibility request helpers -------------------- */

export async function getRequestRecord(id: string): Promise<EmergencyRequestRecord | null> {
  if (!/^req_[a-z0-9_]+$/.test(id)) return null;
  return withDispatchStore(async (store, now) => {
    ensureDrivers(store, now);
    expireOffers(store, now);
    return store.requests[id] ?? null;
  });
}

export async function listRequestRecords(clientId: string): Promise<EmergencyRequestRecord[]> {
  if (!clientId) return [];
  return withDispatchStore(async (store, now) => {
    ensureDrivers(store, now);
    return Object.values(store.requests)
      .filter((r) => r.clientId === clientId)
      .sort((a, b) => b.createdAt - a.createdAt)
      .slice(0, 20);
  });
}

export { persist as persistDispatchStore };
