import { execFileSync, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createAutomaticSqliteBackup, getSettings, updateSettings } from './db.js';
import { stopLocalEngine } from './aiEngine.js';
import { shutdownWindowsGuards } from './windowsUtils.js';
import { RESTART_EXIT_CODE } from './supervisor.js';
import { RELEASE_PUBLIC_KEY } from './releasePublicKey.js';

const ROOT_DIR = process.cwd();
const TEMP_UPDATE_DIR = path.join(ROOT_DIR, 'data', 'temp_update');

/**
 * Lo que trae una actualizacion. Debe coincidir con PAYLOAD_* de scripts/release.cjs.
 * JAMAS se tocan data/ (guias, ajustes, sesion de WhatsApp), models/ ni runtime/.
 */
export const PAYLOAD_DIRS = ['dist-server', 'dist-public', 'public'];
export const PAYLOAD_FILES = [
  'version.json',
  'repo-config.json',
  'Abrir ShadyFC.vbs',
  'Actualizar ShadyFC.bat',
  'Detener ShadyFC.bat',
  'LEEME - Guia para Daniel.txt',
  'scripts/ensure-runtime.ps1',
];
const MANIFEST_FILE = 'release-manifest.json';
const SIGNATURE_FILE = 'release-manifest.sig';
// En Windows estos archivos necesitan fin de linea CRLF
const CRLF_EXTENSIONS = new Set(['.bat', '.vbs', '.txt', '.ps1']);
// Para el hash se ignora la diferencia CRLF/LF (GitHub y Git pueden cambiarla en el camino)
const TEXT_EXTENSIONS = new Set(['.bat', '.vbs', '.txt', '.ps1', '.json', '.html', '.js', '.cjs', '.css', '.svg', '.md']);

const OBSOLETE_ROOT_FILES = ['Iniciar ShadyFC.bat', 'Iniciar ShadyFC (Sin Consola).vbs'];

export class UpdateVerificationError extends Error {
  constructor(message: string, public readonly unsigned = false) {
    super(message);
  }
}

export function getCurrentAppVersion(): string {
  try {
    const raw = fs.readFileSync(path.join(ROOT_DIR, 'version.json'), 'utf8');
    const parsed = JSON.parse(raw) as { version?: string };
    return parsed.version || '1.1.0';
  } catch {
    return '1.1.0';
  }
}

export function isUpdateSigningEnabled(): boolean {
  return RELEASE_PUBLIC_KEY.trim().length > 0;
}

export function getConfiguredRepoSlug(): string {
  const settings = getSettings();
  if (settings.updateRepoUrl && settings.updateRepoUrl.trim()) {
    return settings.updateRepoUrl.trim();
  }
  try {
    const raw = fs.readFileSync(path.join(ROOT_DIR, 'repo-config.json'), 'utf8');
    const parsed = JSON.parse(raw) as { repo?: string };
    if (parsed.repo && parsed.repo.trim()) {
      updateSettings({ updateRepoUrl: parsed.repo.trim() });
      return parsed.repo.trim();
    }
  } catch {
    // ignore
  }
  return '';
}

/** true si `remote` es una version mas nueva que `current` (semver simple: 1.2.10 > 1.2.9). */
export function isNewerVersion(remote: string, current: string): boolean {
  const parse = (v: string) => v.replace(/^v/i, '').split('.').map((p) => parseInt(p, 10) || 0);
  const a = parse(remote);
  const b = parse(current);
  for (let i = 0; i < Math.max(a.length, b.length); i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    if (x !== y) return x > y;
  }
  return false;
}

