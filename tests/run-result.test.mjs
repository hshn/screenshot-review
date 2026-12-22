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

const parsed = name => JSON.parse(fixture(name));
const failingSpec = name => parsed(name).suites[0].specs.find(spec => spec.tests[0].status === 'unexpected');
const failedResult = name => failingSpec(name).tests[0].results[0];

// A report whose single unexpected test is retried, each attempt failing with the
// first result of the named fixture.
const retriedWith = (...names) => {
  const report = parsed('retries');
  const test = report.suites[0].specs.find(spec => spec.title === 'ok').tests[0];
  test.results = names.map((name, retry) => ({ ...failedResult(name), retry }));
  return JSON.stringify(report);
};

describe('classify', () => {
  it('is pass when the command exits 0', () => {
    assert.equal(classify(0, fixture('pass')), 'pass');
  });

  it('is pass when the command exits 0 without a report', () => {
    assert.equal(classify(0, undefined), 'pass');
  });

  for (const name of ['mismatch', 'no-baseline', 'size-mismatch', 'size-and-pixel-mismatch', 'locator', 'retries']) {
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

  // These fail with the same first line as a real comparison failure.
  for (const [name, what] of [
    ['locator-missing', 'the element never appears'],
    ['locator-missing-no-baseline', 'the element never appears and there is no baseline'],
    ['unstable', 'the page never holds still'],
    ['unstable-size', 'the page never settles on a size'],
    ['unstable-no-baseline', 'the page never holds still and there is no baseline'],
  ]) {
    it(`is error when a screenshot times out because ${what}`, () => {
      assert.equal(classify(1, fixture(name)), 'error');
    });
  }

  // The same reports with every "Timeout Nms exceeded" line removed, as a later Playwright
  // might word it: what is left still states no comparison outcome in its header.
  for (const name of ['locator-missing', 'unstable', 'unstable-size']) {
    it(`is error for ${name} even when the timeout is not worded as today`, () => {
      const report = parsed(name);
      const error = report.suites[0].specs[0].tests[0].results[0].errors[0];
      error.message = error.message
        .split('\n')
        .filter(line => !/Timeout \d+ms exceeded/.test(line))
        .join('\n');

      assert.equal(classify(1, JSON.stringify(report)), 'error');
    });
  }

  it('is error when a test has a real screenshot change and a screenshot that timed out', () => {
    assert.equal(classify(1, fixture('mismatch-and-locator-missing')), 'error');
  });

  it('is error when a screenshot failure leaves no actual image', () => {
    assert.equal(classify(1, mismatchWithResult({ attachments: [] })), 'error');
  });

  it('is error when a screenshot difference is reported together with a timeout', () => {
    const report = parsed('mismatch');
    const error = report.suites[0].specs.find(spec => spec.title === 'ok').tests[0].results[0].errors[0];
    error.message = error.message.replace('\n\n  Snapshot: p.png', '\n  Timeout 5000ms exceeded.\n\n  Snapshot: p.png');

    assert.equal(classify(1, JSON.stringify(report)), 'error');
  });

  it('is error when one test fails a screenshot and another fails anything else', () => {
    for (const other of ['to-have-text', 'timeout']) {
      for (const order of [
        ['mismatch', other],
        [other, 'mismatch'],
      ]) {
        const report = parsed('mismatch');
        report.suites[0].specs = order.map(failingSpec);

        assert.equal(classify(1, JSON.stringify(report)), 'error', order.join(' then '));
      }
    }
  });

  it('is error when retries of one test fail differently', () => {
    assert.equal(classify(1, retriedWith('mismatch', 'to-have-text')), 'error');
    assert.equal(classify(1, retriedWith('to-have-text', 'mismatch')), 'error');
  });

  it('is error when a test inside a describe fails anything other than a screenshot', () => {
    const report = parsed('mismatch');
    report.suites[0].suites = [{ title: 'group', specs: [failingSpec('to-have-text')], suites: [] }];

    assert.equal(classify(1, JSON.stringify(report)), 'error');
  });

  it('is error for a missing snapshot that is not a png', () => {
    const report = parsed('no-baseline');
    const error = report.suites[0].specs.find(spec => spec.title === 'ok').tests[0].results[0].errors[0];
    error.message = error.message.replace('/work/base/p.png', '/work/base/p.txt');

    assert.equal(classify(1, JSON.stringify(report)), 'error');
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
