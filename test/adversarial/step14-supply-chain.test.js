'use strict';

const { test, describe } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..', '..');

describe('Step 14 - Supply Chain Security, CI Pinning, Dependencies & Android Hygiene', () => {
  test('A2-24: GitHub Actions workflows pin all external actions to 40-char commit SHAs, enforce minimal permissions, and enforce blocking prod audit', () => {
    const wfDir = path.join(ROOT, '.github', 'workflows');
    const files = fs.readdirSync(wfDir).filter((f) => /\.ya?ml$/i.test(f));
    assert.ok(files.length > 0, 'Expected at least one GitHub Actions workflow');

    for (const file of files) {
      const content = fs.readFileSync(path.join(wfDir, file), 'utf8');
      assert.match(content, /^permissions:\s*\r?\n\s+contents:\s*read\b/m, `${file} must declare minimal top-level permissions: contents: read`);

      const usesMatches = [...content.matchAll(/uses:\s*([^\s#]+)/g)].map((m) => m[1]);
      assert.ok(usesMatches.length > 0, `${file} should reference actions`);
      for (const ref of usesMatches) {
        if (ref.startsWith('./')) continue;
        assert.match(
          ref,
          /^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+(?:\/[a-zA-Z0-9_.-]+)*@[a-f0-9]{40}$/,
          `Unpinned GitHub Action reference in ${file}: ${ref}`
        );
      }

      // Blocking production dependency audit (must not ignore audit failure with continue-on-error: true)
      assert.match(content, /npm audit --omit=dev --audit-level=high/);
      assert.doesNotMatch(
        content,
        /npm audit --omit=dev[^\r\n]*\r?\n\s*continue-on-error:\s*true/,
        `${file} production npm audit must be a blocking gate (remove continue-on-error: true)`
      );
    }
  });

  test('A2-24: Production npm audit (--omit=dev) has 0 critical, 0 high, and 0 moderate vulnerabilities', () => {
    let rawJson = '';
    try {
      rawJson = execSync('npm audit --omit=dev --json', { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    } catch (err) {
      rawJson = String(err.stdout || '');
    }
    const parsed = JSON.parse(rawJson.replace(/^\uFEFF/, ''));
    const counts = parsed?.metadata?.vulnerabilities || {};
    assert.equal(counts.critical || 0, 0, `Critical prod vulns found: ${counts.critical}`);
    assert.equal(counts.high || 0, 0, `High prod vulns found: ${counts.high}`);
    assert.equal(counts.moderate || 0, 0, `Moderate prod vulns found: ${counts.moderate}`);
  });

  test('A2-24: package.json declares Node >=20 engine and all production dependencies are actively imported at runtime', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
    assert.ok(pkg.engines && typeof pkg.engines.node === 'string' && pkg.engines.node.includes('20'), 'engines.node must target >=20');

    const runtimeCode = [
      fs.readFileSync(path.join(ROOT, 'server.js'), 'utf8'),
      ...fs.readdirSync(path.join(ROOT, 'src'))
        .filter((f) => f.endsWith('.js'))
        .map((f) => fs.readFileSync(path.join(ROOT, 'src', f), 'utf8'))
    ].join('\n');

    for (const dep of Object.keys(pkg.dependencies || {})) {
      const escDep = dep.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const re = new RegExp(`require\\(['"]${escDep}(?:/[^'"]*)?['"]\\)`);
      assert.match(runtimeCode, re, `Unused or test-only dependency in production dependencies: ${dep}`);
    }
  });

  test('A2-27: Android Manifest, WebView, ProGuard, and Firebase config hygiene checks pass', () => {
    const manifest = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'AndroidManifest.xml'), 'utf8');
    assert.match(manifest, /android:allowBackup="false"/);
    assert.doesNotMatch(manifest, /android:usesCleartextTraffic="true"/);

    // Count exported=true components (only MainActivity launcher should be exported)
    const exportedMatches = manifest.match(/android:exported="true"/g) || [];
    assert.equal(exportedMatches.length, 1, `Expected strictly 1 exported component (MainActivity), found ${exportedMatches.length}`);

    const mainKt = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'java', 'com', 'example', 'habittracker', 'MainActivity.kt'), 'utf8');
    assert.match(mainKt, /allowFileAccess\s*=\s*false/);
    assert.match(mainKt, /allowContentAccess\s*=\s*false/);
    assert.match(mainKt, /MIXED_CONTENT_NEVER_ALLOW/);
    assert.match(mainKt, /FLAG_DEBUGGABLE/);
    assert.match(mainKt, /appassets\.androidplatform\.net/);
    assert.doesNotMatch(mainKt, /promptGoogleAccountFallback/);

    const proguard = fs.readFileSync(path.join(ROOT, 'app', 'proguard-rules.pro'), 'utf8');
    assert.match(proguard, /-keepattributes\s+JavascriptInterface/);
    assert.match(proguard, /AndroidBridge/);

    const netXml = fs.readFileSync(path.join(ROOT, 'app', 'src', 'main', 'res', 'xml', 'network_security_config.xml'), 'utf8');
    assert.match(netXml, /cleartextTrafficPermitted="false"/);

    const gitignore = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
    assert.match(gitignore, /app\/google-services\.json/);
    assert.match(gitignore, /\*\.jks|\*\.keystore/);
    assert.equal(fs.existsSync(path.join(ROOT, 'app', 'google-services.json')), false, 'Real app/google-services.json must not be committed');
  });
});
