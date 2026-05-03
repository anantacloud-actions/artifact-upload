const core = require('@actions/core');
const fs = require('fs');
const path = require('path');
const archiver = require('archiver');
const crypto = require('crypto');
const glob = require('glob');
const { HttpClient } = require('@actions/http-client');

const MAX_FILE_SIZE = 2 * 1024 * 1024 * 1024;
const MAX_RETRIES = 3;

async function run() {
  try {
    const baseName = core.getInput('name', { required: true });
    const pathsInput = core.getInput('path', { required: true });
    const prefix = core.getInput('artifact-prefix') || "";
    const retentionDays = parseInt(core.getInput('retention-days'));
    const compression = core.getInput('compression');
    const policyMode = core.getInput('policy-mode');
    const failOnRisk = core.getInput('fail-on-risk') === 'true';

    const chunkSizeMB = parseInt(core.getInput('max-chunk-size'));
    const CHUNK_SIZE = chunkSizeMB * 1024 * 1024;

    const includePatterns = core.getInput('include').split(',').map(p => p.trim()).filter(Boolean);
    const excludePatterns = core.getInput('exclude').split(',').map(p => p.trim()).filter(Boolean);

    const token = process.env['ACTIONS_RUNTIME_TOKEN'];
    const runtimeUrl = process.env['ACTIONS_RUNTIME_URL'];
    const runId = process.env['GITHUB_RUN_ID'];

    const client = new HttpClient('artifact-client');

    const paths = pathsInput.split(',').map(p => p.trim());

    for (let i = 0; i < paths.length; i++) {
      const inputPath = paths[i];
      const artifactName = `${prefix}${baseName}-${i + 1}`;

      core.info(`Processing: ${inputPath}`);

      const { uploadPath, fileName, contentType } =
        await prepareUpload(inputPath, artifactName, compression, includePatterns, excludePatterns);

      const stats = fs.statSync(uploadPath);

      const risks = evaluateRisks(uploadPath, stats);
      if (risks.length > 0) {
        const msg = risks.join('\n');
        if (policyMode === 'enforce' && failOnRisk) {
          throw new Error(msg);
        } else {
          core.warning(msg);
        }
      }

      const sha256 = await computeSHA256(uploadPath);

      const createRes = await client.postJson(
        `${runtimeUrl}_apis/pipelines/workflows/${runId}/artifacts?api-version=6.0-preview`,
        {
          Type: 'actions_storage',
          Name: artifactName,
          RetentionDays: retentionDays
        },
        { Authorization: `Bearer ${token}` }
      );

      const containerId = createRes.result.id;

      await uploadWithRetry({
        client,
        runtimeUrl,
        runId,
        containerId,
        token,
        filePath: uploadPath,
        fileName,
        size: stats.size,
        contentType,
        CHUNK_SIZE
      });

      await client.patchJson(
        `${runtimeUrl}_apis/pipelines/workflows/${runId}/artifacts/${containerId}?api-version=6.0-preview`,
        {
          Size: stats.size,
          Hash: { Value: sha256, Algorithm: 'sha256' }
        },
        { Authorization: `Bearer ${token}` }
      );

      core.info(`Completed: ${artifactName}`);
    }

  } catch (err) {
    core.setFailed(err.message);
  }
}

function evaluateRisks(filePath, stats) {
  const risks = [];
  if (!fs.existsSync(filePath)) risks.push('File missing');
  if (stats.size === 0) risks.push('Empty file');
  if (stats.size > MAX_FILE_SIZE) risks.push('File too large');
  return risks;
}

async function prepareUpload(inputPath, artifactName, compression, includePatterns, excludePatterns) {
  const stats = fs.statSync(inputPath);

  const shouldZip =
    compression === 'always' ||
    (compression === 'auto' && stats.isDirectory());

  if (!shouldZip && stats.isFile()) {
    return {
      uploadPath: inputPath,
      fileName: path.basename(inputPath),
      contentType: detectContentType(inputPath)
    };
  }

  const zipPath = path.join(process.cwd(), `${artifactName}.zip`);
  await zip(inputPath, zipPath, includePatterns, excludePatterns);

  return {
    uploadPath: zipPath,
    fileName: path.basename(zipPath),
    contentType: 'application/zip'
  };
}

async function zip(source, out, includePatterns, excludePatterns) {
  const archive = archiver('zip', { zlib: { level: 9 } });
  const stream = fs.createWriteStream(out);

  const files = collectFiles(source, includePatterns, excludePatterns);

  return new Promise((resolve, reject) => {
    archive.on('error', reject);
    archive.pipe(stream);

    for (const file of files) {
      const rel = path.relative(source, file);
      archive.file(file, { name: rel });
    }

    stream.on('close', resolve);
    archive.finalize();
  });
}

function collectFiles(inputPath, includePatterns, excludePatterns) {
  let files = [];

  if (fs.statSync(inputPath).isFile()) return [inputPath];

  files = glob.sync(`${inputPath}/**/*`, { nodir: true });

  if (includePatterns.length) {
    files = files.filter(f =>
      includePatterns.some(p => glob.sync(p, { matchBase: true }).includes(f))
    );
  }

  if (excludePatterns.length) {
    files = files.filter(f =>
      !excludePatterns.some(p => f.includes(p))
    );
  }

  return files;
}

async function computeSHA256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', d => hash.update(d));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

async function uploadWithRetry(params) {
  let attempts = 0;
  while (attempts < MAX_RETRIES) {
    try {
      await uploadInChunks(params);
      return;
    } catch {
      attempts++;
      if (attempts === MAX_RETRIES) throw new Error('Upload failed');
    }
  }
}

async function uploadInChunks({
  client, runtimeUrl, runId, containerId, token,
  filePath, fileName, size, contentType, CHUNK_SIZE
}) {
  const fd = fs.openSync(filePath, 'r');
  let start = 0;

  while (start < size) {
    const end = Math.min(start + CHUNK_SIZE, size);
    const buffer = Buffer.alloc(end - start);
    fs.readSync(fd, buffer, 0, buffer.length, start);

    const url = `${runtimeUrl}_apis/pipelines/workflows/${runId}/artifacts/${containerId}?itemPath=${fileName}&start=${start}&end=${end}`;

    await client.sendBuffer('PUT', url, buffer, {
      'Content-Length': buffer.length,
      'Content-Type': contentType,
      Authorization: `Bearer ${token}`
    });

    start = end;
  }

  fs.closeSync(fd);
}

function detectContentType(file) {
  const ext = path.extname(file).toLowerCase();
  return {
    '.json': 'application/json',
    '.html': 'text/html',
    '.txt': 'text/plain'
  }[ext] || 'application/octet-stream';
}

run();
