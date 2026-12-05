import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import { addProtectedContact, clearAllConflicts, createGuide, deleteGuide, dismissConflict, exportUserCustomizations, getActiveConflicts, getAllGuides, getProtectedContacts, getRecentActivityLogs, getRecentSessions, getSettings, importUserCustomizations, isGuideEffectiveNow, MAX_ACTIVE_GUIDES, removeProtectedContact, resetChatSession, updateGuide, updateSettings, } from './db.js';
import { ensureLocalEngineRunning, getAiStatus, stopLocalEngine, validateCloudConnection, } from './aiEngine.js';
import { detectConflictsForGuide, evaluateIncomingCustomerMessage, } from './gorgiasBrain.js';
import { buildWaMeDirectLink, formatWhatsAppGroupAlertText, sendNtfyPushAlert, } from './notifier.js';
import { connectWhatsApp, disconnectWhatsApp, getWhatsAppStatus, listMyWhatsAppGroups, sendTestDirectOwnerWhatsAppAlert, sendTestWhatsAppGroupAlert, unlinkAndSwitchWhatsAppNumber, } from './whatsappService.js';
import { applyLocalZipBase64Update, applyOnlineUpdate, checkRemoteGithubVersion, getConfiguredRepoSlug, getCurrentAppVersion, scheduleSelfRestart, } from './updater.js';
import { getWindowsGuardStatus, scanRunningGamesOnce, shutdownWindowsGuards, syncGameDetectorLoop, syncPreventSleepState, } from './windowsUtils.js';
const app = express();
const PORT = Number(process.env.PORT || 3847);
app.use(express.json({ limit: '30mb' }));
// Servir recursos estáticos de marca (/shadyfc-logo.png) y frontend compilado
const publicDir = path.resolve(process.cwd(), 'public');
const distPublicDir = path.resolve(process.cwd(), 'dist-public');
if (fs.existsSync(publicDir)) {
    app.use(express.static(publicDir));
}
if (fs.existsSync(distPublicDir)) {
    app.use(express.static(distPublicDir));
}
// Estado general unificado
app.get('/api/status', async (req, res) => {
    try {
        const validate = req.query.validate === '1';
        const [ai, guides, conflicts] = await Promise.all([
            getAiStatus(validate),
            Promise.resolve(getAllGuides()),
            Promise.resolve(getActiveConflicts()),
        ]);
        res.json({
            appVersion: getCurrentAppVersion(),
            configuredRepo: getConfiguredRepoSlug(),
            settings: getSettings(),
            ai,
            whatsapp: getWhatsAppStatus(),
            windows: getWindowsGuardStatus(),
            guidesSummary: {
                total: guides.length,
                active: guides.filter((g) => isGuideEffectiveNow(g)).length,
                maxActive: MAX_ACTIVE_GUIDES,
                conflictsCount: conflicts.length,
            },
        });
    }
    catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Error interno' });
    }
});
// Ajustes
app.get('/api/settings', (_req, res) => {
    res.json(getSettings());
});
app.put('/api/settings', async (req, res) => {
    try {
        const prev = getSettings();
        const updated = updateSettings(req.body || {});
        syncPreventSleepState();
        syncGameDetectorLoop();
        // Si cambió de modo IA, validamos y gestionamos VRAM automáticamente
        let validationNotice = '';
        if (updated.aiMode === 'cloud' && prev.aiMode !== 'cloud') {
            const check = await validateCloudConnection(updated);
            if (!check.ok) {
                updateSettings({ aiMode: 'local' });
                return res.status(400).json({
                    error: `No se pudo activar Modo API Key: ${check.message} Se mantuvo activo tu Motor Local.`,
                    settings: getSettings(),
                });
            }
            stopLocalEngine('cambio a Modo API Cloud');
            validationNotice = check.message;
        }
        else if (updated.aiMode === 'local' && updated.botEnabled) {
            void ensureLocalEngineRunning();
        }
        if (!updated.botEnabled) {
            stopLocalEngine('bot pausado manualmente');
        }
        res.json({ settings: getSettings(), notice: validationNotice });
    }
    catch (err) {
        res.status(500).json({ error: err instanceof Error ? err.message : 'Error guardando ajustes' });
    }
});
// Validación explícita de conexiones IA (Local y Cloud)
app.post('/api/ai/validate', async (req, res) => {
    try {
        const target = req.body?.target;
        if (target === 'cloud') {
            const cloudRes = await validateCloudConnection();
            const ai = await getAiStatus(false);
            return res.json({ ok: cloudRes.ok, message: cloudRes.message, ai });
        }
        if (target === 'local') {
            const localRes = await ensureLocalEngineRunning();
            const ai = await getAiStatus(false);
            return res.json({ ok: localRes.ok, message: localRes.message, ai });
        }
        const ai = await getAiStatus(true);
        res.json({ ok: true, message: 'Validacion de conexiones completada.', ai });
    }
    catch (err) {
        res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'Error' });
    }
});
app.post('/api/ai/stop-local', (_req, res) => {
    stopLocalEngine('descarga manual de VRAM');
    res.json({ ok: true });
});
app.post('/api/windows/scan-games', async (_req, res) => {
    const detected = await scanRunningGamesOnce();
    res.json({ detectedGame: detected, windows: getWindowsGuardStatus() });
});
// Guías Estilo Gorgias (con límite de 20 activas y detector de conflictos al crear/activar)
app.get('/api/guides', (_req, res) => {
    res.json({
        guides: getAllGuides(),
        conflicts: getActiveConflicts(),
        maxActive: MAX_ACTIVE_GUIDES,
    });
});
app.post('/api/guides', async (req, res) => {
    try {
        const created = createGuide(req.body);
        // Detector de conflictos corre solo cuando mete o activa guías
        const conflicts = created.enabled ? await detectConflictsForGuide(created) : getActiveConflicts();
        res.json({ guide: created, guides: getAllGuides(), conflicts });
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo crear la guía' });
    }
});
app.put('/api/guides/:id', async (req, res) => {
    try {
        const prevGuides = getAllGuides();
        const prev = prevGuides.find((g) => g.id === req.params.id);
        const updated = updateGuide(req.params.id, req.body);
        const contentChanged = prev &&
            (prev.whenCustomerAsks !== updated.whenCustomerAsks ||
                prev.replyKnowledge !== updated.replyKnowledge ||
                (!prev.enabled && updated.enabled));
        const conflicts = contentChanged || !updated.enabled
            ? await detectConflictsForGuide(updated)
            : getActiveConflicts();
        res.json({ guide: updated, guides: getAllGuides(), conflicts });
    }
    catch (err) {
        res.status(400).json({ error: err instanceof Error ? err.message : 'Error actualizando guía' });
    }
});
app.delete('/api/guides/:id', (req, res) => {
    deleteGuide(req.params.id);
    res.json({ guides: getAllGuides(), conflicts: getActiveConflicts() });
});
app.post('/api/conflicts/:id/dismiss', (req, res) => {
    dismissConflict(req.params.id);
    res.json({ conflicts: getActiveConflicts() });
});
app.post('/api/conflicts/clear', (_req, res) => {
    clearAllConflicts();
    res.json({ conflicts: [] });
});
// Contactos Personales Protegidos y sesiones
app.get('/api/protected-contacts', (_req, res) => {
    res.json({ contacts: getProtectedContacts() });
});
app.post('/api/protected-contacts', (req, res) => {
    const { jidOrPhone, label } = req.body || {};
    if (!jidOrPhone) {
        return res.status(400).json({ error: 'Ingresá un número de teléfono válido.' });
    }
    addProtectedContact(String(jidOrPhone), String(label || 'Contacto Personal'), 'manual');
    res.json({ contacts: getProtectedContacts() });
});
app.delete('/api/protected-contacts/:id', (req, res) => {
    removeProtectedContact(decodeURIComponent(req.params.id));
    res.json({ contacts: getProtectedContacts() });
});
// Generador de link wa.me + QR descargable para Instagram @shadyfc.hn
app.get('/api/wame-preview', async (req, res) => {
    const settings = getSettings();
    const phone = String(req.query.phone ?? settings.storePhone);
    const text = String(req.query.text ?? settings.waMePrefillText);
    const url = buildWaMeDirectLink(phone, text);
    let qrDataUrl = '';
    if (url) {
        try {
            qrDataUrl = await QRCode.toDataURL(url, {
                margin: 2,
                width: 280,
                color: { dark: '#0B0E14', light: '#FFFFFF' },
            });
        }
        catch {
            qrDataUrl = '';
        }
    }
    res.json({ url, qrDataUrl });
});
// Simulador Interactivo en Vivo
app.post('/api/simulator/chat', async (req, res) => {
    try {
        const { message, history, customerName, isFirstReply, simulatePersonalContact } = req.body || {};
        if (!message || !String(message).trim()) {
            return res.status(400).json({ error: 'Escribí un mensaje para probar.' });
        }
        if (simulatePersonalContact) {
            return res.json({
                decision: 'ignored_personal',
                replyText: '',
                matchedGuideTitles: [],
                orderSummary: '',
                reasonNote: 'Bloqueado en 0 ms por Barrera 1 (Contacto Personal Protegido / Chat previo de Daniel). El mensaje ni siquiera llegó a la IA.',
                engineUsed: 'deterministic',
            });
        }
        const result = await evaluateIncomingCustomerMessage({
            incomingText: String(message),
            customerName: customerName ? String(customerName) : 'Cliente Instagram',
            conversationHistory: Array.isArray(history) ? history : [],
            isFirstBotReplyInChat: Boolean(isFirstReply),
        });
        res.json(result);
    }
    catch (err) {
        res.status(500).json({
            error: err instanceof Error
                ? err.message
                : 'Error al consultar el motor IA. Revisá el estado del modelo en Inicio.',
        });
    }
});
// WhatsApp endpoints
app.post('/api/whatsapp/connect', async (_req, res) => {
    const status = await connectWhatsApp();
    res.json(status);
});
app.post('/api/whatsapp/disconnect', async (_req, res) => {
    const status = await disconnectWhatsApp();
    res.json(status);
});
app.post('/api/whatsapp/unlink', async (_req, res) => {
    const status = await unlinkAndSwitchWhatsAppNumber();
    res.json(status);
});
app.get('/api/whatsapp/groups', async (_req, res) => {
    const groups = await listMyWhatsAppGroups();
    res.json({ groups });
});
// Prueba de alertas al celular (WhatsApp Personal directo + ntfy + grupo privado)
app.post('/api/notifications/test', async (_req, res) => {
    const settings = getSettings();
    const samplePayload = {
        customerName: 'Cliente de Prueba',
        customerPhoneDigits: settings.storePhone || '50499051844',
        reasonLabel: 'Prueba de Alerta',
        summary: 'Quiere pedir 1 camisa del FC Barcelona version Jugador talla L con envio.',
        lastCustomerMessage: 'Hola ShadyFC, quiero pedir la del Barca talla L version jugador!',
    };
    const formattedText = formatWhatsAppGroupAlertText(samplePayload);
    const [directWaSent, ntfyRes, groupSent] = await Promise.all([
        sendTestDirectOwnerWhatsAppAlert(formattedText),
        settings.ntfyEnabled
            ? sendNtfyPushAlert(samplePayload)
            : Promise.resolve({ ok: false, error: 'ntfy apagado' }),
        sendTestWhatsAppGroupAlert(formattedText),
    ]);
    res.json({
        directWhatsappSent: directWaSent,
        ntfyOk: ntfyRes.ok,
        ntfyError: ntfyRes.error || '',
        whatsappGroupSent: groupSent,
    });
});
// Sistema de Actualizaciones Rapidas (sin tocar /models ni /data)
app.get('/api/system/check-update', async (req, res) => {
    const repoUrl = req.query.repo ? String(req.query.repo) : undefined;
    const info = await checkRemoteGithubVersion(repoUrl);
    res.json(info);
});
app.get('/api/system/export-backup', (_req, res) => {
    const backup = exportUserCustomizations();
    res.json(backup);
});
app.post('/api/system/import-backup', (req, res) => {
    try {
        importUserCustomizations(req.body || {});
        res.json({ ok: true, message: 'Respaldo de guias, tono y ajustes restaurado.' });
    }
    catch (err) {
        res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Respaldo invalido' });
    }
});
app.post('/api/system/update-online', async (req, res) => {
    try {
        const repoUrl = req.body?.repoUrl;
        if (repoUrl !== undefined) {
            updateSettings({ updateRepoUrl: repoUrl.trim() });
        }
        const result = await applyOnlineUpdate(repoUrl);
        res.json({
            ok: true,
            newVersion: result.newVersion,
            message: `Actualizado a v${result.newVersion}. Reiniciando servidor...`,
        });
        scheduleSelfRestart();
    }
    catch (err) {
        res.status(400).json({
            ok: false,
            error: err instanceof Error ? err.message : 'Error aplicando actualizacion en linea',
        });
    }
});
app.post('/api/system/update-zip', async (req, res) => {
    try {
        const base64Zip = req.body?.base64Zip;
        if (!base64Zip) {
            return res.status(400).json({ ok: false, error: 'Selecciona un archivo .zip de actualizacion.' });
        }
        const result = await applyLocalZipBase64Update(base64Zip);
        res.json({
            ok: true,
            newVersion: result.newVersion,
            message: `Paquete v${result.newVersion} instalado. Reiniciando servidor...`,
        });
        scheduleSelfRestart();
    }
    catch (err) {
        res.status(400).json({
            ok: false,
            error: err instanceof Error ? err.message : 'Archivo .zip invalido',
        });
    }
});
// Logs y sesiones
app.get('/api/activity', (_req, res) => {
    res.json({
        logs: getRecentActivityLogs(60),
        sessions: getRecentSessions(30),
    });
});
app.post('/api/sessions/:chatId/reset', (req, res) => {
    resetChatSession(decodeURIComponent(req.params.chatId));
    res.json({ ok: true, sessions: getRecentSessions(30) });
});
// Fallback SPA
app.get('*', (req, res) => {
    if (req.path.startsWith('/api/')) {
        return res.status(404).json({ error: 'Ruta API no encontrada' });
    }
    const indexHtml = path.join(distPublicDir, 'index.html');
    if (fs.existsSync(indexHtml)) {
        return res.sendFile(indexHtml);
    }
    res.status(200).send('ShadyFC Backend activo. Compilá la interfaz con npm run build:ui.');
});
// Arranque automático de protecciones y validación inicial
const server = app.listen(PORT, '127.0.0.1', () => {
    console.log(`\n==================================================`);
    console.log(`  SHADY FC — Panel de Control Inteligente`);
    console.log(`  Abierto en: http://127.0.0.1:${PORT}`);
    console.log(`==================================================\n`);
    syncPreventSleepState();
    syncGameDetectorLoop();
    const initialSettings = getSettings();
    if (initialSettings.botEnabled && initialSettings.aiMode === 'local') {
        void ensureLocalEngineRunning();
    }
    else if (initialSettings.aiMode === 'cloud') {
        void validateCloudConnection(initialSettings);
    }
    // Reconectar WhatsApp automáticamente si ya había vinculado QR antes
    if (getWhatsAppStatus().hasSavedSession) {
        void connectWhatsApp();
    }
});
const cleanShutdown = () => {
    stopLocalEngine('cierre de aplicación');
    shutdownWindowsGuards();
    server.close(() => process.exit(0));
};
process.on('SIGINT', cleanShutdown);
process.on('SIGTERM', cleanShutdown);
