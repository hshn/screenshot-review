// Classify a Playwright run as pass, diff or error from its exit code and its JSON report.
//
// Playwright exits 1 for every kind of failure, and its JSON report names no matcher: the
// first line of an error's message is the only thing that says a screenshot comparison
// failed. So diff is given only on positive identification. Anything the classifier does
// not recognize — a new message wording after an upgrade included — is error, because a
// false diff lets the approval label pass a failure that is not visual, while a false error
// only leaves the job red.

const ANSI = /\x1b\[[0-9;]*m/g;

const SCREENSHOT_ERRORS = [
  /^Error: expect\((page|locator)\)\.toHaveScreenshot\(expected\) failed$/,
  /^Error: A snapshot doesn't exist at .+\.png, writing actual\.$/,
];

const isScreenshotError = error => {
  const firstLine = String(error?.message ?? '').replace(ANSI, '').split('\n')[0];
  return SCREENSHOT_ERRORS.some(pattern => pattern.test(firstLine));
};

const unexpectedTests = suite => [
  ...(suite.specs ?? []).flatMap(spec => spec.tests ?? []).filter(test => test.status === 'unexpected'),
  ...(suite.suites ?? []).flatMap(unexpectedTests),
];

const failedOnScreenshotsOnly = ({ results = [] }) =>
  results.length > 0 &&
  results.every(
    result => result.status === 'failed' && result.errors?.length > 0 && result.errors.every(isScreenshotError)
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