function parseGithubOwnerRepo(repoOrUrl: string): { owner: string; repo: string } | null {
  const clean = repoOrUrl.trim().replace(/\/+$/, '');
  const m = clean.match(/^(?:https?:\/\/github\.com\/)?([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i);
  if (!m) return null;
  return { owner: m[1], repo: m[2] };
}

/** Clave de solo lectura para un repositorio privado (vacia = repositorio publico). */
function getAccessToken(): string {
  return (getSettings().updateAccessToken || '').trim();
}

function githubAuthHeaders(token: string): Record<string, string> {
  return token ? { Authorization: `Bearer ${token}`, 'X-GitHub-Api-Version': '2022-11-28' } : {};
}

function describeHttpError(status: number, slug: string, token: string): string {
  if (status === 401) return 'La clave de actualizaciones no es válida o venció. Pedile una nueva a Miguel.';
  if (status === 404 || status === 403) {
    return token
      ? `No se encontró ${slug} con esta clave. Revisá que la clave tenga acceso a ese repositorio.`
      : `No se pudo leer ${slug} (HTTP ${status}). Si el repositorio es privado, falta la clave de actualizaciones.`;
  }
  return `GitHub respondió HTTP ${status} para ${slug}.`;
}

export async function checkRemoteGithubVersion(overrideRepoUrl?: string): Promise<{
  configured: boolean;
  repoSlug: string;
  currentVersion: string;
  remoteVersion: string | null;
  hasUpdate: boolean;
  message: string;
}> {
  const currentVersion = getCurrentAppVersion();
  const repoSlug = (overrideRepoUrl ?? getConfiguredRepoSlug()).trim();
  if (!repoSlug) {
    return {
      configured: false,
      repoSlug: '',
      currentVersion,
      remoteVersion: null,
      hasUpdate: false,
      message: 'Falta indicar de dónde bajar las actualizaciones (Ajustes → Opciones técnicas).',
    };
  }

  const gh = parseGithubOwnerRepo(repoSlug);
  if (!gh) {
    return {
      configured: true,
      repoSlug,
      currentVersion,
      remoteVersion: null,
      hasUpdate: false,
      message: 'El repositorio debe tener el formato usuario/repositorio de GitHub.',
    };
  }

  const slug = `${gh.owner}/${gh.repo}`;
  const token = getAccessToken();
  try {
    const res = token
      ? await fetch(`https://api.github.com/repos/${slug}/contents/version.json?ref=main`, {
          headers: { ...githubAuthHeaders(token), Accept: 'application/vnd.github.raw+json' },
          signal: AbortSignal.timeout(15_000),
        })
      : await fetch(`https://raw.githubusercontent.com/${slug}/main/version.json?t=${Date.now()}`, {
          signal: AbortSignal.timeout(15_000),
        });
    if (!res.ok) {
      return {
        configured: true,
        repoSlug: slug,
        currentVersion,
        remoteVersion: null,
        hasUpdate: false,
        message: describeHttpError(res.status, slug, token),
      };
    }
    const data = (await res.json()) as { version?: string };
    const remoteVersion = data.version || currentVersion;
    const hasUpdate = isNewerVersion(remoteVersion, currentVersion);
    return {
      configured: true,
      repoSlug: slug,
      currentVersion,
      remoteVersion,
      hasUpdate,
      message: hasUpdate
        ? `Nueva version disponible: v${remoteVersion} (actual: v${currentVersion}).`
        : `Ya tenes la ultima version instalada (v${currentVersion}).`,
    };
  } catch (err) {
    return {
      configured: true,
      repoSlug: slug,
      currentVersion,
      remoteVersion: null,
      hasUpdate: false,
      message: err instanceof Error ? `Sin conexión a GitHub: ${err.message}` : 'Sin conexion a GitHub.',
    };
  }
}

// ---------- Verificacion de la firma ----------

/** Hash SHA-256 de un archivo de la actualizacion (ignora CRLF/LF en archivos de texto). */
export function hashReleaseFile(relPath: string, content: Buffer): string {
  const ext = path.extname(relPath).toLowerCase();
  const data = TEXT_EXTENSIONS.has(ext)
    ? Buffer.from(content.toString('latin1').replace(/\r\n/g, '\n'), 'latin1')
    : content;
  return crypto.createHash('sha256').update(data).digest('hex');
}

function listFilesRecursive(dir: string, base = dir): string[] {
  if (!fs.existsSync(dir)) return [];
  const out: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...listFilesRecursive(full, base));
    else if (entry.isFile()) out.push(path.relative(base, full).split(path.sep).join('/'));
  }
  return out;
}

/** Archivos de la actualizacion presentes en `sourceDir` (rutas con "/"). */
export function collectPayloadFiles(sourceDir: string): string[] {
  const files: string[] = [];
  for (const dir of PAYLOAD_DIRS) {
    for (const rel of listFilesRecursive(path.join(sourceDir, dir))) files.push(`${dir}/${rel}`);
  }
  for (const f of PAYLOAD_FILES) {
    if (fs.existsSync(path.join(sourceDir, f))) files.push(f);
  }
  return files.sort();
}

/**
 * Comprueba que la actualizacion venga firmada con la llave de Miguel y que ningun archivo
 * haya sido cambiado. Devuelve la version que trae el paquete.
 */
