/**
 * Run an async function over a list of items with a bounded concurrency limit,
 * preserving result order. Useful for parallelizing IO-bound work (ffmpeg cuts,
 * API uploads) without overwhelming disk/network.
 */
export async function mapWithConcurrency<T, R>(
  items: T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  let firstError: unknown = null;

  const worker = async () => {
    while (nextIndex < items.length && !firstError) {
      const index = nextIndex++;
      try {
        results[index] = await fn(items[index], index);
      } catch (err) {
        firstError = err;
        throw err;
      }
    }
  };

  await Promise.all(
    new Array(Math.max(1, Math.min(limit, items.length))).fill(0).map(worker)
  );

  if (firstError) throw firstError;
  return results;
}