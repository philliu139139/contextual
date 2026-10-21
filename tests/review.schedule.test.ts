import { describe, it, expect } from 'vitest';
import { REVIEW_INTERVALS_MS, scheduleOnAdd, applyGrade, proficiency, isDue } from '../src/core/review/schedule';

describe('Review Schedule (Ebbinghaus)', () => {
  const now = 1700000000000; // Fixed UTC timestamp

  it('should schedule on add correctly', () => {
    const res = scheduleOnAdd(now);
    expect(res.reviewStage).toBe(0);
    expect(res.nextReviewAt).toBe(now + REVIEW_INTERVALS_MS[0]);
    expect(res.lapses).toBe(0);
    expect(res.mastered).toBe(false);
  });

  it('should progress stages correctly when remembered', () => {
    let state = { reviewStage: 0, lapses: 0, mastered: false };
    let currTime = now;

    for (let i = 0; i < REVIEW_INTERVALS_MS.length; i++) {
      const prevStage = state.reviewStage;
      const res = applyGrade(state, 'remembered', currTime);
      expect(res.reviewStage).toBe(Math.min(i + 1, REVIEW_INTERVALS_MS.length - 1));
      expect(res.nextReviewAt).toBe(currTime + REVIEW_INTERVALS_MS[res.reviewStage]);
      state = res;
      currTime += 1000;
    }

    // At stage 7, remembering should keep stage 7 and mark mastered = true
    expect(state.reviewStage).toBe(REVIEW_INTERVALS_MS.length - 1);
    expect(state.mastered).toBe(true);

    const resAgain = applyGrade(state, 'remembered', currTime);
    expect(resAgain.reviewStage).toBe(REVIEW_INTERVALS_MS.length - 1);
    expect(resAgain.mastered).toBe(true);
  });

  it('should reset stage to 0 and increment lapses when forgot', () => {
    let state = { reviewStage: 5, lapses: 1, mastered: false };
    const res = applyGrade(state, 'forgot', now);
    expect(res.reviewStage).toBe(0);
    expect(res.lapses).toBe(2);
    expect(res.mastered).toBe(false);
    expect(res.nextReviewAt).toBe(now + REVIEW_INTERVALS_MS[0]);
  });

  it('should keep stage same when fuzzy', () => {
    let state = { reviewStage: 3, lapses: 1, mastered: false };
    const res = applyGrade(state, 'fuzzy', now);
    expect(res.reviewStage).toBe(3);
    expect(res.lapses).toBe(1);
    expect(res.nextReviewAt).toBe(now + REVIEW_INTERVALS_MS[3]);
  });

  it('should calculate proficiency correctly', () => {
    expect(proficiency({ reviewStage: 0 })).toBe(0);
    expect(proficiency({ reviewStage: 7 })).toBe(100);
    expect(proficiency({ reviewStage: 3, mastered: true })).toBe(100);
  });

  it('should determine isDue correctly and be timezone-independent (UTC timestamp)', () => {
    const entryDue = { nextReviewAt: now - 100, deletedAt: null, paused: false };
    const entryFuture = { nextReviewAt: now + 100, deletedAt: null, paused: false };
    const entryPaused = { nextReviewAt: now - 100, deletedAt: null, paused: true };
    const entryDeleted = { nextReviewAt: now - 100, deletedAt: now, paused: false };

    expect(isDue(entryDue, now)).toBe(true);
    expect(isDue(entryFuture, now)).toBe(false);
    expect(isDue(entryPaused, now)).toBe(false);
    expect(isDue(entryDeleted, now)).toBe(false);
  });
});
