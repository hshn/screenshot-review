import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, dirname, join } from 'node:path';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const runScript = join(here, '../scripts/run.mjs');
const fixture = name => join(here, 'fixtures', 'json-report', `${name}.json`);
const report = 'test-results/screenshot-review.json';

// A docker stub on PATH that runs the command it was given (its last argument) on the host,
// in the working directory run.mjs mounts as /work, so a test drives the real run.mjs
// without a container.
function harness() {
  const root = mkdtempSync(join(tmpdir(), 'run-test-'));
  const bin = join(root, 'bin');
  const work = join(root, 'work');
  mkdirSync(bin);
  mkdirSync(join(work, 'test-results'), { recursive: true });
  const docker = join(bin, 'docker');
  writeFileSync(docker, '#!/bin/sh\nfor last; do :; done\nexec sh -c "$last"\n');
  chmodSync(docker, 0o755);
  const output = join(root, 'github-output');
  writeFileSync(output, '');
  return { bin, work, output };
}

const run = ({ bin, work, output }, args, { githubOutput = true } = {}) => {
  const env = { ...process.env, PATH: `${bin}${delimiter}${process.env.PATH}` };
  delete env.GITHUB_OUTPUT;
  if (githubOutput) {
    env.GITHUB_OUTPUT = output;
  }
  return spawnSync('node', [runScript, '--image', 'x', ...args], {
    cwd: work,
    env,
    encoding: 'utf8',
    timeout: 10_000,
  });
};

const failWith = name => `cp '${fixture(name)}' '${report}' && exit 1`;

describe('run.mjs --report', () => {
  it('succeeds and sets result=pass when the command passes', () => {
    const h = harness();

    const result = run(h, ['--command', 'exit 0', '--report', report]);

    assert.equal(result.status, 0);
    assert.equal(readFileSync(h.output, 'utf8'), 'result=pass\n');
  });

  it('succeeds and sets result=diff when only screenshots changed', () => {
    const h = harness();

    const result = run(h, ['--command', failWith('mismatch'), '--report', report]);

    assert.equal(result.status, 0);
    assert.equal(readFileSync(h.output, 'utf8'), 'result=diff\n');
  });

  it('fails and sets result=error when anything else failed', () => {
    const h = harness();

    const result = run(h, ['--command', failWith('to-have-text'), '--report', report]);

    assert.equal(result.status, 1);
    assert.equal(readFileSync(h.output, 'utf8'), 'result=error\n');
  });

  it('deletes a stale report before running', () => {
    const h = harness();
    copyFileSync(fixture('mismatch'), join(h.work, report));

    const result = run(h, ['--command', 'exit 1', '--report', report]);

    assert.equal(result.status, 1);
    assert.equal(readFileSync(h.output, 'utf8'), 'result=error\n');
    assert.match(result.stderr, /No Playwright JSON report at test-results\/screenshot-review\.json/);
  });

  it('passes the exit code through and sets no result without --report', () => {
    const h = harness();

    const result = run(h, ['--command', failWith('mismatch')]);

    assert.equal(result.status, 1);
    assert.equal(readFileSync(h.output, 'utf8'), '');
  });

  it('follows the result without GITHUB_OUTPUT', () => {
    const h = harness();

    const result = run(h, ['--command', failWith('mismatch'), '--report', report], { githubOutput: false });

    assert.equal(result.status, 0, result.stderr);
  });
});
