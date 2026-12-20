import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const json = readFileSync(new URL('../fixtures/chart_small.json', import.meta.url), 'utf8');

/** @returns {object} 可在单个测试中独立修改的小谱面。 */
export function fixture() {
  return JSON.parse(json);
}

/**
 * @param {number} actual 实际值。
 * @param {number} expected 期望值。
 * @returns {void} 两数之差超过容差时抛出断言错误。
 */
export function close(actual, expected) {
  assert.ok(Math.abs(actual - expected) <= 1e-6, `实际值 ${actual}，期望值 ${expected}`);
}
