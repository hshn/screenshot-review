import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { classify } from '../scripts/run-result.mjs';

// Each fixture is a real Playwright 1.64.1 JSON report trimmed to the fields the classifier
// reads, with absolute paths replaced by /work/... The ANSI escapes in the messages are
// kept: Playwright writes them even with NO_COLOR set.
const fixtures = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'json-report');
const fixture = name => readFileSync(join(fixtures, `${name}.json`), 'utf8');

// The mismatch fixture with its single failing result replaced, for result shapes that are
// hard to produce from a real run with a screenshot error still attached.
const mismatchWithResult = patch => {
  const report = JSON.parse(fixture('mismatch'));
  const test = report.suites[0].specs.find(spec => spec.title === 'ok').tests[0];
  test.results = test.results.map(result => ({ ...result, ...patch }));
  return JSON.stringify(report);
};

describe('classify', () => {
  it('is pass when the command exits 0', () => {
    assert.equal(classify(0, fixture('pass')), 'pass');
  });

  it('is pass when the command exits 0 without a report', () => {
    assert.equal(classify(0, undefined), 'pass');
  });

  for (const name of ['mismatch', 'no-baseline', 'size-mismatch', 'locator', 'retries']) {
    it(`is diff when every failure is a screenshot change (${name})`, () => {
      assert.equal(classify(1, fixture(name)), 'diff');
    });
  }

  for (const name of ['to-have-text', 'timeout', 'text-snapshot', 'global-setup']) {
    it(`is error for a failure that is not a screenshot change (${name})`, () => {
      assert.equal(classify(1, fixture(name)), 'error');
    });
  }

  it('is error when a test fails a screenshot and an ordinary assertion', () => {
    assert.equal(classify(1, fixture('mixed')), 'error');
  });

  it('is error when a test expected to fail passes', () => {
    assert.equal(classify(1, fixture('unexpected-pass')), 'error');
  });

  it('is error when the run stopped early, even after only screenshot failures', () => {
    assert.equal(classify(1, fixture('max-failures')), 'error');
  });

  it('is error when the command fails without writing a report', () => {
    assert.equal(classify(1, undefined), 'error');
  });

  it('is error when the report is not JSON', () => {
    assert.equal(classify(1, 'not json'), 'error');
  });

  it('is error when the command fails but no test did', () => {
    assert.equal(classify(1, fixture('pass')), 'error');
  });

  it('is error when a test timed out, even if its only error is a screenshot error', () => {
    assert.equal(classify(1, mismatchWithResult({ status: 'timedOut' })), 'error');
  });

  it('is error when an unexpected test has a passing result', () => {
    assert.equal(classify(1, mismatchWithResult({ status: 'passed', errors: [] })), 'error');
  });

  it('is error when a failed result carries no error', () => {
    assert.equal(classify(1, mismatchWithResult({ status: 'failed', errors: [] })), 'error');
  });
});
