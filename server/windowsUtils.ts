import { execFile, execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getSettings } from './db.js';
import { getActiveGameDetected, setGamingState } from './aiEngine.js';

const BUILTIN_GAME_EXECUTABLES = new Set([
  'cs2.exe',
  'valorant-win64-shipping.exe',
  'fortniteclient-win64-shipping.exe',
  'fc26.exe',
  'fc25.exe',
  'fc24.exe',
  'eafc25.exe',
  'fifa23.exe',
  'cod.exe',
  'modernwarfare.exe',
  'r5apex.exe',
  'overwatch.exe',
  'league of legends.exe',
  'dota2.exe',
  'eldenring.exe',
  'cyberpunk2077.exe',
  'gta5.exe',
  'gtav.exe',
  'rdr2.exe',
  'helldivers2.exe',
  'marvelrivals-win64-shipping.exe',
  'rocketleague.exe',
  'baldursgate3.exe',
  'bg3.exe',
  'bg3_dx11.exe',
  'palworld-win64-shipping.exe',
  'monsterhunterwilds.exe',
  'blackmythwukong.exe',
  'b1-win64-shipping.exe',
  'minecraft.windows.exe',
  'javaw.exe',
]);

let keepAwakeProcess: ChildProcess | null = null;
let gameScanTimer: NodeJS.Timeout | null = null;
let isScanningProcesses = false;

export interface WindowsGuardStatus {
  autoStartSupported: boolean;
  autoStartEnabled: boolean;
  preventSleepActive: boolean;
  gameDetectorEnabled: boolean;
  detectedGame: string | null;
  lastScanAt: string | null;
}

let lastGameScanAt: string | null = null;

/**
 * Mantiene Windows despierto en segundo plano (incluso con sesión bloqueada Win+L),
 * usando ES_CONTINUOUS | ES_SYSTEM_REQUIRED (0x80000001) SIN ES_DISPLAY_REQUIRED,
 * permitiendo que el monitor físico sí se apague normalmente.
 */
/**
 * Las versiones anteriores dejaban el PowerShell anti-suspensión vivo si el servidor se cerraba
 * con "Detener ShadyFC.bat" (taskkill /F no mata procesos hijos): la PC nunca volvía a suspender.
 * Al arrancar limpiamos cualquiera que haya quedado huérfano.
 */
export function cleanupStaleSleepGuards(): void {
  if (process.platform !== 'win32') return;
  try {
    execFileSync(
      'powershell.exe',
      [
        '-NoProfile',
        '-NonInteractive',
        '-Command',
        "Get-CimInstance Win32_Process -Filter \"Name='powershell.exe'\" | Where-Object { $_.ProcessId -ne $PID -and $_.CommandLine -like '*SleepGuard*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }",
      ],
      { windowsHide: true, timeout: 10000, stdio: 'ignore' }
    );
  } catch {
    // no es critico
  }
}

export function syncPreventSleepState(): void {
  if (process.platform !== 'win32') return;
  const settings = getSettings();
  const shouldKeepAwake = settings.botEnabled && settings.preventSleepEnabled;

  if (shouldKeepAwake && !keepAwakeProcess) {
    const psScript = `
$code = @'
using System;
using System.Runtime.InteropServices;
public class SleepGuard {
  [DllImport("kernel32.dll", CharSet = CharSet.Auto, SetLastError = true)]
  public static extern uint SetThreadExecutionState(uint esFlags);
}
'@
Add-Type -TypeDefinition $code -Language CSharp
# 0x80000001 = ES_CONTINUOUS | ES_SYSTEM_REQUIRED (pantalla libre para apagarse)
[SleepGuard]::SetThreadExecutionState(2147483649) | Out-Null
# Se cierra solo si el servidor de ShadyFC (PID padre) deja de existir, aunque lo maten con taskkill /F
$parentPid = ${process.pid}
while ($true) {
  Start-Sleep -Seconds 30
  if (-not (Get-Process -Id $parentPid -ErrorAction SilentlyContinue)) { break }
  [SleepGuard]::SetThreadExecutionState(2147483649) | Out-Null
}
`.trim();

    keepAwakeProcess = spawn(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psScript],
      {
        windowsHide: true,
        stdio: 'ignore',
      }
    );
    keepAwakeProcess.unref();

    keepAwakeProcess.on('exit', () => {
      keepAwakeProcess = null;
    });
  } else if (!shouldKeepAwake && keepAwakeProcess) {
    try {
      keepAwakeProcess.kill('SIGTERM');
    } catch {
      // ignore
    }
    keepAwakeProcess = null;
  }
}

