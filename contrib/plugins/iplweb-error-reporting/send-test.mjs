// Sends one test error report with this server's settings and prints its id.
//   SENTRY_DSN=https://<key>@glitchtip.example.org/2 node contrib/plugins/iplweb-error-reporting/send-test.mjs
// Same as dspace-iplweb's "make error-reporting-test": the event shows up as
// "dspace-plain-frontend test error … safe to ignore", tag test=true.

import { createReporter } from './index.mjs';
import { errorReportingSettings } from './sentry.mjs';

const settings = errorReportingSettings(process.env);
for (const problem of settings.problems) {
  console.error(`frontend: ${problem}`);
}
if (!settings.dsn) {
  console.log('frontend: error reporting is off (no SENTRY_DSN_FRONTEND or SENTRY_DSN), nothing sent');
  process.exit(settings.problems.length ? 1 : 0);
}
const reporter = createReporter({ settings });
const id = reporter.captureException(
  new Error('dspace-plain-frontend test error, sent on request; safe to ignore'),
  { tags: { test: 'true' } },
);
const delivered = await reporter.flush(10000);
if (!delivered || reporter.transport.stats.sent !== 1) {
  console.error('frontend: the test error could not be delivered within 10 s (check the DSN and the network)');
  process.exit(1);
}
console.log(`frontend: test error sent, event id ${id}, release ${settings.release}, `
  + `environment ${settings.environment}`);
