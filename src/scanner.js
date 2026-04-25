const fs = require('fs');

function scanFile(file) {
  const content = fs.readFileSync(file, 'utf8');

  const findings = [];

  if (/AKIA[0-9A-Z]{16}/.test(content)) {
    findings.push({ type: 'AWS_KEY', severity: 'HIGH' });
  }

  if (/-----BEGIN PRIVATE KEY-----/.test(content)) {
    findings.push({ type: 'PRIVATE_KEY', severity: 'CRITICAL' });
  }

  if (/password\s*=\s*/i.test(content)) {
    findings.push({ type: 'PASSWORD', severity: 'MEDIUM' });
  }

  return findings;
}

module.exports = { scanFile };
