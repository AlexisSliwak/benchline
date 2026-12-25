/** A mean as a multiple of the baseline mean, for display with two decimals.
 *  Only equal means read 1.00. A near tie gets a bound that keeps its direction. */
export function relativeTime(mean: number, baseline: number) {
  const ratio = mean / baseline
  // A zero baseline has no multiples, and a tiny one can overflow.
  if (!baseline || !Number.isFinite(ratio)) return undefined
  if (ratio > 1 && ratio < 1.005) return { bound:'<', ratio:1.01 }
  if (ratio < 1 && ratio >= .995) return { bound:'>', ratio:.99 }
  return { bound:'', ratio }
}