export function verifyReleaseFolder(sourceDir: string, opts: { allowUnsigned?: boolean } = {}): string {
  const versionPath = path.join(sourceDir, 'version.json');
  const packageVersion = fs.existsSync(versionPath)
    ? (JSON.parse(fs.readFileSync(versionPath, 'utf8')) as { version?: string }).version || ''
    : '';

  if (!isUpdateSigningEnabled()) return packageVersion; // version de desarrollo

  const manifestPath = path.join(sourceDir, MANIFEST_FILE);
  const sigPath = path.join(sourceDir, SIGNATURE_FILE);
  if (!fs.existsSync(manifestPath) || !fs.existsSync(sigPath)) {
    if (opts.allowUnsigned) return packageVersion;
    throw new UpdateVerificationError('Esta actualización no trae la firma de Miguel: no se instaló.', true);
  }

  const manifestBytes = Buffer.from(fs.readFileSync(manifestPath, 'latin1').replace(/\r\n/g, '\n'), 'latin1');
  const signature = Buffer.from(fs.readFileSync(sigPath, 'utf8').trim(), 'base64');
  let valid = false;
  try {
    valid = crypto.verify(null, manifestBytes, RELEASE_PUBLIC_KEY, signature);
  } catch {
    valid = false;
  }
  if (!valid) {
    throw new UpdateVerificationError('La firma de la actualización no es válida (pudo ser modificada): no se instaló.');
  }

  const manifest = JSON.parse(manifestBytes.toString('utf8')) as { version?: string; files?: Record<string, string> };
  const expected = manifest.files || {};
  if (!manifest.version || manifest.version !== packageVersion) {
    throw new UpdateVerificationError('La versión del paquete no coincide con la firmada: no se instaló.');
  }
  const present = collectPayloadFiles(sourceDir);
  for (const rel of present) {
    const want = expected[rel];
    if (!want) throw new UpdateVerificationError(`El archivo "${rel}" no está en la lista firmada: no se instaló.`);
    const got = hashReleaseFile(rel, fs.readFileSync(path.join(sourceDir, rel)));
    if (got !== want) throw new UpdateVerificationError(`El archivo "${rel}" fue modificado: no se instaló.`);
  }
  // Las carpetas se instalan completas (se borra lo que no viene): deben traer todos sus archivos firmados.
  // Un archivo suelto de la raiz que no venga en el paquete simplemente no se actualiza.
  for (const rel of Object.keys(expected)) {
    const dir = PAYLOAD_DIRS.find((d) => rel.startsWith(`${d}/`));
    const dirIncluded = dir ? present.some((p) => p.startsWith(`${dir}/`)) : false;
    if (dirIncluded && !present.includes(rel)) {
      throw new UpdateVerificationError(`Falta el archivo firmado "${rel}": no se instaló.`);
    }
  }
  return packageVersion;
}

// ---------- Instalacion ----------

function writeFileForWindows(src: string, dst: string): void {
  fs.mkdirSync(path.dirname(dst), { recursive: true });
  if (CRLF_EXTENSIONS.has(path.extname(dst).toLowerCase())) {
    const text = fs.readFileSync(src, 'latin1').replace(/\r\n/g, '\n').replace(/\n/g, '\r\n');
    fs.writeFileSync(dst, text, 'latin1');
  } else {
    fs.copyFileSync(src, dst);
  }
}

/** Copia una carpeta y borra lo que ya no viene en la version nueva (sin dejar archivos viejos). */
function syncFolder(srcDir: string, dstDir: string): void {
  const incoming = new Set(listFilesRecursive(srcDir));
  for (const rel of incoming) {
    writeFileForWindows(path.join(srcDir, rel), path.join(dstDir, rel));
  }
  for (const rel of listFilesRecursive(dstDir)) {
    if (!incoming.has(rel)) {
      try {
        fs.rmSync(path.join(dstDir, rel), { force: true });
      } catch {
        // si esta en uso, se limpia en la proxima
      }
    }
  }
}

function locatePackageRoot(extractedRoot: string): string {
  const entries = fs.readdirSync(extractedRoot);
  if (entries.length === 1) {
    const single = path.join(extractedRoot, entries[0]);
    if (fs.statSync(single).isDirectory()) return single;
  }
  return extractedRoot;
}

