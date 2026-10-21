/**
 * Ebbinghaus review scheduling logic and constants.
 * DEV-PLAN M3 / PRD 3.2 P0
 */
export const REVIEW_INTERVALS_MS = [
  5 * 60 * 1000,       // stage 0: 5 min
  30 * 60 * 1000,      // stage 1: 30 min
  12 * 60 * 60 * 1000, // stage 2: 12 hours
  24 * 60 * 60 * 1000, // stage 3: 1 day
  2 * 24 * 60 * 60 * 1000,  // stage 4: 2 days
  4 * 24 * 60 * 60 * 1000,  // stage 5: 4 days
  7 * 24 * 60 * 60 * 1000,  // stage 6: 7 days
  15 * 24 * 60 * 60 * 1000, // stage 7: 15 days
];

export type Grade = 'forgot' | 'fuzzy' | 'remembered';

export interface ScheduleResult {
  reviewStage: number;
  nextReviewAt: number;
  lapses?: number;
  mastered?: boolean;
}

/**
 * Schedule a brand new word entry.
 */
export function scheduleOnAdd(now: number): ScheduleResult {
  return {
    reviewStage: 0,
    nextReviewAt: now + REVIEW_INTERVALS_MS[0],
    lapses: 0,
    mastered: false,
  };
}

/**
 * Apply grade to current entry state and return new reviewStage, nextReviewAt, lapses, mastered.
 */
export function applyGrade(
  state: { reviewStage: number; lapses?: number; mastered?: boolean },
  grade: Grade,
  now: number
): { reviewStage: number; nextReviewAt: number; lapses: number; mastered: boolean } {
  let stage = typeof state.reviewStage === 'number' ? state.reviewStage : 0;
  let lapses = typeof state.lapses === 'number' ? state.lapses : 0;
  let mastered = !!state.mastered;

  if (grade === 'forgot') {
    stage = 0;
    lapses += 1;
    mastered = false;
  } else if (grade === 'fuzzy') {
    stage = Math.max(0, stage);
    if (stage >= REVIEW_INTERVALS_MS.length) {
      stage = REVIEW_INTERVALS_MS.length - 1;
    }
  } else if (grade === 'remembered') {
    if (stage >= REVIEW_INTERVALS_MS.length - 1) {
      stage = REVIEW_INTERVALS_MS.length - 1;
      mastered = true;
    } else {
      stage += 1; // mastered only after a further 'remembered' at the final (15-day) stage
    }
  }

  const interval = REVIEW_INTERVALS_MS[stage] || REVIEW_INTERVALS_MS[REVIEW_INTERVALS_MS.length - 1];
  const nextReviewAt = now + interval;

  return {
    reviewStage: stage,
    nextReviewAt,
    lapses,
    mastered,
  };
}

/**
 * Calculate proficiency percentage (0..100) based on review stage and mastered status.
 */
export function proficiency(state: { reviewStage: number; mastered?: boolean }): number {
  if (state.mastered) return 100;
  const stage = Math.max(0, Math.min(state.reviewStage, REVIEW_INTERVALS_MS.length - 1));
  return Math.round((stage / (REVIEW_INTERVALS_MS.length - 1)) * 100);
}

/**
 * Check if a word entry is due for review at given `now` timestamp.
 */
export function isDue(entry: { deletedAt?: number | null; paused?: boolean; nextReviewAt?: number | null }, now: number): boolean {
  if (entry.deletedAt !== null && entry.deletedAt !== undefined) return false;
  if (entry.paused) return false;
  if (entry.nextReviewAt === null || entry.nextReviewAt === undefined) return false;
  return entry.nextReviewAt <= now;
}
