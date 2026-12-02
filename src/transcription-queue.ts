import type { PersistedFileJob } from "./settings";
import { t } from "./i18n";

const NON_TERMINAL = new Set<PersistedFileJob["status"]>([
  "queued",
  "preparing",
  "transcribing",
  "retry-wait",
]);
const RETRY_DELAYS_MS = [1_500, 5_000] as const;

export interface FileJobRunResult {
  outputPath?: string;
}

export interface TranscriptionQueueDependencies {
  run: (job: PersistedFileJob) => Promise<FileJobRunResult>;
  persist: (jobs: PersistedFileJob[]) => Promise<void>;
  now?: () => number;
  delay?: (milliseconds: number) => Promise<void>;
  createId?: (sourcePath: string) => string;
  onChange?: (jobs: PersistedFileJob[]) => void;
}

function cloneJob(job: PersistedFileJob): PersistedFileJob {
  return { ...job };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isRetryable(error: unknown): boolean {
  return Boolean(
    error
    && typeof error === "object"
    && "retryable" in error
    && (error as { retryable?: unknown }).retryable === true,
  );
}

export function recoverInterruptedJobs(
  jobs: PersistedFileJob[],
  now: number,
): PersistedFileJob[] {
  return jobs.map((job) => {
    if (
      job.status !== "preparing"
      && job.status !== "transcribing"
      && job.status !== "retry-wait"
    ) {
      return cloneJob(job);
    }
    const recovered = cloneJob(job);
    recovered.status = "queued";
    recovered.updatedAt = now;
    delete recovered.nextAttemptAt;
    return recovered;
  });
}

export function pruneFileJobs(
  jobs: PersistedFileJob[],
): PersistedFileJob[] {
  const newest = [...jobs]
    .sort((left, right) => right.updatedAt - left.updatedAt)
    .slice(0, 100);
  const keepIds = new Set(newest.map((job) => job.id));
  for (const job of jobs) {
    if (job.status === "failed" || NON_TERMINAL.has(job.status)) {
      keepIds.add(job.id);
    }
  }
  return jobs.filter((job) => keepIds.has(job.id));
}

function defaultDelay(milliseconds: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, milliseconds);
  });
}

export class TranscriptionQueue {
  private storedJobs: PersistedFileJob[];
  private started = false;
  private recovered = false;
  // Set when the queue could not save a job's progress; cleared by the next successful save or start().
  private stalled = false;
  private drainPromise: Promise<void> | null = null;

  constructor(
    initialJobs: PersistedFileJob[],
    private readonly dependencies: TranscriptionQueueDependencies,
  ) {
    this.storedJobs = initialJobs.map(cloneJob);
  }

  jobs(): PersistedFileJob[] {
    return this.storedJobs.map(cloneJob);
  }

  async enqueue(
    sourcePath: string,
    targetPath?: string,
    memoId?: string,
  ): Promise<PersistedFileJob | null> {
    if (this.storedJobs.some((job) =>
      job.sourcePath === sourcePath && job.memoId === memoId && NON_TERMINAL.has(job.status)
    )) {
      return null;
    }
    const now = this.now();
    const entry: PersistedFileJob = {
      id: this.dependencies.createId?.(sourcePath)
        ?? `${now}-${Math.random().toString(36).slice(2, 10)}`,
      sourcePath,
      ...(targetPath ? { targetPath } : {}),
      ...(memoId ? { memoId } : {}),
      status: "queued",
      attempt: 0,
      createdAt: now,
      updatedAt: now,
    };
    this.storedJobs.push(entry);
    try {
      await this.commit();
    } catch (error) {
      this.storedJobs = this.storedJobs.filter((job) => job.id !== entry.id);
      throw error;
    }
    this.kick();
    return cloneJob(entry);
  }

  async start(): Promise<void> {
    this.started = true;
    this.stalled = false;
    if (!this.recovered) {
      this.recovered = true;
      const before = JSON.stringify(this.storedJobs);
      this.storedJobs = recoverInterruptedJobs(this.storedJobs, this.now());
      if (JSON.stringify(this.storedJobs) !== before) {
        await this.commit();
      }
    }
    this.kick();
  }

  async cacheMemoTranscript(id: string, text: string): Promise<void> {
    const job = this.storedJobs.find((entry) => entry.id === id);
    if (!job?.memoId) throw new Error(t("速记转写任务已不存在", "The memo transcription task no longer exists"));
    job.transcriptText = text;
    await this.commit();
  }

  stop(): void {
    this.started = false;
  }

