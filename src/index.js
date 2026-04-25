const core = require('@actions/core');
const artifact = require('@actions/artifact');
const glob = require('glob');
const path = require('path');

async function run() {
  try {
    const name = core.getInput('name');
    const searchPath = core.getInput('path');
    const retentionDays = parseInt(core.getInput('retention-days'));
    const ifNoFilesFound = core.getInput('if-no-files-found');
    const overwrite = core.getInput('overwrite') === 'true';

    core.info(`🔍 Searching for files: ${searchPath}`);

    const files = glob.sync(searchPath, { nodir: true });

    if (files.length === 0) {
      const msg = `No files found for: ${searchPath}`;

      if (ifNoFilesFound === 'error') {
        throw new Error(msg);
      } else if (ifNoFilesFound === 'warn') {
        core.warning(msg);
        return;
      } else {
        core.info(msg);
        return;
      }
    }

    core.info(`📦 Found ${files.length} files`);

    const rootDir = process.cwd();
    const artifactClient = artifact.create();

    if (overwrite) {
      core.info(`♻️ Overwrite enabled (note: GitHub auto versions artifacts internally)`);
    }

    const response = await artifactClient.uploadArtifact(
      name,
      files,
      rootDir,
      {
        retentionDays
      }
    );

    core.info(`✅ Upload complete`);
    core.info(`Artifact ID: ${response.id}`);
    core.info(`Size: ${response.size} bytes`);

  } catch (err) {
    core.setFailed(`❌ ${err.message}`);
  }
}

run();
