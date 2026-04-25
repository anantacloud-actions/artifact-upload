const core = require('@actions/core');
const glob = require('glob');
const path = require('path');
const fs = require('fs');

const { DefaultArtifactClient } = require('../vendor/@actions/artifact');

const { scanFile } = require('./scanner');
const { evaluate } = require('./policy');
const { generateReport } = require('./report');

async function run() {
  try {
    const name = core.getInput('name');
    const searchPath = core.getInput('path');
    const retentionDays = parseInt(core.getInput('retention-days') || '7');
    const policyMode = core.getInput('policy-mode') || 'enforce';
    const failOnRisk = core.getInput('fail-on-risk') === 'true';

    core.info(`🔍 Searching files: ${searchPath}`);

    const files = glob.sync(searchPath, { nodir: true });

    if (!files.length) {
      core.warning(`⚠️ No files found for: ${searchPath}`);
      return;
    }

    core.info(`📦 Found ${files.length} files`);

    let findings = [];

    for (const file of files) {
      try {
        const result = scanFile ? scanFile(file) : [];
        findings.push(...result);
      } catch (err) {
        core.warning(`Scan failed for ${file}: ${err.message}`);
      }
    }

    const { score, blocked } = evaluate
      ? evaluate(findings)
      : { score: 0, blocked: false };

    core.info(`🧠 Risk Score: ${score}`);
    core.setOutput('risk-score', score);

    let reportFile = null;

    if (generateReport) {
      try {
        reportFile = 'artifact-report.html';
        generateReport(findings, score);
        core.info(`📊 Report generated`);
      } catch (err) {
        core.warning(`Report generation failed: ${err.message}`);
      }
    }

    if (blocked && policyMode === 'enforce') {
      const msg = `❌ Blocked due to high risk score: ${score}`;
      if (failOnRisk) {
        throw new Error(msg);
      } else {
        core.warning(msg);
      }
    }

    core.info(`🚀 Uploading artifact...`);

    const client = new DefaultArtifactClient();

    const uploadResponse = await client.uploadArtifact(
      name,
      files,
      process.cwd(),
      {
        retentionDays
      }
    );

    core.info(`✅ Artifact uploaded`);
    core.info(`📁 Size: ${uploadResponse.size} bytes`);
    core.info(`🧾 ID: ${uploadResponse.id}`);

    if (reportFile && fs.existsSync(reportFile)) {
      await client.uploadArtifact(
        `${name}-security-report`,
        [reportFile],
        process.cwd()
      );
      core.info(`📊 Security report uploaded`);
    }

  } catch (error) {
    core.setFailed(`❌ ${error.message}`);
  }
}

run();
