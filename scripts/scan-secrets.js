#!/usr/bin/env node
'use strict';

/**
 * Zero-dependency repository & staged-diff secret scanner.
 * Usage:
 *   node scripts/scan-secrets.js --staged   (scans git staged files; used by .husky/pre-commit)
 *   node scripts/scan-secrets.js --all      (scans all git-tracked files; used by CI & tests)
 *
 * Security rule: NEVER print matched secret values to stdout/stderr.
 */

const { execSync } = require('child_process');
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..');

const SECRET_PATTERNS = [
  { name: 'Google OAuth Client Secret', pattern: /GOCSPX-[A-Za-z0-9_-]{20,}/g },
  { name: 'Google / Firebase API Key', pattern: /AIza[0-9A-Za-z_-]{35}/g },
  { name: 'PEM Private Key', pattern: /-----BEGIN (?:RSA |EC |DSA |OPENSSH )?PRIVATE KEY-----/g },
  { name: 'Stripe Live Secret Key', pattern: /(?:sk|rk)_live_[0-9A-Za-z]{20,}/g },
  { name: 'OpenAI Secret Key', pattern: /sk-(?:proj-)?[A-Za-z0-9_-]{24,}/g },
  { name: 'GitHub PAT', pattern: /(?:ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{20,})/g },
  { name: 'AWS Access Key ID', pattern: /AKIA[0-9A-Z]{16}/g },
  { name: 'Firebase Service Account JSON', pattern: /"type"\s*:\s*"service_account"/g },
  { name: 'Database URL with Credentials', pattern: /(?:mongodb(?:\+srv)?|postgres(?:ql)?|mysql|redis):\/\/[^/\s:'"`]+:[^@\s'"`]+@/gi },
  { name: 'Generic High-Entropy Assigned Secret (>= 40 chars)', pattern: /(?:SECRET|PASSWORD|API_KEY|TOKEN|PRIVATE_KEY)\s*[:=]\s*['"]([A-Za-z0-9+/=_-]{40,})['"]/g }
];

const FORBIDDEN_TRACKED_FILES = [
  /^\.env(?:\..+)?$/i,
  /^app\/google-services\.json$/i,
  /^app\/keystore\.properties$/i,
  /^config\/serviceAccountKey\.json$/i,
  /\.jks$/i,
  /\.keystore$/i,
  /\.p12$/i,
  /\.pem$/i,
  /\.key$/i
];

// Explicit allowlist for example templates, lockfiles, tests containing attack payloads, and docs.
const ALLOWLIST_PATH_PREFIXES = [
  '.env.example',
  'app/google-services.json.example',
  'package-lock.json',
  'skills-lock.json',
  '.agents/',
  'test/',
  'docs/',
  'README.md',
  'SECURITY.md'
];

// Allow known non-secret identifiers / code symbols that match high-entropy checks (none needed when matching key=value assignments, keep placeholder exclusion)
const PLACEHOLDER_RE = /your_|example|placeholder|min_16_chars|min_32_chars|supersecret|dummy|mock|test/i;

function isAllowlisted(relPath) {
  const norm = relPath.replace(/\\/g, '/');
  if (norm === 'scripts/scan-secrets.js') return true;
  if (/^\.env\.example$/i.test(norm)) return true;
  return ALLOWLIST_PATH_PREFIXES.some((prefix) => norm === prefix || norm.startsWith(prefix));
}

function getFileList(mode) {
  const cmd = mode === 'staged'
    ? 'git diff --cached --name-only --diff-filter=d'
    : 'git ls-files';
  const out = execSync(cmd, { cwd: ROOT, encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return out.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
}

function scanFiles(files) {
  const findings = [];
  for (const rel of files) {
    const norm = rel.replace(/\\/g, '/');
    if (isAllowlisted(norm)) continue;

    for (const badFileRe of FORBIDDEN_TRACKED_FILES) {
      if (badFileRe.test(norm) && !norm.endsWith('.example')) {
        findings.push({ file: norm, line: 1, rule: 'Forbidden sensitive filename tracked in git' });
      }
    }

    const full = path.join(ROOT, norm);
    if (!fs.existsSync(full)) continue;
    let stat;
    try {
      stat = fs.statSync(full);
    } catch (_) {
      continue;
    }
    if (!stat.isFile() || stat.size > 2 * 1024 * 1024) continue;

    const buf = fs.readFileSync(full);
    if (buf.includes(0)) continue; // skip binary assets
    const content = buf.toString('utf8');
    const lines = content.split(/\r?\n/);

    for (let i = 0; i < lines.length; i++) {
      const lineText = lines[i];
      for (const { name, pattern } of SECRET_PATTERNS) {
        pattern.lastIndex = 0;
        const m = pattern.exec(lineText);
        if (m) {
          const captured = m[1] || m[0];
          if (PLACEHOLDER_RE.test(captured)) continue;
          findings.push({ file: norm, line: i + 1, rule: name });
        }
      }
    }
  }
  return findings;
}

function main() {
  const args = new Set(process.argv.slice(2));
  const mode = args.has('--staged') ? 'staged' : 'all';
  let files = [];
  try {
    files = getFileList(mode);
  } catch (err) {
    if (mode === 'staged') {
      console.log('[scan-secrets] Git staged file list unavailable; skipping.');
      process.exit(0);
    }
    console.error('[scan-secrets] Failed to enumerate tracked files:', err.message);
    process.exit(1);
  }

  const findings = scanFiles(files);
  if (findings.length > 0) {
    console.error(`[scan-secrets] BLOCKED: ${findings.length} potential secret exposure(s) detected (values redacted):`);
    for (const f of findings) {
      console.error(`  - ${f.rule} in ${f.file}:${f.line}`);
    }
    process.exit(1);
  }

  console.log(`[scan-secrets] Passed (${mode}): scanned ${files.length} files, 0 secrets detected.`);
  process.exit(0);
}

if (require.main === module) {
  main();
}

module.exports = { scanFiles, isAllowlisted };
