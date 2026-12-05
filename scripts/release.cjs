/**
 * Herramienta de publicacion de ShadyFC (solo se usa en la PC de Miguel, desde los .bat).
 *   node scripts/release.cjs bump   -> sube la version (1.1.1 -> 1.1.2)
 *   node scripts/release.cjs build  -> instala dependencias si hace falta, compila y FIRMA la version
 *
 * La firma: una llave privada que vive solo en esta PC (%USERPROFILE%\.shadyfc\release-signing-key.pem)
 * firma la lista de archivos de cada version. La app de Daniel trae la llave publica y rechaza
 * cualquier actualizacion que no venga firmada por esta llave.
 */
const { execSync } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const ROOT = path.resolve(__dirname, '..');
// Debe coincidir con PAYLOAD_DIRS / PAYLOAD_FILES / TEXT_EXTENSIONS de server/updater.ts
const PAYLOAD_DIRS = ['dist-server', 'dist-public', 'public'];
const PAYLOAD_FILES = [
  'version.json',
  'repo-config.json',
  'Abrir ShadyFC.vbs',
  'Actualizar ShadyFC.bat',
  'Detener ShadyFC.bat',
  'LEEME - Guia para Daniel.txt',
  'scripts/ensure-runtime.ps1',
];
const TEXT_EXTENSIONS = new Set(['.bat', '.vbs', '.txt', '.ps1', '.json', '.html', '.js', '.cjs', '.css', '.svg', '.md']);

const KEY_PATH = process.env.SHADYFC_SIGNING_KEY || path.join(os.homedir(), '.shadyfc', 'release-signing-key.pem');
const PUBLIC_KEY_TS = path.join(ROOT, 'server', 'releasePublicKey.ts');

function fail(msg) {
  console.error(`\n[ERROR] ${msg}\n`);
  process.exit(1);
}

function hashReleaseFile(relPath, content) {
  const ext = path.extname(relPath).toLowerCase();
  const data = TEXT_EXTENSIONS.has(ext) ? Buffer.from(content.toString('latin1').replace(/\r\n/g, '\n'), 'latin1') : content;
  return crypto.createHash('sha256').update(data).digest('hex');
}

function listFilesRecursive(dir, base = dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full, base));
    else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

function collectPayloadFiles(sourceDir) {
  const files = [];
  for (const dir of PAYLOAD_DIRS) {
    for (const rel of listFilesRecursive(path.join(sourceDir, dir))) files.push(`${dir}/${rel}`);
  }
  for (const f of PAYLOAD_FILES) {
    if (fs.existsSync(path.join(sourceDir, f))) files.push(f);
  }
  return files.sort();
}

function bump() {
  const p = path.join(ROOT, 'version.json');
  const v = JSON.parse(fs.readFileSync(p, 'utf8'));
  const parts = String(v.version || '0.0.0').split('.').map((n) => parseInt(n, 10) || 0);
  while (parts.length < 3) parts.push(0);
  parts[2] += 1;
  v.version = parts.join('.');
  v.updatedAt = new Date().toISOString().slice(0, 10);
  fs.writeFileSync(p, JSON.stringify(v, null, 2) + '\n');
  console.log(`Nueva version: ${v.version}`);
}

function ensureDependencies() {
  const lock = path.join(ROOT, 'package-lock.json');
  const stamp = path.join(ROOT, 'node_modules', '.shadyfc-lock-hash');
  const lockHash = crypto.createHash('sha256').update(fs.readFileSync(lock)).digest('hex');
  const current = fs.existsSync(stamp) ? fs.readFileSync(stamp, 'utf8').trim() : '';
  if (current === lockHash) return;
  console.log('Instalando dependencias (solo la primera vez o cuando cambian)...');
  try {
    execSync('npm ci --no-audit --no-fund', { cwd: ROOT, stdio: 'inherit' });
  } catch {
    fail('No se pudieron instalar las dependencias. Revisá tu conexión a internet y que Node.js esté instalado.');
  }
  fs.writeFileSync(stamp, lockHash);
}

function ensureSigningKey() {
  let created = false;
  if (!fs.existsSync(KEY_PATH)) {
    fs.mkdirSync(path.dirname(KEY_PATH), { recursive: true });
    const { privateKey } = crypto.generateKeyPairSync('ed25519');
    fs.writeFileSync(KEY_PATH, privateKey.export({ type: 'pkcs8', format: 'pem' }), { mode: 0o600 });
    created = true;
  }
  const privateKey = crypto.createPrivateKey(fs.readFileSync(KEY_PATH));
  const publicPem = crypto.createPublicKey(privateKey).export({ type: 'spki', format: 'pem' }).toString().trim();
  const ts =
    '// Llave publica con la que la app verifica que una actualizacion la publico Miguel.\n' +
    '// La escribe automaticamente scripts/release.cjs (al correr "Subir Cambios a GitHub.bat").\n' +
    '// Vacia = version de desarrollo: no se verifica la firma.\n' +
    `export const RELEASE_PUBLIC_KEY = \`${publicPem}\n\`;\n`;
  const existing = fs.existsSync(PUBLIC_KEY_TS) ? fs.readFileSync(PUBLIC_KEY_TS, 'utf8').replace(/\r\n/g, '\n') : '';
  if (existing !== ts) fs.writeFileSync(PUBLIC_KEY_TS, ts);
  if (created) {
    console.log('\n==============================================================');
    console.log('  Se creo tu llave de firma de actualizaciones en:');
    console.log(`  ${KEY_PATH}`);
    console.log('  GUARDA UNA COPIA (por ejemplo en tu gestor de contrasenas).');
    console.log('  Sin ella, la app de Daniel no acepta actualizaciones nuevas.');
    console.log('==============================================================\n');
  }
  return privateKey;
}

function cleanDistServer() {
  const dir = path.join(ROOT, 'dist-server');
  if (!fs.existsSync(dir)) return;
  for (const f of fs.readdirSync(dir)) {
    if (f !== 'server.cjs') fs.rmSync(path.join(dir, f), { recursive: true, force: true });
  }
}

function sign(privateKey) {
  const versionInfo = JSON.parse(fs.readFileSync(path.join(ROOT, 'version.json'), 'utf8'));
  const files = {};
  for (const rel of collectPayloadFiles(ROOT)) {
    files[rel] = hashReleaseFile(rel, fs.readFileSync(path.join(ROOT, rel)));
  }
  if (!files['dist-server/server.cjs']) fail('No se encontró dist-server/server.cjs: la compilación falló.');
  const manifest = JSON.stringify({ version: versionInfo.version, createdAt: new Date().toISOString(), files }, null, 2) + '\n';
  const signature = crypto.sign(null, Buffer.from(manifest, 'utf8'), privateKey).toString('base64');
  fs.writeFileSync(path.join(ROOT, 'release-manifest.json'), manifest);
  fs.writeFileSync(path.join(ROOT, 'release-manifest.sig'), signature + '\n');
  console.log(`Version ${versionInfo.version} firmada (${Object.keys(files).length} archivos).`);
}

function build() {
  ensureDependencies();
  const privateKey = ensureSigningKey();
  cleanDistServer();
  try {
    execSync('npm run build', { cwd: ROOT, stdio: 'inherit' });
  } catch {
    fail('Falló la compilación. Revisá los errores de arriba.');
  }
  sign(privateKey);
}

const cmd = process.argv[2];
if (cmd === 'bump') bump();
else if (cmd === 'build') build();
else if (cmd === 'sign') sign(ensureSigningKey());
else fail('Uso: node scripts/release.cjs bump | build');
