/** Exact two-sided rank-sum permutation test, including averaged tied ranks. */
export function rankSumP(before: number[], after: number[]): number {
  if (!before.length || !after.length)
    throw new Error("Both samples are required");
  const values = [...before, ...after];
  if (values.some((value) => !Number.isFinite(value)))
    throw new Error("Samples must be finite");
  const sorted = values
    .map((value, index) => ({ value, index }))
    .sort((a, b) => a.value - b.value);
  const ranks = new Array<number>(values.length);
  for (let i = 0; i < sorted.length;) {
    let end = i + 1;
    while (end < sorted.length && sorted[end]?.value === sorted[i]?.value)
      end++;
    for (let j = i; j < end; j++) ranks[sorted[j]!.index] = (i + 1 + end) / 2;
    i = end;
  }
  const expected = (after.length * (values.length + 1)) / 2;
  const observed = Math.abs(
    ranks.slice(before.length).reduce((sum, rank) => sum + rank, 0) - expected,
  );
  let extreme = 0,
    permutations = 0;
  function enumerate(start: number, left: number, sum: number) {
    if (left === 0) {
      permutations++;
      if (Math.abs(sum - expected) >= observed - 1e-9) extreme++;
      return;
    }
    for (let i = start; i <= ranks.length - left; i++)
      enumerate(i + 1, left - 1, sum + ranks[i]!);
  }
  enumerate(0, after.length, 0);
  return extreme / permutations;
}
