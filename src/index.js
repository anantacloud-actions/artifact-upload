const core = require('@actions/core');
const artifact = require('@actions/artifact');
const glob = require('glob');
const { scanFile } = require('./scanner');
const { evaluate } = require('./policy');
const { generateReport } = require('./report');

async function run() {
  try {
    const name = core.getInput('name');
    const pathInput = core.getInput('path');
    const policyMode = core.getInput('policy-mode');

    const files = glob.sync(pathInput, { nodir: true });

    let findings = [];

    for (const file of files) {
      const result = scanFile(file);
      findings.push(...result);
    }

    const { score, blocked } = evaluate(findings);

    core.setOutput('risk-score', score);

    generateReport(findings, score);

    if (blocked && policyMode === 'enforce') {
      throw new Error(`Blocked due to high risk score: ${score}`);
    }

    const client = artifact.create();

    await client.uploadArtifact(name, files, process.cwd());
    await client.uploadArtifact("security-report", ["artifact-report.html"], process.cwd());

    core.info(`✅ Uploaded with risk score: ${score}`);

  } catch (err) {
    core.setFailed(err.message);
  }
}

run();
