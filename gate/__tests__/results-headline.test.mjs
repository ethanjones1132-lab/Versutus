import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { readAnswer } from '../core/results/headline.mjs';

const cases = JSON.parse(readFileSync(new URL('./fixtures/headline-cases.json', import.meta.url), 'utf8'));

for (const { name, answer, want } of cases) {
  test(name, () => {
    assert.deepEqual(readAnswer(answer), want);
  });
}