  async whenIdle(): Promise<void> {
    this.kick();
    while (this.drainPromise) {
      await this.drainPromise;
    }
  }

  async retry(id: string): Promise<boolean> {
    const entry = this.storedJobs.find((job) => job.id === id);
    if (!entry || entry.status !== "failed") {
      return false;
    }
    entry.status = "queued";
    entry.attempt = 0;
    entry.updatedAt = this.now();
    delete entry.nextAttemptAt;
    delete entry.lastError;
    delete entry.outputPath;
    await this.commit();
    this.kick();
    return true;
  }

  async remove(id: string): Promise<boolean> {
    const entry = this.storedJobs.find((job) => job.id === id);
    // A queued job has not been picked up yet (drain marks the job it takes
    // as "preparing" synchronously), so it can be cancelled safely.
    if (
      !entry
      || (
        entry.status !== "completed"
        && entry.status !== "failed"
        && entry.status !== "queued"
      )
    ) {
      return false;
    }
    this.storedJobs = this.storedJobs.filter((job) => job.id !== id);
    await this.commit();
    return true;
  }

  private now(): number {
    return this.dependencies.now?.() ?? Date.now();
  }

  private kick(): void {
    if (!this.started || this.stalled || this.drainPromise) {
      return;
    }
    if (!this.storedJobs.some((job) => job.status === "queued")) {
      return;
    }
    this.drainPromise = this.drain().catch((error: unknown) => {
      console.error("Crisp ASR: transcription queue stopped", error);
    }).finally(() => {
      this.drainPromise = null;
      this.kick();
    });
  }

  private async drain(): Promise<void> {
    while (this.started) {
      const entry = this.storedJobs.find((job) => job.status === "queued");
      if (!entry) {
        return;
      }
      entry.status = "preparing";
      entry.attempt += 1;
      entry.updatedAt = this.now();
      delete entry.nextAttemptAt;
      if (!(await this.tryCommit())) {
        this.failUnsaved(entry);
        return;
      }

      entry.status = "transcribing";
      entry.updatedAt = this.now();
      if (!(await this.tryCommit())) {
        this.failUnsaved(entry);
        return;
      }
      let result: FileJobRunResult;
      try {
        result = await this.dependencies.run(cloneJob(entry));
      } catch (error) {
        entry.lastError = errorMessage(error);
        entry.updatedAt = this.now();
        if (isRetryable(error) && entry.attempt < 3) {
          const delayMs = RETRY_DELAYS_MS[entry.attempt - 1]
            ?? RETRY_DELAYS_MS[RETRY_DELAYS_MS.length - 1];
          entry.status = "retry-wait";
          entry.nextAttemptAt = this.now() + delayMs;
          await this.tryCommit();
          await (this.dependencies.delay ?? defaultDelay)(delayMs);
          if (!this.started) {
            return;
          }
          entry.status = "queued";
          entry.updatedAt = this.now();
          delete entry.nextAttemptAt;
          await this.tryCommit();
        } else {
          entry.status = "failed";
          delete entry.nextAttemptAt;
          await this.tryCommit();
        }
        continue;
      }
      // The output already exists, so a failed save of "completed" must not turn into a failed (re-runnable) job.
      entry.status = "completed";
      entry.updatedAt = this.now();
      delete entry.lastError;
      delete entry.nextAttemptAt;
      if (result.outputPath) {
        entry.outputPath = result.outputPath;
      } else {
        delete entry.outputPath;
      }
      await this.tryCommit();
    }
  }

  /** Nothing has run yet: park the job as failed so it can be retried or removed, and pause the queue. */
  private failUnsaved(entry: PersistedFileJob): void {
    entry.status = "failed";
    entry.lastError = t("转写队列保存失败，请重试", "Saving the transcription queue failed. Try again");
    entry.updatedAt = this.now();
    this.stalled = true;
    this.dependencies.onChange?.(this.jobs());
  }

  /**
   * Commits, but keeps (and still reports) the in-memory state when the save fails, so the next
   * successful save writes it; returns whether it was saved.
   */
  private async tryCommit(): Promise<boolean> {
    try {
      await this.commit();
      return true;
    } catch {
      this.dependencies.onChange?.(this.jobs());
      return false;
    }
  }

  private async commit(): Promise<void> {
    this.storedJobs = pruneFileJobs(this.storedJobs);
    const snapshot = this.jobs();
    await this.dependencies.persist(snapshot);
    this.stalled = false;
    this.dependencies.onChange?.(snapshot);
  }
}
