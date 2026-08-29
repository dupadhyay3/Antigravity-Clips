// ─────────────────────────────────────────────────────────────────────────────
// Centralized Job Log Store with Automatic Cleanup
// Fixes memory leak: auto-removes jobs after TTL, limits log size per job
// ─────────────────────────────────────────────────────────────────────────────

const MAX_LOGS_PER_JOB = 200;           // Cap log entries per job
const JOB_TTL_MS = 30 * 60 * 1000;      // 30 minutes — job logs expire
const CLEANUP_INTERVAL_MS = 5 * 60 * 1000; // Run cleanup every 5 minutes

interface JobLogEntry {
  logs: string[];
  createdAt: number;
  lastAccessed: number;
}

function getStore(): Record<string, JobLogEntry> {
  const g = global as any;
  if (!g.jobLogStore) {
    g.jobLogStore = {};
    // Start periodic cleanup (fires every 5 min, non-blocking)
    if (!g.jobLogStoreCleanupTimer) {
      g.jobLogStoreCleanupTimer = setInterval(cleanupOldJobs, CLEANUP_INTERVAL_MS);
      // Prevent Node from staying alive just for this timer
      if (g.jobLogStoreCleanupTimer.unref) {
        g.jobLogStoreCleanupTimer.unref();
      }
    }
  }
  return g.jobLogStore;
}

function cleanupOldJobs() {
  const store = getStore();
  const now = Date.now();
  const keys = Object.keys(store);

  for (const key of keys) {
    // Remove jobs not accessed within TTL
    if (now - store[key].lastAccessed > JOB_TTL_MS) {
      delete store[key];
    }
  }

  // Also cap if too many logs total (safety net)
  if (Object.keys(store).length > 500) {
    // Remove oldest entries
    const sorted = keys.sort(
      (a, b) => store[a].lastAccessed - store[b].lastAccessed
    );
    const toRemove = sorted.slice(0, keys.length - 250);
    for (const key of toRemove) {
      delete store[key];
    }
  }
}

/**
 * Add a log message to a job's log buffer.
 * Automatically prunes old logs (keeps only last MAX_LOGS_PER_JOB entries).
 * Auto-expires entire job after JOB_TTL_MS of inactivity.
 */
export function logJob(jobId: string, message: string) {
  const store = getStore();
  if (!store[jobId]) {
    store[jobId] = { logs: [], createdAt: Date.now(), lastAccessed: Date.now() };
  }

  const entry = store[jobId];
  entry.lastAccessed = Date.now();

  const timestamp = new Date().toLocaleTimeString();
  const formatted = `[${timestamp}] ${message}`;
  entry.logs.push(formatted);

  // Cap at max size — drop oldest half when exceeded
  if (entry.logs.length > MAX_LOGS_PER_JOB) {
    entry.logs = entry.logs.slice(-Math.floor(MAX_LOGS_PER_JOB / 2));
  }

  console.log(`[Job ${jobId}] ${message}`);
}

/**
 * Get all logs for a job. Marks the job as recently-accessed.
 * Returns empty array if job doesn't exist.
 */
export function getJobLogs(jobId: string): string[] {
  const store = getStore();
  const entry = store[jobId];
  if (!entry) {
    return [];
  }
  entry.lastAccessed = Date.now(); // Refresh TTL on access
  return entry.logs;
}

/**
 * Manually delete a job's logs (e.g., when job completes or errors out for good).
 */
export function clearJobLogs(jobId: string) {
  const store = getStore();
  if (store[jobId]) {
    delete store[jobId];
    console.log(`[LogStore] Cleared logs for job ${jobId}`);
  }
}

/**
 * Get all active job IDs (for debugging/admin purposes).
 */
export function getActiveJobs(): string[] {
  const store = getStore();
  return Object.keys(store);
}
