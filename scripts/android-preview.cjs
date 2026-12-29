// Local, test-signed release variant. Store builds use the production EAS profile.
const { spawnSync } = require('node:child_process');
const { copyFileSync, mkdirSync } = require('node:fs');
const { version } = require('../package.json');

const tasks = [':app:assembleRelease', '-PreactNativeArchitectures=arm64-v8a,x86_64', '--max-workers=4'];
const [command, ...args] = process.platform === 'win32'
  ? ['cmd.exe', '/d', '/c', 'gradlew.bat', ...tasks]
  : ['./gradlew', ...tasks];
const result = spawnSync(command, args, {
  cwd: 'android',
  stdio: 'inherit',
  env: { ...process.env, NODE_ENV: 'production' },
});
if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
mkdirSync('builds', { recursive: true });
const apk = 'builds/Kickfox-' + version + '-preview.apk';
copyFileSync('android/app/build/outputs/apk/release/app-release.apk', apk);
console.log('Local preview with Android test signature saved to ' + apk);
