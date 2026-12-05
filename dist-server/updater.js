import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createAutomaticSqliteBackup, getSettings, updateSettings } from './db.js';
import { stopLocalEngine } from './aiEngine.js';
import { shutdownWindowsGuards } from './windowsUtils.js';
const ROOT_DIR = process.cwd();
const TEMP_UPDATE_DIR = path.join(ROOT_DIR, 'data', 'temp_update');
export function getCurrentAppVersion() {
    try {
        const raw = fs.readFileSync(path.join(ROOT_DIR, 'version.json'), 'utf8');
        const parsed = JSON.parse(raw);
        return parsed.version || '1.1.0';
    }
    catch {
        return '1.1.0';
    }
}
export function getConfiguredRepoSlug() {
    const settings = getSettings();
    if (settings.updateRepoUrl && settings.updateRepoUrl.trim()) {
        return settings.updateRepoUrl.trim();
    }
    try {
        const raw = fs.readFileSync(path.join(ROOT_DIR, 'repo-config.json'), 'utf8');
        const parsed = JSON.parse(raw);
        if (parsed.repo && parsed.repo.trim()) {
            updateSettings({ updateRepoUrl: parsed.repo.trim() });
            return parsed.repo.trim();
        }
    }
    catch {
        // ignore
    }
    return '';
}
function parseGithubOwnerRepo(repoOrUrl) {
    const clean = repoOrUrl.trim().replace(/\/+$/, '');
    const m = clean.match(/^(?:https?:\/\/github\.com\/)?([^/\s]+)\/([^/\s]+?)(?:\.git)?$/i);
    if (!m)
        return null;
    return { owner: m[1], repo: m[2] };
}
function normalizeGithubZipUrl(repoOrUrl) {
    const clean = repoOrUrl.trim().replace(/\/+$/, '');
    if (!clean) {
        throw new Error('Ingresa una sola vez el nombre de tu repositorio GitHub (ej: usuario/shadyfc-chatbot) en Centro de Mando.');
    }
    if (clean.endsWith('.zip')) {
        return clean;
    }
    const gh = parseGithubOwnerRepo(clean);
    if (gh) {
        return `https://github.com/${gh.owner}/${gh.repo}/archive/refs/heads/main.zip`;
    }
    return clean;
}
export async function checkRemoteGithubVersion(overrideRepoUrl) {
    const currentVersion = getCurrentAppVersion();
    const repoSlug = (overrideRepoUrl ?? getConfiguredRepoSlug()).trim();
    if (!repoSlug) {
        return {
            configured: false,
            repoSlug: '',
            currentVersion,
            remoteVersion: null,
            hasUpdate: false,
            message: 'Falta indicar el repositorio GitHub en Centro de Mando.',
        };
    }
    const gh = parseGithubOwnerRepo(repoSlug);
    if (!gh) {
        return {
            configured: true,
            repoSlug,
            currentVersion,
            remoteVersion: null,
            hasUpdate: true,
            message: 'Enlace personalizado listo para descargar.',
        };
    }
    try {
        const url = `https://raw.githubusercontent.com/${gh.owner}/${gh.repo}/main/version.json?t=${Date.now()}`;
        const res = await fetch(url);
        if (!res.ok) {
            return {
                configured: true,
                repoSlug: `${gh.owner}/${gh.repo}`,
                currentVersion,
                remoteVersion: null,
                hasUpdate: false,
                message: `No se pudo leer version.json en ${gh.owner}/${gh.repo} (HTTP ${res.status}). Verifica que el repo sea publico y rama main.`,
            };
        }
        const data = (await res.json());
        const remoteVersion = data.version || currentVersion;
        const hasUpdate = remoteVersion !== currentVersion;
        return {
            configured: true,
            repoSlug: `${gh.owner}/${gh.repo}`,
            currentVersion,
            remoteVersion,
            hasUpdate,
            message: hasUpdate
                ? `Nueva version disponible: v${remoteVersion} (actual: v${currentVersion}).`
                : `Ya tenes la ultima version instalada (v${currentVersion}).`,
        };
    }
    catch (err) {
        return {
            configured: true,
            repoSlug,
            currentVersion,
            remoteVersion: null,
            hasUpdate: false,
            message: err instanceof Error ? err.message : 'Sin conexion a GitHub.',
        };
    }
}
function applyExtractedFolderSafely(extractedRoot) {
    // 1. Respaldo automatico de toda la base de datos de Daniel (guias, tono, WhatsApp, tema)
    createAutomaticSqliteBackup();
    let sourceDir = extractedRoot;
    const entries = fs.readdirSync(extractedRoot);
    if (entries.length === 1) {
        const singlePath = path.join(extractedRoot, entries[0]);
        if (fs.statSync(singlePath).isDirectory()) {
            sourceDir = singlePath;
        }
    }
    // 2. SOLO actualiza interfaz y servidor compilado. JAMAS toca data/, models/ ni runtime/
    const allowedTargets = ['dist-server', 'dist-public', 'public'];
    let copiedSomething = false;
    for (const folder of allowedTargets) {
        const srcFolder = path.join(sourceDir, folder);
        const dstFolder = path.join(ROOT_DIR, folder);
        if (fs.existsSync(srcFolder) && fs.statSync(srcFolder).isDirectory()) {
            fs.cpSync(srcFolder, dstFolder, { recursive: true, force: true });
            copiedSomething = true;
        }
    }
    const rootFilesToCopy = [
        'version.json',
        'repo-config.json',
        'Abrir ShadyFC.vbs',
        'Actualizar ShadyFC.bat',
        'Iniciar ShadyFC (Sin Consola).vbs',
        'Iniciar ShadyFC.bat',
        'Detener ShadyFC.bat',
    ];
    for (const file of rootFilesToCopy) {
        const srcFile = path.join(sourceDir, file);
        if (fs.existsSync(srcFile) && fs.statSync(srcFile).isFile()) {
            fs.copyFileSync(srcFile, path.join(ROOT_DIR, file));
        }
    }
    if (!copiedSomething) {
        throw new Error('El repositorio descargado no incluye dist-server ni dist-public. Asegurate de correr npm run build antes de hacer git push.');
    }
    return getCurrentAppVersion();
}
export function scheduleSelfRestart() {
    setTimeout(() => {
        stopLocalEngine('reinicio por actualizacion');
        shutdownWindowsGuards();
        if (process.platform === 'win32') {
            const nodeBin = fs.existsSync(path.join(ROOT_DIR, 'runtime', 'node', 'node.exe'))
                ? path.join(ROOT_DIR, 'runtime', 'node', 'node.exe')
                : process.execPath;
            const serverScript = fs.existsSync(path.join(ROOT_DIR, 'dist-server', 'server.cjs'))
                ? path.join(ROOT_DIR, 'dist-server', 'server.cjs')
                : path.join(ROOT_DIR, 'dist-server', 'index.js');
            const restarter = spawn('cmd.exe', [
                '/c',
                `ping 127.0.0.1 -n 3 >nul && "${nodeBin}" "${serverScript}" > "${path.join(ROOT_DIR, 'data', 'server.log')}" 2>&1`,
            ], {
                cwd: ROOT_DIR,
                detached: true,
                windowsHide: true,
                stdio: 'ignore',
            });
            restarter.unref();
        }
        process.exit(0);
    }, 900);
}
export async function applyOnlineUpdate(overrideRepoUrl) {
    const zipUrl = normalizeGithubZipUrl(overrideRepoUrl ?? getConfiguredRepoSlug());
    fs.rmSync(TEMP_UPDATE_DIR, { recursive: true, force: true });
    fs.mkdirSync(TEMP_UPDATE_DIR, { recursive: true });
    const zipPath = path.join(TEMP_UPDATE_DIR, 'update.zip');
    const extractPath = path.join(TEMP_UPDATE_DIR, 'extracted');
    const res = await fetch(zipUrl, { redirect: 'follow' });
    if (!res.ok) {
        throw new Error(`No se pudo descargar desde GitHub (HTTP ${res.status}). Verifica que el repositorio sea publico.`);
    }
    const arrayBuf = await res.arrayBuffer();
    fs.writeFileSync(zipPath, Buffer.from(arrayBuf));
    fs.mkdirSync(extractPath, { recursive: true });
    execFileSync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -Path '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractPath.replace(/'/g, "''")}' -Force`,
    ], { windowsHide: true, timeout: 30000 });
    const newVersion = applyExtractedFolderSafely(extractPath);
    fs.rmSync(TEMP_UPDATE_DIR, { recursive: true, force: true });
    return { newVersion };
}
export async function applyLocalZipBase64Update(base64Zip) {
    fs.rmSync(TEMP_UPDATE_DIR, { recursive: true, force: true });
    fs.mkdirSync(TEMP_UPDATE_DIR, { recursive: true });
    const cleanB64 = base64Zip.replace(/^data:.*?;base64,/, '');
    const zipPath = path.join(TEMP_UPDATE_DIR, 'local_update.zip');
    const extractPath = path.join(TEMP_UPDATE_DIR, 'extracted');
    fs.writeFileSync(zipPath, Buffer.from(cleanB64, 'base64'));
    fs.mkdirSync(extractPath, { recursive: true });
    execFileSync('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        `Expand-Archive -Path '${zipPath.replace(/'/g, "''")}' -DestinationPath '${extractPath.replace(/'/g, "''")}' -Force`,
    ], { windowsHide: true, timeout: 30000 });
    const newVersion = applyExtractedFolderSafely(extractPath);
    fs.rmSync(TEMP_UPDATE_DIR, { recursive: true, force: true });
    return { newVersion };
}
