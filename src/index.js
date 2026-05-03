import * as core from '@actions/core';
import * as fs from 'fs';
import * as path from 'path';
import archiver from 'archiver';
import crypto from 'crypto';
import { globSync } from 'glob';
import { DefaultArtifactClient } from '@actions/artifact';

async function run() {
  try {
    const baseName = core.getInput('name', { required: true });
    const pathsInput = core.getInput('path', { required: true });
    const prefix = core.getInput('artifact-prefix') || "";
    const retentionDays = parseInt(core.getInput('retention-days') || '7', 10);
    const compression = core.getInput('compression') || 'auto';
    const policyMode = core.getInput('policy-mode') || 'enforce';
    const failOnRisk = core.getInput('fail-on-risk') === 'true';

    const includePatterns = core.getInput('include')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);

    const excludePatterns = core.getInput('exclude')
      .split(',')
      .map(s => s.trim())
      .filter(Boolean);

    const artifactClient = new DefaultArtifactClient();

    const paths = pathsInput.split(',').map(p => p.trim()).filter(Boolean);

    for (let i = 0; i < paths.length; i++) {
      const inputPath = paths[i];

      if (!fs.existsSync(inputPath)) {
        handleRisk(`Path does not exist: ${inputPath}`, policyMode, failOnRisk);
        continue;
      }

      const artifactName = `${prefix}${baseName}-${i + 1}`;
      core.info(`📦 Processing: ${inputPath}`);

      const prepared = await prepareUpload(
        inputPath,
        artifactName,
        compression,
        includePatterns,
        excludePatterns
      );

      const stats = fs.statSync(prepared.uploadPath);

      if (stats.size === 0) {
        handleRisk('Empty file detected', policyMode, failOnRisk);
      }

      const sha256 = await computeSHA256(prepared.uploadPath);
      core.info(`🔐 SHA256: ${sha256}`);

      const res = await artifactClient.uploadArtifact(
        artifactName,
        [prepared.uploadPath],
        path.dirname(prepared.uploadPath),
        { retentionDays }
      );

      core.info(`✅ Uploaded: ${artifactName}`);
      if (res?.id) core.info(`Artifact ID: ${res.id}`);
    }

  } catch (err) {
    core.setFailed(err.message || String(err));
  }
}

// ⚖️ Risk handling
function handleRisk(message, policyMode, failOnRisk) {
  if (policyMode === 'enforce' && failOnRisk) {
    throw new Error(message);
  } else {
    core.warning(message);
  }
}

// 📦 Prepare upload
async function prepareUpload(inputPath, artifactName, compression, includePatterns, excludePatterns) {
  const stats = fs.statSync(inputPath);

  const shouldZip =
    compression === 'always' ||
    (compression === 'auto' && stats.isDirectory());

  if (!shouldZip && stats.isFile()) {
    return { uploadPath: inputPath };
  }

  const zipPath = path.join(process.cwd(), `${artifactName}.zip`);
  await zip(inputPath, zipPath, includePatterns, excludePatterns);

  return { uploadPath: zipPath };
}

// 📦 Zip with filtering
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

// 🔍 File collection with glob v10 fix
function collectFiles(inputPath, includePatterns, excludePatterns) {
  if (fs.statSync(inputPath).isFile()) return [inputPath];

  let files = globSync(`${inputPath}/**/*`, { nodir: true });

  if (includePatterns.length) {
    files = files.filter(file =>
      includePatterns.some(pattern =>
        globSync(pattern, { matchBase: true }).includes(file)
      )
    );
  }

  if (excludePatterns.length) {
    files = files.filter(file =>
      !excludePatterns.some(pattern => file.includes(pattern))
    );
  }

  return files;
}

// 🔐 SHA256
async function computeSHA256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);

    stream.on('data', chunk => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

run();
