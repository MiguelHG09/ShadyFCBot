import { execFile, spawn } from 'node:child_process';
import { getSettings } from './db.js';
import { getActiveGameDetected, setGamingState } from './aiEngine.js';
const BUILTIN_GAME_EXECUTABLES = new Set([
    'cs2.exe',
    'valorant-win64-shipping.exe',
    'fortniteclient-win64-shipping.exe',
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
let keepAwakeProcess = null;
let gameScanTimer = null;
let isScanningProcesses = false;
let lastGameScanAt = null;
/**
 * Mantiene Windows despierto en segundo plano (incluso con sesión bloqueada Win+L),
 * usando ES_CONTINUOUS | ES_SYSTEM_REQUIRED (0x80000001) SIN ES_DISPLAY_REQUIRED,
 * permitiendo que el monitor físico sí se apague normalmente.
 */
export function syncPreventSleepState() {
    if (process.platform !== 'win32')
        return;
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
while ($true) {
  Start-Sleep -Seconds 45
  [SleepGuard]::SetThreadExecutionState(2147483649) | Out-Null
}
`.trim();
        keepAwakeProcess = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', psScript], {
            windowsHide: true,
            stdio: 'ignore',
        });
        keepAwakeProcess.unref();
        keepAwakeProcess.on('exit', () => {
            keepAwakeProcess = null;
        });
    }
    else if (!shouldKeepAwake && keepAwakeProcess) {
        try {
            keepAwakeProcess.kill('SIGTERM');
        }
        catch {
            // ignore
        }
        keepAwakeProcess = null;
    }
}
export function scanRunningGamesOnce() {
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
        execFile('tasklist.exe', ['/FO', 'CSV', '/NH'], { windowsHide: true, timeout: 4000, maxBuffer: 1024 * 1024 * 2 }, (err, stdout) => {
            isScanningProcesses = false;
            lastGameScanAt = new Date().toISOString();
            if (err || !stdout) {
                resolve(getActiveGameDetected());
                return;
            }
            const customSet = new Set((settings.customGameExecutables || []).map((e) => e.trim().toLowerCase().endsWith('.exe')
                ? e.trim().toLowerCase()
                : `${e.trim().toLowerCase()}.exe`));
            let foundGame = null;
            const lines = stdout.split(/\r?\n/);
            for (const line of lines) {
                if (!line.startsWith('"'))
                    continue;
                const endQuote = line.indexOf('"', 1);
                if (endQuote === -1)
                    continue;
                const exeName = line.slice(1, endQuote).trim();
                const lower = exeName.toLowerCase();
                if (customSet.has(lower) || BUILTIN_GAME_EXECUTABLES.has(lower)) {
                    foundGame = exeName;
                    break;
                }
            }
            setGamingState(foundGame);
            resolve(foundGame);
        });
    });
}
export function syncGameDetectorLoop() {
    const settings = getSettings();
    if (settings.gameDetectorEnabled) {
        if (!gameScanTimer) {
            void scanRunningGamesOnce();
            gameScanTimer = setInterval(() => {
                void scanRunningGamesOnce();
            }, 12000);
        }
    }
    else {
        if (gameScanTimer) {
            clearInterval(gameScanTimer);
            gameScanTimer = null;
        }
        setGamingState(null);
    }
}
export function getWindowsGuardStatus() {
    const settings = getSettings();
    return {
        preventSleepActive: Boolean(keepAwakeProcess),
        gameDetectorEnabled: settings.gameDetectorEnabled,
        detectedGame: getActiveGameDetected(),
        lastScanAt: lastGameScanAt,
    };
}
export function shutdownWindowsGuards() {
    if (keepAwakeProcess) {
        try {
            keepAwakeProcess.kill('SIGTERM');
        }
        catch {
            // ignore
        }
        keepAwakeProcess = null;
    }
    if (gameScanTimer) {
        clearInterval(gameScanTimer);
        gameScanTimer = null;
    }
}
