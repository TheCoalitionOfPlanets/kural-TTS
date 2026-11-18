import { spawnSync } from 'node:child_process';

const audit = spawnSync('npm', ['audit', '--json', '--audit-level=high'], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'inherit'],
});

if (audit.error) throw audit.error;
if (audit.status !== 0 && audit.status !== 1) {
  throw new Error(`npm audit terminated unexpectedly (${audit.signal ?? audit.status})`);
}

const report = JSON.parse(audit.stdout);
if (report.error || report.auditReportVersion !== 2 || !report.vulnerabilities) {
  throw new Error(`npm audit did not return a vulnerability report: ${audit.stdout}`);
}

// Picomatch is used by the development toolchain and has no patched release.
// Remove the exception when https://github.com/advisories/GHSA-fc5q-39xc-vjpf is patched.
const picomatchAdvisory = 'https://github.com/advisories/GHSA-fc5q-39xc-vjpf';
const advisories = Object.values(report.vulnerabilities).flatMap(({ via }) =>
  via.filter((entry) => typeof entry === 'object'),
);
const blocking = advisories.filter(({ severity }) => severity === 'high' || severity === 'critical');
const exempt = ({ name, url, severity }) =>
  name === 'picomatch' && url === picomatchAdvisory && severity === 'high';

if (blocking.some(exempt)) console.warn(`CI exception: ${picomatchAdvisory}`);
const remaining = blocking.filter((advisory) => !exempt(advisory));
for (const { name, severity, title, url } of remaining) {
  console.error(`${severity}: ${name}: ${title} (${url})`);
}
if (remaining.length || (audit.status === 1 && blocking.length === 0)) {
  process.exitCode = 1;
}
