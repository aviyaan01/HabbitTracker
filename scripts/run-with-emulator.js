const cp = require('child_process');
const path = require('path');
const fs = require('fs');

const candidateJavaPaths = [
  'C:\\Program Files\\JetBrains\\IntelliJ IDEA 2026.2.3\\jbr\\bin',
  'C:\\Program Files\\Android\\Android Studio\\jbr\\bin',
  'C:\\Program Files\\Java\\jdk-21\\bin',
  'C:\\Program Files\\Java\\jdk-17\\bin'
];

let selectedJavaDir = null;
for (const cand of candidateJavaPaths) {
  if (fs.existsSync(path.join(cand, 'java.exe'))) {
    selectedJavaDir = cand;
    break;
  }
}

const env = { ...process.env };
const existingPath = process.env.PATH || process.env.Path || '';
const pathWithJava = selectedJavaDir ? `${selectedJavaDir};${existingPath}` : existingPath;
env.PATH = pathWithJava;
env.Path = pathWithJava;

if (selectedJavaDir) {
  env.JAVA_HOME = path.dirname(selectedJavaDir);
}

const commandToRun = process.argv.slice(2).join(' ') || 'node scripts/migrate-database.js --target=firestore';
console.log(`[Emulator Runner] Running: "${commandToRun}" with Firestore Emulator...\n`);

const npxExecutable = process.platform === 'win32' ? 'npx.cmd' : 'npx';

const child = cp.spawn(
  npxExecutable,
  ['firebase', 'emulators:exec', '--only', 'firestore', '--', `"${commandToRun}"`],
  {
    cwd: path.resolve(__dirname, '..'),
    env: env,
    shell: true,
    stdio: 'inherit'
  }
);

child.on('exit', (code) => {
  process.exit(code || 0);
});
