const { execSync } = require('child_process');
const path = require('path');
const fs = require('fs');

const plist = path.join(
  __dirname,
  '..',
  'node_modules',
  'electron',
  'dist',
  'Electron.app',
  'Contents',
  'Info.plist'
);

if (process.platform === 'darwin' && fs.existsSync(plist)) {
  const name = 'MD View';
  execSync(`/usr/libexec/PlistBuddy -c "Set :CFBundleName '${name}'" "${plist}"`);
  execSync(`/usr/libexec/PlistBuddy -c "Set :CFBundleDisplayName '${name}'" "${plist}"`);
}
