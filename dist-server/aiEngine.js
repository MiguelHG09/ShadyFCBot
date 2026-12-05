import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { getSettings, updateSettings } from './db.js';
const ROOT_DIR = process.cwd();
export const RUNTIME_LLM_DIR = path.join(ROOT_DIR, 'runtime', 'llm');
export const MODELS_DIR = path.join(ROOT_DIR, 'models');
for (const dir of [RUNTIME_LLM_DIR, MODELS_DIR]) {
    if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
    }
}
let llamaProcess = null;
let llamaStartingPromise = null;
let lastLlamaLog = '';
let activeGameDetected = null;
let cloudValidationCache = null;
let cachedVulkanGpu = null;
export function detectBestVulkanGpu() {
    if (cachedVulkanGpu)
        return cachedVulkanGpu;
    const binPath = getLlamaBinaryPath();
    if (!fs.existsSync(binPath)) {
        return { deviceName: '', displayLabel: 'Pendiente de motor Vulkan' };
    }
    try {
        const out = execFileSync(binPath, ['--list-devices'], {
            cwd: RUNTIME_LLM_DIR,
            encoding: 'utf8',
            timeout: 5000,
            windowsHide: true,
        });
        const devices = [];
        for (const line of out.split(/\r?\n/)) {
            const m = line.match(/^\s*(Vulkan\d+):\s*(.+?)\s*\((\d+)\s*MiB/i);
            if (m) {
                const id = m[1];
                const desc = m[2].trim();
                const vramMb = Number(m[3]);
                const isIntegrated = /radeon\(tm\)\s*graphics|uhd\s*graphics|iris|vega\s*graphics/i.test(desc) &&
                    !/rx\s*\d|rtx\s*\d|gtx\s*\d/i.test(desc);
                devices.push({ id, desc, vramMb, isDiscrete: !isIntegrated });
            }
        }
        devices.sort((a, b) => {
            if (a.isDiscrete !== b.isDiscrete)
                return a.isDiscrete ? -1 : 1;
            return b.vramMb - a.vramMb;
        });
        if (devices.length > 0) {
            const best = devices[0];
            const gb = Math.round((best.vramMb / 1024) * 10) / 10;
            cachedVulkanGpu = {
                deviceName: best.id,
                displayLabel: `${best.desc} (${gb} GB VRAM)`,
            };
            return cachedVulkanGpu;
        }
    }
    catch {
        // fallback automatico
    }
    return { deviceName: '', displayLabel: 'GPU Vulkan Automatica' };
}
export function getLlamaBinaryPath() {
    return path.join(RUNTIME_LLM_DIR, 'llama-server.exe');
}
export function listLocalModels() {
    if (!fs.existsSync(MODELS_DIR)) {
        fs.mkdirSync(MODELS_DIR, { recursive: true });
    }
    // Si Daniel descargo el .gguf y lo dejo suelto en la raiz del proyecto en vez de /models, lo movemos automaticamente
    try {
        const rootFiles = fs.readdirSync(ROOT_DIR);
        for (const f of rootFiles) {
            if (f.toLowerCase().endsWith('.gguf') && !f.toLowerCase().endsWith('.part')) {
                const srcPath = path.join(ROOT_DIR, f);
                const destPath = path.join(MODELS_DIR, f);
                if (!fs.existsSync(destPath) && fs.statSync(srcPath).isFile()) {
                    fs.renameSync(srcPath, destPath);
                }
            }
        }
    }
    catch {
        // ignore
    }
    return fs
        .readdirSync(MODELS_DIR)
        .filter((f) => f.toLowerCase().endsWith('.gguf') && !f.toLowerCase().endsWith('.part'))
        .map((name) => {
        const fullPath = path.join(MODELS_DIR, name);
        const stat = fs.statSync(fullPath);
        return {
            name,
            sizeGb: Math.round((stat.size / 1024 / 1024 / 1024) * 100) / 100,
            fullPath,
        };
    });
}
export function getSelectedModelInfo(settings) {
    const models = listLocalModels();
    if (models.length === 0)
        return null;
    const match = models.find((m) => m.name === settings.localModelFile);
    if (match)
        return match;
    // Auto-seleccionar el primer .gguf disponible
    updateSettings({ localModelFile: models[0].name });
    return models[0];
}
export async function pingLocalServer(port) {
    try {
        const ctrl = new AbortController();
        const timer = setTimeout(() => ctrl.abort(), 1800);
        const res = await fetch(`http://127.0.0.1:${port}/health`, { signal: ctrl.signal });
        clearTimeout(timer);
        if (!res.ok)
            return false;
        const data = (await res.json());
        return data.status === 'ok';
    }
    catch {
        return false;
    }
}
export function stopLocalEngine(reason = 'manual') {
    if (llamaProcess) {
        try {
            llamaProcess.kill('SIGTERM');
        }
        catch {
            // ignore
        }
        llamaProcess = null;
        lastLlamaLog = `Motor local detenido (${reason}) — 0 MB VRAM en uso.`;
    }
}
export async function ensureLocalEngineRunning() {
    const settings = getSettings();
    if (activeGameDetected && settings.gameDetectorEnabled) {
        return {
            ok: false,
            message: `Motor local en pausa porque se detectó el juego "${activeGameDetected}" (VRAM liberada).`,
        };
    }
    const binPath = getLlamaBinaryPath();
    if (!fs.existsSync(binPath)) {
        return {
            ok: false,
            message: 'No se encontró runtime/llm/llama-server.exe en la carpeta portable.',
        };
    }
    const model = getSelectedModelInfo(settings);
    if (!model) {
        return {
            ok: false,
            message: 'No hay ningún archivo de modelo (.gguf) dentro de la carpeta /models.',
        };
    }
    if (await pingLocalServer(settings.localServerPort)) {
        return { ok: true, message: `Motor GPU Local activo (${model.name}).` };
    }
    if (llamaStartingPromise) {
        const started = await llamaStartingPromise;
        return {
            ok: started,
            message: started
                ? `Motor GPU Local listo (${model.name}).`
                : `El motor local no terminó de arrancar: ${lastLlamaLog}`,
        };
    }
    llamaStartingPromise = (async () => {
        try {
            stopLocalEngine('reinicio limpio');
            const bestGpu = detectBestVulkanGpu();
            const args = [
                '-m',
                model.fullPath,
                '--host',
                '127.0.0.1',
                '--port',
                String(settings.localServerPort),
                '-ngl',
                '99',
                '--split-mode',
                'none',
                ...(bestGpu.deviceName ? ['--device', bestGpu.deviceName] : []),
                '-c',
                '4096',
                '--temp',
                '0.35',
            ];
            const child = spawn(binPath, args, {
                cwd: RUNTIME_LLM_DIR,
                windowsHide: true,
                stdio: ['ignore', 'pipe', 'pipe'],
            });
            llamaProcess = child;
            const onChunk = (buf) => {
                const text = buf.toString('utf8').trim();
                if (text) {
                    const lines = text.split(/\r?\n/);
                    lastLlamaLog = lines[lines.length - 1].slice(0, 220);
                }
            };
            child.stdout?.on('data', onChunk);
            child.stderr?.on('data', onChunk);
            child.on('exit', (code) => {
                if (llamaProcess === child) {
                    llamaProcess = null;
                    lastLlamaLog = `Proceso llama-server finalizó (código ${code ?? 'null'}).`;
                }
            });
            // Esperar hasta 35 segundos mientras carga en la VRAM de la 7900 XT o 3090
            const deadline = Date.now() + 35000;
            while (Date.now() < deadline) {
                if (!llamaProcess)
                    return false;
                if (await pingLocalServer(settings.localServerPort)) {
                    lastLlamaLog = `Modelo cargado en GPU exitosamente (${model.name}).`;
                    return true;
                }
                await new Promise((r) => setTimeout(r, 700));
            }
            return false;
        }
        finally {
            llamaStartingPromise = null;
        }
    })();
    const ok = await llamaStartingPromise;
    return {
        ok,
        message: ok
            ? `Motor GPU Local listo (${model.name}).`
            : `Tiempo de espera agotado al cargar modelo en GPU. Detalle: ${lastLlamaLog}`,
    };
}
export function setGamingState(gameName) {
    const prev = activeGameDetected;
    activeGameDetected = gameName;
    if (gameName && !prev) {
        // Descarga inmediata de VRAM
        stopLocalEngine(`juego detectado: ${gameName}`);
    }
    else if (!gameName && prev) {
        const settings = getSettings();
        if (settings.botEnabled && settings.aiMode === 'local') {
            void ensureLocalEngineRunning();
        }
    }
}
export function getActiveGameDetected() {
    return activeGameDetected;
}
function getCloudKeyForProvider(settings, provider) {
    if (provider === 'anthropic')
        return settings.anthropicApiKey.trim();
    if (provider === 'gemini')
        return settings.geminiApiKey.trim();
    return settings.openaiApiKey.trim();
}
async function callCloudProvider(settings, messages, jsonMode = false, maxTokens = 650) {
    const provider = settings.cloudProvider;
    const apiKey = getCloudKeyForProvider(settings, provider);
    if (!apiKey) {
        throw new Error(`No hay API Key configurada para ${provider.toUpperCase()}.`);
    }
    const systemMsg = messages.find((m) => m.role === 'system')?.content || '';
    const nonSystem = messages.filter((m) => m.role !== 'system');
    if (provider === 'anthropic') {
        const res = await fetch('https://api.anthropic.com/v1/messages', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                'x-api-key': apiKey,
                'anthropic-version': '2023-06-01',
            },
            body: JSON.stringify({
                model: settings.anthropicModel || 'claude-3-5-haiku-latest',
                max_tokens: maxTokens,
                temperature: jsonMode ? 0.1 : 0.4,
                system: systemMsg || undefined,
                messages: nonSystem.map((m) => ({
                    role: m.role === 'assistant' ? 'assistant' : 'user',
                    content: m.content,
                })),
            }),
        });
        if (!res.ok) {
            const errBody = await res.text();
            throw new Error(`Error API Claude (${res.status}): ${errBody.slice(0, 180)}`);
        }
        const data = (await res.json());
        return data.content?.find((c) => c.type === 'text')?.text?.trim() || '';
    }
    if (provider === 'gemini') {
        const model = settings.geminiModel || 'gemini-2.5-flash';
        const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
        const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
                systemInstruction: systemMsg ? { parts: [{ text: systemMsg }] } : undefined,
                contents: nonSystem.map((m) => ({
                    role: m.role === 'assistant' ? 'model' : 'user',
                    parts: [{ text: m.content }],
                })),
                generationConfig: {
                    temperature: jsonMode ? 0.1 : 0.4,
                    maxOutputTokens: maxTokens,
                    responseMimeType: jsonMode ? 'application/json' : 'text/plain',
                },
            }),
        });
        if (!res.ok) {
            const errBody = await res.text();
            throw new Error(`Error API Gemini (${res.status}): ${errBody.slice(0, 180)}`);
        }
        const data = (await res.json());
        return data.candidates?.[0]?.content?.parts?.[0]?.text?.trim() || '';
    }
    // OpenAI
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
            model: settings.openaiModel || 'gpt-4o-mini',
            temperature: jsonMode ? 0.1 : 0.4,
            max_tokens: maxTokens,
            response_format: jsonMode ? { type: 'json_object' } : undefined,
            messages,
        }),
    });
    if (!res.ok) {
        const errBody = await res.text();
        throw new Error(`Error API OpenAI (${res.status}): ${errBody.slice(0, 180)}`);
    }
    const data = (await res.json());
    return data.choices?.[0]?.message?.content?.trim() || '';
}
async function callLocalLlama(settings, messages, jsonMode = false, maxTokens = 650) {
    const ready = await ensureLocalEngineRunning();
    if (!ready.ok) {
        throw new Error(ready.message);
    }
    const res = await fetch(`http://127.0.0.1:${settings.localServerPort}/v1/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            messages,
            temperature: jsonMode ? 0.1 : 0.45,
            max_tokens: maxTokens,
            response_format: jsonMode ? { type: 'json_object' } : undefined,
        }),
    });
    if (!res.ok) {
        const txt = await res.text();
        throw new Error(`Error en motor GPU local (${res.status}): ${txt.slice(0, 180)}`);
    }
    const data = (await res.json());
    return data.choices?.[0]?.message?.content?.trim() || '';
}
export async function validateCloudConnection(forceSettings) {
    const settings = forceSettings ?? getSettings();
    const key = getCloudKeyForProvider(settings, settings.cloudProvider);
    const sig = `${settings.cloudProvider}:${key.slice(0, 8)}:${key.length}`;
    if (!key) {
        cloudValidationCache = {
            signature: sig,
            healthy: false,
            message: `Sin API Key configurada para ${settings.cloudProvider.toUpperCase()}.`,
            validatedAt: new Date().toISOString(),
        };
        return { ok: false, message: cloudValidationCache.message };
    }
    try {
        const reply = await callCloudProvider(settings, [{ role: 'user', content: 'Responde únicamente con la palabra OK.' }], false, 12);
        const ok = reply.length > 0;
        const msg = ok
            ? `API de ${settings.cloudProvider.toUpperCase()} verificada y lista.`
            : 'La API respondió vacío.';
        cloudValidationCache = {
            signature: sig,
            healthy: ok,
            message: msg,
            validatedAt: new Date().toISOString(),
        };
        return { ok, message: msg };
    }
    catch (err) {
        const message = err instanceof Error ? err.message : 'Error validando API Key.';
        cloudValidationCache = {
            signature: sig,
            healthy: false,
            message,
            validatedAt: new Date().toISOString(),
        };
        return { ok: false, message };
    }
}
export async function getAiStatus(runLiveValidation = false) {
    const settings = getSettings();
    const binInstalled = fs.existsSync(getLlamaBinaryPath());
    const models = listLocalModels();
    const selected = getSelectedModelInfo(settings);
    if (runLiveValidation && settings.aiMode === 'local' && binInstalled && selected && !activeGameDetected) {
        await ensureLocalEngineRunning();
    }
    const serverRunning = await pingLocalServer(settings.localServerPort);
    let localMessage = 'Motor local en espera.';
    if (!binInstalled) {
        localMessage = 'Falta llama-server.exe en runtime/llm/.';
    }
    else if (!selected) {
        localMessage = 'Falta archivo de modelo (.gguf) en la carpeta models/.';
    }
    else if (activeGameDetected && settings.gameDetectorEnabled) {
        localMessage = `En pausa por Modo Gaming (${activeGameDetected}) — 0 MB VRAM.`;
    }
    else if (serverRunning) {
        localMessage = `Conectado y acelerado por GPU (${selected.name}).`;
    }
    else {
        localMessage = lastLlamaLog || `Listo para iniciar (${selected.name}).`;
    }
    const key = getCloudKeyForProvider(settings, settings.cloudProvider);
    if (runLiveValidation && key) {
        await validateCloudConnection(settings);
    }
    const cloudHealthy = Boolean(key && cloudValidationCache?.healthy);
    const cloudMsg = key
        ? cloudValidationCache?.message || 'API Key ingresada (pendiente validar).'
        : 'Opcional: sin API Key ingresada.';
    // Determinar modo efectivo real (incluyendo auto-fallback o gaming)
    let effectiveMode = settings.aiMode;
    if (activeGameDetected && settings.gameDetectorEnabled && settings.aiMode === 'local') {
        if (settings.gameDetectorAction === 'switch_to_cloud' && key) {
            effectiveMode = 'cloud';
        }
        else {
            effectiveMode = 'paused_gaming';
        }
    }
    else if (settings.aiMode === 'cloud' && !key) {
        effectiveMode = binInstalled && selected ? 'local' : 'unavailable';
    }
    else if (settings.aiMode === 'local' && (!binInstalled || !selected)) {
        effectiveMode = key ? 'cloud' : 'unavailable';
    }
    const bestGpu = detectBestVulkanGpu();
    return {
        activeMode: settings.aiMode,
        effectiveMode,
        pausedByGame: activeGameDetected,
        local: {
            binaryInstalled: binInstalled,
            detectedGpu: bestGpu.displayLabel,
            availableModels: models.map(({ name, sizeGb }) => ({ name, sizeGb })),
            selectedModel: selected?.name || '',
            serverRunning,
            vramReleased: !serverRunning,
            healthy: binInstalled && Boolean(selected) && (serverRunning || Boolean(activeGameDetected)),
            message: localMessage,
            lastLog: lastLlamaLog,
        },
        cloud: {
            provider: settings.cloudProvider,
            hasKey: Boolean(key),
            healthy: cloudHealthy,
            validatedAt: cloudValidationCache?.validatedAt || null,
            message: cloudMsg,
        },
    };
}
export async function generateChatCompletion(messages, options = {}) {
    const settings = getSettings();
    const { jsonMode = false, maxTokens = 650 } = options;
    const hasCloudKey = Boolean(getCloudKeyForProvider(settings, settings.cloudProvider));
    // Si hay un juego detectado y está en modo local
    if (activeGameDetected && settings.gameDetectorEnabled && settings.aiMode === 'local') {
        if (settings.gameDetectorAction === 'switch_to_cloud' && hasCloudKey) {
            const content = await callCloudProvider(settings, messages, jsonMode, maxTokens);
            return { content, engineUsed: 'cloud' };
        }
        throw new Error(`Bot pausado automáticamente mientras jugás (${activeGameDetected}).`);
    }
    if (settings.aiMode === 'cloud') {
        try {
            const content = await callCloudProvider(settings, messages, jsonMode, maxTokens);
            return { content, engineUsed: 'cloud' };
        }
        catch (cloudErr) {
            // Fallback seguro al motor local si existe para no dejar clientes colgados
            if (fs.existsSync(getLlamaBinaryPath()) && getSelectedModelInfo(settings)) {
                const content = await callLocalLlama(settings, messages, jsonMode, maxTokens);
                return { content, engineUsed: 'local' };
            }
            throw cloudErr;
        }
    }
    // Modo Local por defecto
    try {
        const content = await callLocalLlama(settings, messages, jsonMode, maxTokens);
        return { content, engineUsed: 'local' };
    }
    catch (localErr) {
        if (hasCloudKey) {
            const content = await callCloudProvider(settings, messages, jsonMode, maxTokens);
            return { content, engineUsed: 'cloud' };
        }
        throw localErr;
    }
}
export function extractJsonObject(raw) {
    const cleaned = raw
        .replace(/^```json\s*/i, '')
        .replace(/^```\s*/i, '')
        .replace(/```\s*$/i, '')
        .trim();
    try {
        return JSON.parse(cleaned);
    }
    catch {
        const firstBrace = cleaned.indexOf('{');
        const lastBrace = cleaned.lastIndexOf('}');
        if (firstBrace !== -1 && lastBrace > firstBrace) {
            try {
                return JSON.parse(cleaned.slice(firstBrace, lastBrace + 1));
            }
            catch {
                return null;
            }
        }
        return null;
    }
}
