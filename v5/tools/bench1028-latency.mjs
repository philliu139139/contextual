// Align latency samples from /workspace/p0-dev/logs/bench-1028/REPORT.json (2026-10-28).
// Serial median 23.49s max 58.31s; conc3 median 11.43s; conc6 median 10.98s.
// Product ALIGN_MAX_INFLIGHT=2 → concurrent-ish samples are the right default.

export const BENCH1028_ALIGN_SERIAL_MS = [5420, 32340, 58310, 9160, 19680, 27310];
export const BENCH1028_ALIGN_CONC3_MS = [13390, 14810, 6730, 25200, 9390, 9460];
export const BENCH1028_ALIGN_CONC6_MS = [11470, 10480, 10060, 9740, 24190, 14610];

/** Median of conc3 — typical wall time under ALIGN_MAX_INFLIGHT=2. */
export const BENCH1028_ALIGN_MEDIAN_CONC_MS = 11430;

/** Occasional serial-class long (bench max). */
export const BENCH1028_ALIGN_OCCASIONAL_LONG_MS = 58310;

/** Ids that never settle once they reach align (opt-in via stallIds). */
export const BENCH1028_STALL_IDS = new Set([5, 12, 20]);

/**
 * Bench-1028 distribution for mock aligns.
 * Weighted toward observed conc samples in the 5–15s band (so 4006809 holdAlign
 * reproduces the real-Chrome cold ~53/144 class), with occasional ~32–58s longs.
 * Pass stallIds (e.g. BENCH1028_STALL_IDS) for never-settle.
 */
export function bench1028AlignMs(id, { stallIds = null } = {}) {
  if (stallIds && stallIds.has(id)) return Infinity;
  // Fast band from bench (serial 5.42 / 9.16 + conc shorts) — majority.
  const fast = [5420, 6730, 9160, 9390, 9460, 9740, 10060, 10480, 11470];
  // Occasional long tail from bench serial/conc maxes.
  const slow = [25200, 32340, 58310, 24190, 27310, 19680];
  // ~1 in 8 draws a slow sample; rest fast → mean ≈ 11–14s with 58s spikes.
  if (id % 8 === 7) return slow[(id >> 3) % slow.length];
  return fast[id % fast.length];
}

export function isAlignStall(ms) {
  return !Number.isFinite(ms) || ms >= 1e9;
}

/**
 * Serial-heavy mix (median ~23s, max ~58s) for +5min catch-up gates:
 * old holdAlign must still leave untranslated paragraphs after 5 min.
 */
export function bench1028AlignMsSerialHeavy(id, { stallIds = null } = {}) {
  if (stallIds && stallIds.has(id)) return Infinity;
  const serial = BENCH1028_ALIGN_SERIAL_MS;
  const conc = BENCH1028_ALIGN_CONC3_MS;
  // 5 of 6 draws from serial; 1 from conc — mean well above 20s.
  if (id % 6 === 0) return conc[id % conc.length];
  return serial[id % serial.length];
}
