import test from 'node:test';
import assert from 'node:assert/strict';
import * as constants from '../../app/js/core/constants.js';

test('常量导出与规格第 2 节的完整列表一致', () => {
  assert.deepEqual({ ...constants }, {
    FIELD_W: 1200, FIELD_H: 840,
    RING_R: 70, BALL_R_START: 14, BALL_R_END: 58,
    APPROACH_DIST: 380, APPROACH_BOW: 22,
    HIT_R: 115, HOLD_KEEP_R: 160, SLIDE_KEEP_R: 160,
    SLIDE_PROGRESS_TOL: 0.5, SLIDE_END_R: 40,
    WINDOW_GOLD_MS: 40, WINDOW_PERFECT_MS: 80, WINDOW_GREAT_MS: 140,
    SETTLE_MS: 50, TICK_EARLY_MS: 120,
    LEAD_IN_SEC: 2, FEVER_THRESHOLD: 250, FEVER_DURATION_SEC: 20,
  });
});