function applyExtractedFolderSafely(extractedRoot: string, opts: { allowUnsigned?: boolean; requireNewer?: boolean }): string {
  const sourceDir = locatePackageRoot(extractedRoot);
  const packageVersion = verifyReleaseFolder(sourceDir, opts);
  if (opts.requireNewer && packageVersion && !isNewerVersion(packageVersion, getCurrentAppVersion())) {
    throw new UpdateVerificationError(`El paquete trae v${packageVersion}, que no es más nueva que la instalada.`);
  }

  // Respaldo automatico de la base de datos de Daniel (guias, tono, ajustes)
  createAutomaticSqliteBackup();

  let copiedSomething = false;
  for (const folder of PAYLOAD_DIRS) {
    const srcFolder = path.join(sourceDir, folder);
    if (fs.existsSync(srcFolder) && fs.statSync(srcFolder).isDirectory()) {
      syncFolder(srcFolder, path.join(ROOT_DIR, folder));
      copiedSomething = true;
    }
  }
  if (!copiedSomething) {
    throw new Error(
      'El paquete no incluye dist-server ni dist-public. Publicá la actualización con "Subir Cambios a GitHub.bat".'
    );
  }
  for (const file of PAYLOAD_FILES) {
    const srcFile = path.join(sourceDir, file);
    if (fs.existsSync(srcFile) && fs.statSync(srcFile).isFile()) {
      writeFileForWindows(srcFile, path.join(ROOT_DIR, file));
    }
  }
  cleanupObsoleteFiles();
  return getCurrentAppVersion();
}

/**
 * Limpia restos de versiones anteriores (lanzadores duplicados, compilados viejos, bundles sin usar).
 * Se ejecuta al arrancar y despues de cada actualizacion.
 */
export function cleanupObsoleteFiles(): string[] {
  const removed: string[] = [];
  const tryRemove = (p: string) => {
    try {
      fs.rmSync(p, { force: true });
      removed.push(path.relative(ROOT_DIR, p));
    } catch {
      // ignore
    }
  };

  // Lanzadores viejos: si alguien tenia un acceso directo a ellos, quedan como puente a "Abrir ShadyFC.vbs"
  const vbsBridge =
    "' Acceso de una version anterior: ahora abre \"Abrir ShadyFC.vbs\"\r\n" +
    'Set sh = CreateObject("WScript.Shell")\r\n' +
    'dir = CreateObject("Scripting.FileSystemObject").GetParentFolderName(WScript.ScriptFullName)\r\n' +
    'sh.Run "wscript.exe """ & dir & "\\Abrir ShadyFC.vbs""", 1, False\r\n';
  const batBridge = '@echo off\r\nrem Acceso de una version anterior: ahora abre "Abrir ShadyFC.vbs"\r\nstart "" wscript.exe "%~dp0Abrir ShadyFC.vbs"\r\n';
  for (const name of OBSOLETE_ROOT_FILES) {
    const p = path.join(ROOT_DIR, name);
    if (!fs.existsSync(p)) continue;
    const bridge = name.endsWith('.vbs') ? vbsBridge : batBridge;
    try {
      if (fs.readFileSync(p, 'latin1') !== bridge) fs.writeFileSync(p, bridge, 'latin1');
    } catch {
      // ignore
    }
  }

  // dist-server: solo se usa server.cjs (los .js sueltos eran compilados viejos)
  const distServer = path.join(ROOT_DIR, 'dist-server');
  if (fs.existsSync(path.join(distServer, 'server.cjs'))) {
    for (const f of fs.readdirSync(distServer)) {
      if (f.endsWith('.js')) tryRemove(path.join(distServer, f));
    }
  }

  // dist-public/assets: bundles que el index.html actual ya no usa
  const indexHtml = path.join(ROOT_DIR, 'dist-public', 'index.html');
  const assetsDir = path.join(ROOT_DIR, 'dist-public', 'assets');
  if (fs.existsSync(indexHtml) && fs.existsSync(assetsDir)) {
    const html = fs.readFileSync(indexHtml, 'utf8');
    for (const f of fs.readdirSync(assetsDir)) {
      if (!html.includes(f)) tryRemove(path.join(assetsDir, f));
    }
  }
  return removed;
}

function extractZip(zipPath: string, extractPath: string): void {
  fs.mkdirSync(extractPath, { recursive: true });
  if (process.platform === 'win32') {
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -Path '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractPath.replace(/'/g, "''")}' -Force`,
      ],
      { windowsHide: true, timeout: 60000 }
    );
  } else {
    execFileSync('unzip', ['-o', '-q', zipPath, '-d', extractPath], { timeout: 60000 });
  }
}

