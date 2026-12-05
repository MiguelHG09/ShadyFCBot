const { execSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const cfgPath = path.resolve(__dirname, '..', 'repo-config.json');
let current = { repo: '' };
if (fs.existsSync(cfgPath)) {
  try {
    current = JSON.parse(fs.readFileSync(cfgPath, 'utf8'));
  } catch {}
}

try {
  const remote = execSync('git remote get-url origin', {
    cwd: path.resolve(__dirname, '..'),
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
  const m = remote.match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i);
  if (m) {
    current.repo = `${m[1]}/${m[2]}`;
    fs.writeFileSync(cfgPath, JSON.stringify(current, null, 2) + '\n', 'utf8');
  }
} catch {
  // Aun no tiene remote origin configurado, mantiene repo-config.json actual
}