export function scanRunningGamesOnce(): Promise<string | null> {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve(null);
      return;
    }
    const settings = getSettings();
    if (!settings.gameDetectorEnabled) {
      setGamingState(null);
      resolve(null);
      return;
    }
    if (isScanningProcesses) {
      resolve(getActiveGameDetected());
      return;
    }

    isScanningProcesses = true;
    execFile(
      'tasklist.exe',
      ['/FO', 'CSV', '/NH'],
      { windowsHide: true, timeout: 4000, maxBuffer: 1024 * 1024 * 2 },
      (err, stdout) => {
        isScanningProcesses = false;
        lastGameScanAt = new Date().toISOString();
        if (err || !stdout) {
          resolve(getActiveGameDetected());
          return;
        }

        const customSet = new Set(
          (settings.customGameExecutables || []).map((e) =>
            e.trim().toLowerCase().endsWith('.exe')
              ? e.trim().toLowerCase()
              : `${e.trim().toLowerCase()}.exe`
          )
        );

        let foundGame: string | null = null;
        const lines = stdout.split(/\r?\n/);
        for (const line of lines) {
          if (!line.startsWith('"')) continue;
          const endQuote = line.indexOf('"', 1);
          if (endQuote === -1) continue;
          const exeName = line.slice(1, endQuote).trim();
          const lower = exeName.toLowerCase();
          if (customSet.has(lower) || BUILTIN_GAME_EXECUTABLES.has(lower)) {
            foundGame = exeName;
            break;
          }
        }

        setGamingState(foundGame);
        resolve(foundGame);
      }
    );
  });
}

export function syncGameDetectorLoop(): void {
  const settings = getSettings();
  if (settings.gameDetectorEnabled) {
    if (!gameScanTimer) {
      void scanRunningGamesOnce();
      gameScanTimer = setInterval(() => {
        void scanRunningGamesOnce();
      }, 12000);
    }
  } else {
    if (gameScanTimer) {
      clearInterval(gameScanTimer);
      gameScanTimer = null;
    }
    setGamingState(null);
  }
}

export function getWindowsGuardStatus(): WindowsGuardStatus {
  const settings = getSettings();
  return {
    autoStartSupported: isAutoStartSupported(),
    autoStartEnabled: isAutoStartEnabled(),
    preventSleepActive: Boolean(keepAwakeProcess),
    gameDetectorEnabled: settings.gameDetectorEnabled,
    detectedGame: getActiveGameDetected(),
    lastScanAt: lastGameScanAt,
  };
}

export function shutdownWindowsGuards(): void {
  if (keepAwakeProcess) {
    try {
      keepAwakeProcess.kill('SIGTERM');
    } catch {
      // ignore
    }
    keepAwakeProcess = null;
  }
  if (gameScanTimer) {
    clearInterval(gameScanTimer);
    gameScanTimer = null;
  }
}

// ---------- Iniciar ShadyFC al encender la PC ----------
// Se usa un acceso directo en la carpeta "Inicio" del usuario de Windows (no requiere permisos de administrador).

function getStartupShortcutPath(): string {
  const appData = process.env.APPDATA;
  if (process.platform !== 'win32' || !appData) return '';
  return path.join(appData, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup', 'ShadyFC.lnk');
}

export function isAutoStartSupported(): boolean {
  return Boolean(getStartupShortcutPath());
}

export function isAutoStartEnabled(): boolean {
  const lnk = getStartupShortcutPath();
  return Boolean(lnk) && fs.existsSync(lnk);
}

export function setAutoStart(enabled: boolean): void {
  const lnk = getStartupShortcutPath();
  if (!lnk) throw new Error('Esta opción solo está disponible en Windows.');
  if (!enabled) {
    fs.rmSync(lnk, { force: true });
    return;
  }
  const root = process.cwd();
  const launcher = path.join(root, 'Abrir ShadyFC.vbs');
  if (!fs.existsSync(launcher)) throw new Error('No se encontró "Abrir ShadyFC.vbs" en la carpeta del programa.');
  fs.mkdirSync(path.dirname(lnk), { recursive: true });
  // Las rutas viajan por variables de entorno para no pelear con comillas ni acentos
  const ps =
    '$s = (New-Object -ComObject WScript.Shell).CreateShortcut($env:SFC_LNK); ' +
    "$s.TargetPath = Join-Path $env:WINDIR 'System32\\wscript.exe'; " +
    "$s.Arguments = '\"' + $env:SFC_LAUNCHER + '\" /inicio'; " +
    '$s.WorkingDirectory = $env:SFC_DIR; ' +
    "$s.Description = 'Inicia el bot de ShadyFC al encender la PC'; " +
    '$s.Save()';
  execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', ps], {
    env: { ...process.env, SFC_LNK: lnk, SFC_LAUNCHER: launcher, SFC_DIR: root },
    windowsHide: true,
    timeout: 15000,
    stdio: 'ignore',
  });
  if (!fs.existsSync(lnk)) throw new Error('Windows no permitió crear el acceso de inicio.');
}

/** Si la carpeta del programa se movio, vuelve a apuntar el acceso de inicio al lugar correcto. */
export function refreshAutoStartShortcut(): void {
  try {
    if (isAutoStartEnabled()) setAutoStart(true);
  } catch {
    // no es critico
  }
}
