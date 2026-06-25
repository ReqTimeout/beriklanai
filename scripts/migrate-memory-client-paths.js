#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT = '/root/.openclaw/workspace';
const CLIENTS_DIR = path.join(ROOT, 'memory', 'clients');

function parseArgs(argv) {
  return {
    apply: argv.includes('--apply'),
    verbose: argv.includes('--verbose'),
  };
}

function ts() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

function canonicalizeBase(rawBase) {
  let base = String(rawBase || '').trim().toLowerCase();
  if (!base) return null;

  // Remove protocol-ish prefixes, including encoded variants.
  base = base.replace(/^https?:\/\//, '');
  base = base.replace(/^https?[_:.-]+/i, '');
  base = base.replace(/^https?www[._-]/i, 'www.');

  // Keep only host part.
  base = base.replace(/\/.*$/, '');

  // Normalize separators and www.
  base = base.replace(/_/g, '.');
  base = base.replace(/\.{2,}/g, '.').replace(/^\.+|\.+$/g, '');
  base = base.replace(/^www\./, '');

  // Only treat as canonical domain when format is domain-like.
  if (!/^[a-z0-9-]+(\.[a-z0-9-]+)+$/.test(base)) return null;
  return base;
}

function parseArtifact(name, isDir) {
  if (isDir && name.endsWith('_rag')) {
    return { kind: 'ragDir', base: name.slice(0, -4) };
  }

  if (isDir) {
    return { kind: 'baseDir', base: name };
  }

  const suffixes = [
    '_profile.md',
    '_goals.md',
    '_scraped_raw.txt',
    '_backlinks.md',
    '_ads_strategy.md',
  ];

  for (const suffix of suffixes) {
    if (name.endsWith(suffix)) {
      return { kind: 'file', base: name.slice(0, -suffix.length), suffix };
    }
  }

  return null;
}

function targetNameFromArtifact(artifact, canonicalBase) {
  if (artifact.kind === 'ragDir') return `${canonicalBase}_rag`;
  if (artifact.kind === 'baseDir') return canonicalBase;
  if (artifact.kind === 'file') return `${canonicalBase}${artifact.suffix}`;
  return null;
}

function fileHash(filePath) {
  const data = fs.readFileSync(filePath);
  return crypto.createHash('sha1').update(data).digest('hex');
}

function copyDirMissing(srcDir, dstDir, log, verbose) {
  if (!fs.existsSync(dstDir)) {
    fs.mkdirSync(dstDir, { recursive: true });
  }

  const entries = fs.readdirSync(srcDir, { withFileTypes: true });
  for (const entry of entries) {
    const src = path.join(srcDir, entry.name);
    const dst = path.join(dstDir, entry.name);

    if (entry.isDirectory()) {
      copyDirMissing(src, dst, log, verbose);
      continue;
    }

    if (fs.existsSync(dst)) {
      if (verbose) log.push(`  skip existing file: ${dst}`);
      continue;
    }

    fs.copyFileSync(src, dst);
    log.push(`  copied file: ${src} -> ${dst}`);
  }
}

function ensureParent(filePath) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
}

function moveToBackup(srcPath, backupRoot) {
  const rel = path.relative(CLIENTS_DIR, srcPath);
  const backupPath = path.join(backupRoot, rel);
  ensureParent(backupPath);
  fs.renameSync(srcPath, backupPath);
  return backupPath;
}

function collectMigrations() {
  const entries = fs.readdirSync(CLIENTS_DIR, { withFileTypes: true });
  const migrations = [];

  for (const entry of entries) {
    const name = entry.name;
    if (name.startsWith('_legacy_backup_')) continue;

    const artifact = parseArtifact(name, entry.isDirectory());
    if (!artifact) continue;

    const canonicalBase = canonicalizeBase(artifact.base);
    if (!canonicalBase) continue;

    const targetName = targetNameFromArtifact(artifact, canonicalBase);
    if (!targetName || targetName === name) continue;

    migrations.push({
      sourceName: name,
      targetName,
      sourcePath: path.join(CLIENTS_DIR, name),
      targetPath: path.join(CLIENTS_DIR, targetName),
      kind: artifact.kind,
    });
  }

  return migrations;
}

function run() {
  const args = parseArgs(process.argv.slice(2));
  const migrations = collectMigrations();

  if (migrations.length === 0) {
    console.log('No legacy client-memory paths detected.');
    return;
  }

  console.log(`Detected ${migrations.length} legacy path(s).`);
  for (const m of migrations) {
    console.log(`- ${m.sourceName} -> ${m.targetName}`);
  }

  if (!args.apply) {
    console.log('\nDry-run only. Re-run with --apply to migrate and archive legacy paths.');
    return;
  }

  const backupRoot = path.join(CLIENTS_DIR, `_legacy_backup_${ts()}`);
  fs.mkdirSync(backupRoot, { recursive: true });

  const log = [];

  for (const m of migrations) {
    if (!fs.existsSync(m.sourcePath)) continue;

    if (m.kind === 'ragDir' || m.kind === 'baseDir') {
      copyDirMissing(m.sourcePath, m.targetPath, log, args.verbose);
      const archived = moveToBackup(m.sourcePath, backupRoot);
      log.push(`archived dir: ${m.sourcePath} -> ${archived}`);
      continue;
    }

    if (m.kind === 'file') {
      if (!fs.existsSync(m.targetPath)) {
        ensureParent(m.targetPath);
        fs.copyFileSync(m.sourcePath, m.targetPath);
        log.push(`copied file: ${m.sourcePath} -> ${m.targetPath}`);
      } else {
        const srcHash = fileHash(m.sourcePath);
        const dstHash = fileHash(m.targetPath);
        if (srcHash !== dstHash) {
          const ext = path.extname(m.targetPath);
          const stem = m.targetPath.slice(0, -ext.length);
          const sidecar = `${stem}.legacy-${ts()}${ext}`;
          fs.copyFileSync(m.sourcePath, sidecar);
          log.push(`kept both (content differs): ${m.sourcePath} -> ${sidecar}`);
        } else if (args.verbose) {
          log.push(`skip duplicate content: ${m.sourcePath}`);
        }
      }

      const archived = moveToBackup(m.sourcePath, backupRoot);
      log.push(`archived file: ${m.sourcePath} -> ${archived}`);
    }
  }

  console.log(`\nMigration complete. Backup root: ${backupRoot}`);
  for (const line of log) console.log(line);
}

run();
