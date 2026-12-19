/** Bound guest work across nodes and settle active tasks before reporting failure. */
export async function forEachConcurrent<T>(
  items: readonly T[],
  limit: number,
  action: (item: T) => Promise<void>,
): Promise<void> {
  if (!Number.isInteger(limit) || limit < 1)
    throw new Error("Concurrency must be a positive integer");
  const remaining = items.values();
  let failed = false;
  let failure: unknown;
  async function worker() {
    while (!failed) {
      const entry = remaining.next();
      if (entry.done) return;
      try {
        await action(entry.value);
      } catch (error) {
        failed = true;
        failure = error;
      }
    }
  }
  await Promise.all(
    Array.from({ length: Math.min(limit, items.length) }, worker),
  );
  if (failed) throw failure;
}
