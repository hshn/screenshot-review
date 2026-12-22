// Classify a Playwright run as pass, diff or error from its exit code and its JSON report.
//
// Playwright exits 1 for every kind of failure, and its JSON report names no matcher: only
// the text of an error's message says a screenshot comparison failed, and even its first
// line is shared with a toHaveScreenshot that timed out — the element never appeared, or the
// page never held still long enough to capture. So diff is given only on positive
// identification: every failed attempt left an actual image, and every error states a
// comparison outcome — pixels or size that differ, or a missing .png baseline — with no
// timeout anywhere in it. Anything the classifier does not recognize, a new message wording
// after an upgrade included, is error, because a false diff lets the approval label pass a
// failure that is not visual, while a false error only leaves the job red.

const ANSI = /\x1b\[[0-9;]*m/g;

const COMPARISON_FAILED = /^Error: expect\((page|locator)\)\.toHaveScreenshot\(expected\) failed$/;
const NO_BASELINE = /^Error: A snapshot doesn't exist at .+\.png, writing actual\.$/;
// Anchored at the line start: the call log repeats every attempt's outcome as "  - <outcome>",
// including those of a screenshot that never held still, and must not count as one.
const COMPARISON_OUTCOMES = [
  /^\s*\d+ pixels \(ratio [\d.]+ of all image pixels\) are different\.$/,
  // The pixel count follows on the same line when the pixels differ too.
  /^\s*Expected an image \d+px by \d+px, received \d+px by \d+px\.(?: \d+ pixels \(ratio [\d.]+ of all image pixels\) are different\.)?\s*$/,
];
const TIMEOUT = /Timeout \d+ms exceeded|Test timeout/;

const isScreenshotChange = error => {
  const message = String(error?.message ?? '').replace(ANSI, '');
  if (TIMEOUT.test(message)) {
    return false;
  }
  const [firstLine, ...rest] = message.split('\n');
  if (NO_BASELINE.test(firstLine)) {
    return true;
  }
  return (
    COMPARISON_FAILED.test(firstLine) &&
    rest.some(line => COMPARISON_OUTCOMES.some(pattern => pattern.test(line)))
  );
};

const leftActualImage = ({ attachments = [] }) =>
  attachments.some(({ name, path }) => [name, path].some(value => value?.endsWith('-actual.png')));

const unexpectedTests = suite => [
  ...(suite.specs ?? []).flatMap(spec => spec.tests ?? []).filter(test => test.status === 'unexpected'),
  ...(suite.suites ?? []).flatMap(unexpectedTests),
];

const failedOnScreenshotsOnly = ({ results = [] }) =>
  results.length > 0 &&
  results.every(
    result =>
      result.status === 'failed' &&
      leftActualImage(result) &&
      result.errors?.length > 0 &&
      result.errors.every(isScreenshotChange)
  );

export function classify(exitCode, report) {
  if (exitCode === 0) {
    return 'pass';
  }
  let parsed;
  try {
    parsed = JSON.parse(report);
  } catch {
    return 'error';
  }
  // Errors outside any test: a spec that does not load, a failing globalSetup, and a run
  // stopped early by maxFailures, whose tests that never ran must not hide behind a diff.
  if (!Array.isArray(parsed?.errors) || parsed.errors.length > 0) {
    return 'error';
  }
  const failed = (parsed.suites ?? []).flatMap(unexpectedTests);
  if (failed.length === 0) {
    return 'error';
  }
  return failed.every(failedOnScreenshotsOnly) ? 'diff' : 'error';
}
