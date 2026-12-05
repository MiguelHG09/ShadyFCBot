import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/** Codigo con el que el servidor pide ser reiniciado (por ejemplo despues de una actualizacion). */
export const RESTART_EXIT_CODE = 75;

const LOCK_STALE_MS = 30_000;
const LOG_MAX_BYTES = 5 * 1024 * 1024;

/**
 * Vigilante: mantiene vivo el servidor de ShadyFC. Si se cierra por un error, lo vuelve a abrir
 * (esperando cada vez un poco mas si falla seguido). Se detiene con "Detener ShadyFC.bat".
 */
export function runSupervisor(): void {
  const root = process.cwd();
  const dataDir = path.join(root, 'data');
  fs.mkdirSync(dataDir, { recursive: true });
  const stopFlag = path.join(dataDir, 'stop.flag');
  const lockFile = path.join(dataDir, 'supervisor.lock');
  const logPath = path.join(dataDir, 'server.log');

  // Un solo vigilante a la vez (el candado se "toca" cada 10 s mientras esta vivo)
  try {
    if (Date.now() - fs.statSync(lockFile).mtimeMs < LOCK_STALE_MS) process.exit(0);
  } catch {
    // no hay candado
  }
  fs.writeFileSync(lockFile, String(process.pid));
  const heartbeat = setInterval(() => {
    try {
      const now = new Date();
      fs.utimesSync(lockFile, now, now);
    } catch {
      // ignore
    }
  }, 10_000);

  try {
    fs.rmSync(stopFlag, { force: true });
  } catch {
    // ignore
  }
  try {
    if (fs.statSync(logPath).size > LOG_MAX_BYTES) fs.truncateSync(logPath, 0);
  } catch {
    // no hay log todavia
  }

  const log = (line: string) => {
    try {
      fs.appendFileSync(logPath, `[vigilante ${new Date().toISOString()}] ${line}\n`);
    } catch {
      // ignore
    }
  };

  const recentCrashes: number[] = [];
  let child: ChildProcess | null = null;

  const finish = () => {
    clearInterval(heartbeat);
    for (const f of [lockFile, stopFlag]) {
      try {
        fs.rmSync(f, { force: true });
      } catch {
        // ignore
      }
    }
    process.exit(0);
  };

  const scheduleRestart = (code: number | null) => {
    const now = Date.now();
    while (recentCrashes.length && now - recentCrashes[0] > 10 * 60_000) recentCrashes.shift();
    recentCrashes.push(now);
    const delay = Math.min(60_000, 3000 * 2 ** (recentCrashes.length - 1));
    log(`El servidor se cerró (código ${code ?? 'desconocido'}). Se vuelve a abrir en ${Math.round(delay / 1000)} s.`);
    setTimeout(start, delay);
  };

  function start(): void {
    if (fs.existsSync(stopFlag)) return finish();
    let out: number | null = null;
    try {
      out = fs.openSync(logPath, 'a');
      child = spawn(process.execPath, [process.argv[1]], {
        cwd: root,
        stdio: ['ignore', out, out],
        windowsHide: true,
        env: { ...process.env, SHADYFC_SUPERVISED: '1' },
      });
    } catch (err) {
      log(`No se pudo abrir el servidor: ${err instanceof Error ? err.message : String(err)}`);
      child = null;
      scheduleRestart(null);
      return;
    } finally {
      if (out !== null) fs.closeSync(out);
    }
    child.on('error', (err) => log(`Error del proceso del servidor: ${err.message}`));
    child.on('exit', (code) => {
      child = null;
      if (fs.existsSync(stopFlag)) {
        log('Detenido a pedido.');
        return finish();
      }
      if (code === RESTART_EXIT_CODE) {
        log('Reinicio pedido por el servidor (actualización).');
        setTimeout(start, 1000);
        return;
      }
      scheduleRestart(code);
    });
  }

  const stopAll = () => {
    try {
      fs.writeFileSync(stopFlag, 'stop');
    } catch {
      // ignore
    }
    if (child) child.kill();
    else finish();
  };
  process.on('SIGINT', stopAll);
  process.on('SIGTERM', stopAll);

  log('Vigilante iniciado.');
  start();
}
