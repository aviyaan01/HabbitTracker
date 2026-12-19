'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const root = path.resolve(__dirname, '..');
const advDir = path.join(root, 'test', 'adversarial');
const advFiles = fs.existsSync(advDir)
  ? fs.readdirSync(advDir).filter(f => f.endsWith('.test.js')).sort().map(f => path.join('test', 'adversarial', f))
  : [];

const coreFiles = [
  'test/security.test.js',
  'test/app-flow.test.js',
  'test/client-logic.test.js',
  'test/design-guards.test.js'
];

const res = spawnSync(process.execPath, ['--test', ...coreFiles, ...advFiles], {
  cwd: root,
  stdio: 'inherit'
});
process.exit(res.status === null ? 1 : res.status);
