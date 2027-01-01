/**
 * Deterministic seeded PRNG utilities (FNV-1a 32-bit hash + Mulberry32).
 * Zero non-deterministic RNG anywhere in ANTEMYTH // DATUM.
 */

export function fnv1a32(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function formatSeedHex(seed: number): string {
  return `#${(seed >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;
}

export function createSeededRng(canonicalKey: string): {
  seed: number;
  seedHex: string;
  next: () => number;
} {
  const seed = fnv1a32(canonicalKey);
  return {
    seed,
    seedHex: formatSeedHex(seed),
    next: mulberry32(seed),
  };
}

/**
 * Deterministic triangular distribution sampler on [min, max] with mode in [min, max].
 */
export function sampleTriangular(
  rng: () => number,
  min: number,
  mode: number,
  max: number,
): number {
  if (max <= min) return min;
  const clampedMode = Math.min(Math.max(mode, min), max);
  const u = rng();
  const fc = (clampedMode - min) / (max - min);
  if (u < fc) {
    return min + Math.sqrt(u * (max - min) * (clampedMode - min));
  }
  return max - Math.sqrt((1 - u) * (max - min) * (max - clampedMode));
}

/**
 * Deterministic Box-Muller standard normal sampler with mean & stdDev.
 */
export function sampleNormal(
  rng: () => number,
  mean: number,
  stdDev: number,
): number {
  const u1 = Math.max(1e-12, rng());
  const u2 = rng();
  const z0 = Math.sqrt(-2 * Math.log(u1)) * Math.cos(2 * Math.PI * u2);
  return mean + z0 * stdDev;
}

/**
 * Deterministic log-normal sampler parameterized by median and log-sigma.
 */
export function sampleLogNormal(
  rng: () => number,
  median: number,
  sigma: number,
): number {
  if (median <= 0) return 0;
  return median * Math.exp(sampleNormal(rng, 0, sigma));
}

/**
 * Deterministic linear-interpolated percentile (p in [0, 1]) on an already-sorted numeric array/typed array.
 */
export function percentileSorted(sorted: ArrayLike<number>, p: number): number {
  if (sorted.length === 0) return 0;
  const clampedP = Math.min(1, Math.max(0, p));
  const idx = clampedP * (sorted.length - 1);
  const lo = Math.floor(idx);
  const hi = Math.ceil(idx);
  const loVal = sorted[lo] ?? 0;
  const hiVal = sorted[hi] ?? loVal;
  if (lo === hi) return loVal;
  return loVal + (hiVal - loVal) * (idx - lo);
}

/**
 * Deterministic linear-interpolated percentile (p in [0, 1]) on a numeric array.
 */
export function percentile(values: readonly number[], p: number): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  return percentileSorted(sorted, p);
}

/**
 * Zero-ICU deterministic integer formatter with US thousands commas.
 * Avoids ~8-15 ms cold-start Intl/ICU initialization overhead in engine hot paths.
 */
export function formatIntCommas(value: number): string {
  const n = Math.round(value);
  if (!Number.isFinite(n)) return String(n);
  const neg = n < 0;
  const s = String(neg ? -n : n);
  if (s.length <= 3) return neg ? `-${s}` : s;
  let out = '';
  const rem = s.length % 3;
  if (rem > 0) out = s.slice(0, rem);
  for (let i = rem; i < s.length; i += 3) {
    if (out.length > 0) out += ',';
    out += s.slice(i, i + 3);
  }
  return neg ? `-${out}` : out;
}