export function scheduleSelfRestart(): void {
  setTimeout(() => {
    stopLocalEngine('reinicio por actualizacion');
    shutdownWindowsGuards();

    // Con vigilante: basta con salir con el codigo de reinicio y el vigilante abre la version nueva
    if (process.env.SHADYFC_SUPERVISED === '1') {
      process.exit(RESTART_EXIT_CODE);
    }

    if (process.platform === 'win32') {
      const nodeBin = fs.existsSync(path.join(ROOT_DIR, 'runtime', 'node', 'node.exe'))
        ? path.join(ROOT_DIR, 'runtime', 'node', 'node.exe')
        : process.execPath;
      const serverScript = path.join(ROOT_DIR, 'dist-server', 'server.cjs');

      // windowsVerbatimArguments: sin esto Node escapa las comillas como \" y cmd.exe no las entiende
      const restarter = spawn(
        'cmd.exe',
        ['/c', `ping 127.0.0.1 -n 3 >nul && "${nodeBin}" "${serverScript}" --supervisor`],
        {
          cwd: ROOT_DIR,
          detached: true,
          windowsHide: true,
          windowsVerbatimArguments: true,
          stdio: 'ignore',
        }
      );
      restarter.unref();
    }
    process.exit(0);
  }, 900);
}

export async function applyOnlineUpdate(overrideRepoUrl?: string): Promise<{ newVersion: string }> {
  const repo = (overrideRepoUrl ?? getConfiguredRepoSlug()).trim();
  const gh = parseGithubOwnerRepo(repo);
  if (!gh) {
    throw new Error('Solo se aceptan actualizaciones desde GitHub (usuario/repositorio). Para otro origen usá "Update Manual (.zip)".');
  }
  const slug = `${gh.owner}/${gh.repo}`;
  const token = getAccessToken();
  const zipUrl = token
    ? `https://api.github.com/repos/${slug}/zipball/main`
    : `https://github.com/${slug}/archive/refs/heads/main.zip`;

  fs.rmSync(TEMP_UPDATE_DIR, { recursive: true, force: true });
  fs.mkdirSync(TEMP_UPDATE_DIR, { recursive: true });
  const zipPath = path.join(TEMP_UPDATE_DIR, 'update.zip');
  const extractPath = path.join(TEMP_UPDATE_DIR, 'extracted');

  try {
    const res = await fetch(zipUrl, {
      redirect: 'follow',
      headers: token ? { ...githubAuthHeaders(token), Accept: 'application/vnd.github+json' } : {},
      signal: AbortSignal.timeout(120_000),
    });
    if (!res.ok) throw new Error(describeHttpError(res.status, slug, token));
    fs.writeFileSync(zipPath, Buffer.from(await res.arrayBuffer()));
    extractZip(zipPath, extractPath);
    const newVersion = applyExtractedFolderSafely(extractPath, { requireNewer: true });
    return { newVersion };
  } finally {
    fs.rmSync(TEMP_UPDATE_DIR, { recursive: true, force: true });
  }
}

export async function applyLocalZipBase64Update(
  base64Zip: string,
  opts: { allowUnsigned?: boolean } = {}
): Promise<{ newVersion: string }> {
  fs.rmSync(TEMP_UPDATE_DIR, { recursive: true, force: true });
  fs.mkdirSync(TEMP_UPDATE_DIR, { recursive: true });
  const cleanB64 = base64Zip.replace(/^data:.*?;base64,/, '');
  const zipPath = path.join(TEMP_UPDATE_DIR, 'local_update.zip');
  const extractPath = path.join(TEMP_UPDATE_DIR, 'extracted');
  try {
    fs.writeFileSync(zipPath, Buffer.from(cleanB64, 'base64'));
    extractZip(zipPath, extractPath);
    const newVersion = applyExtractedFolderSafely(extractPath, { allowUnsigned: opts.allowUnsigned });
    return { newVersion };
  } finally {
    fs.rmSync(TEMP_UPDATE_DIR, { recursive: true, force: true });
  }
}

/** Modo "--update" (lo usa "Actualizar ShadyFC.bat"). Codigos: 0 actualizado, 2 ya estaba al dia, 1 error. */
export async function runUpdateFromCommandLine(): Promise<void> {
  try {
    const info = await checkRemoteGithubVersion();
    console.log(info.message);
    if (!info.hasUpdate) process.exit(info.remoteVersion ? 2 : 1);
    const result = await applyOnlineUpdate();
    console.log(`Actualizado a v${result.newVersion}.`);
    process.exit(0);
  } catch (err) {
    console.error(`[ERROR] ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }
}
