'use strict';

const fs = require('fs');
const path = require('path');
const { spawnSync } = require('child_process');

const dir = path.resolve(__dirname, '..', 'test', 'adversarial');
const files = fs.readdirSync(dir)
  .filter(f => f.endsWith('.test.js'))
  .sort()
  .map(f => path.join('test', 'adversarial', f));

if (files.length === 0) {
  console.error('No adversarial test files found.');
  process.exit(1);
}

const args = ['--test', ...files];
const res = spawnSync(process.execPath, args, {
  cwd: path.resolve(__dirname, '..'),
  stdio: 'inherit'
});
process.exit(res.status === null ? 1 : res.status);
