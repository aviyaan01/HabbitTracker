// ===================================================================
// FIRESTORE RULES TEST RUNNER
// Configures local Java environment and executes emulator rules tests
// ===================================================================

const cp = require('child_process');
const path = require('path');
const fs = require('fs');

// Auto-detect JDK/JBR on system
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
  console.log(`[Firestore Rules Test] Using Java from: ${selectedJavaDir}`);
}

console.log('[Firestore Rules Test] Launching Firestore Emulator & running test/firestore-rules.test.js...\n');

const npxExecutable = process.platform === 'win32' ? 'npx.cmd' : 'npx';

// Run firebase emulators:exec on Windows with npx
const child = cp.spawn(
  npxExecutable,
  ['--yes', 'firebase-tools@13.35.1', 'emulators:exec', '--only', 'firestore', '--', '"node --test test/firestore-rules.test.js"'],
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
