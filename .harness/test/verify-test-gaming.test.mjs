// The gate must recognise Vitest/Playwright assertions and still catch tests that check nothing.
// Run: node --test .harness/test/
import assert from 'node:assert/strict';
import test from 'node:test';
import { detectGaming } from '../scripts/audits/verify-test-gaming.mjs';

const rules = (body) => detectGaming(`it('x', async () => {\n${body}\n});`).findings.map((f) => f.rule);

for (const body of [
  'expect(a(1)).toBe(2);',
  'expect(a).not.toBe(2);',
  'await expect(a()).rejects.toThrow(/x/);',
  'expect.soft(a, `why`).toEqual([]);',
  'assert.equal(a, 2);',
])
  test(`accepts: ${body}`, () => assert.deepEqual(rules(body), []));

for (const [body, rule] of [
  ['run();', 'no-assert'],
  ['expect(a);', 'no-assert'],
  ["log('expect(a).toBe(1)');", 'no-assert'],
  ['expect(true).toBe(true);', 'tautology'],
  ['expect(1).toBeTruthy();', 'tautology'],
  ['assert.ok(true);', 'tautology'],
])
  test(`rejects: ${body}`, () => assert.deepEqual(rules(body), [rule]));
