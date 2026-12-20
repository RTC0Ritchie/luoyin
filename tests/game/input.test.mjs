import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldTransform } from '../../app/js/game/input.js';

for (const [args, scale, left, top] of [
  [[1200, 840], 1, 0, 0],
  [[1180, 820, 48], 772 / 840, (1180 - 1200 * 772 / 840) / 2, 48],
  [[1200, 1000, 40], 1, 0, 100],
  [[2400, 840, 0], 1, 600, 0],
]) {
  test(`fieldTransform(${args.join(', ')}) 在可用区域内等比居中`, () => {
    const actual = fieldTransform(...args);
    for (const [key, expected] of Object.entries({ scale, left, top })) {
      assert.ok(Math.abs(actual[key] - expected) <= 1e-6, `${key} 期望 ${expected}，实际 ${actual[key]}`);
    }
  });
}
