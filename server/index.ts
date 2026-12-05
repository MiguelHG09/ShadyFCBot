import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import QRCode from 'qrcode';
import {
  addProtectedContact,
  clearAllConflicts,
  createGuide,
  deleteGuide,
  dismissConflict,
  exportUserCustomizations,
  getActiveConflicts,
  getAllGuides,
  getProtectedContacts,
  getRecentActivityLogs,
  getTodayActivityStats,
  getRecentSessions,
  getSettings,
  importUserCustomizations,
  isGuideEffectiveNow,
  isLegacyPublicNtfyTopic,
  MAX_ACTIVE_GUIDES,
  pauseExampleGuides,
  pruneActivityLogs,
  removeProtectedContact,
  resetChatSession,
  updateGuide,
  updateSettings,
} from './db.js';
import {
  ensureLocalEngineRunning,
  getAiStatus,
  restartLocalEngine,
  stopLocalEngine,
  validateCloudConnection,
} from './aiEngine.js';
import {
  detectConflictsForGuide,
  evaluateIncomingCustomerMessage,
} from './gorgiasBrain.js';
import {
  buildWaMeDirectLink,
  formatWhatsAppGroupAlertText,
  sendNtfyPushAlert,
} from './notifier.js';
import {
  connectWhatsApp,
  disconnectWhatsApp,
  getAlertChannelsStatus,
  getWhatsAppStatus,
  listMyWhatsAppGroups,
  sendTestDirectOwnerWhatsAppAlert,
  sendTestWhatsAppGroupAlert,
  unlinkAndSwitchWhatsAppNumber,
} from './whatsappService.js';
import {
  applyLocalZipBase64Update,
  applyOnlineUpdate,
  checkRemoteGithubVersion,
  cleanupObsoleteFiles,
  getConfiguredRepoSlug,
  getCurrentAppVersion,
  isUpdateSigningEnabled,
  scheduleSelfRestart,
  UpdateVerificationError,
} from './updater.js';
import { runSelfTest } from './selfTest.js';
import {
  cleanupStaleSleepGuards,
  getWindowsGuardStatus,
  refreshAutoStartShortcut,
  setAutoStart,
  scanRunningGamesOnce,
  shutdownWindowsGuards,
  syncGameDetectorLoop,
  syncPreventSleepState,
} from './windowsUtils.js';

const app = express();
const PORT = Number(process.env.PORT || 3847);
const ACTIVITY_LOG_RETENTION_DAYS = 90;

// Un error async sin capturar no debe tumbar el bot entero (Node 22 cierra el proceso por defecto)
process.on('unhandledRejection', (reason) => {
  console.error('[ShadyFC] Promesa rechazada sin manejar:', reason);
});

/**
 * Guardia del panel local: la API no tiene login, asi que solo aceptamos peticiones dirigidas a
 * 127.0.0.1/localhost (bloquea DNS rebinding) y, si el navegador manda Origin, que sea el propio panel
 * (bloquea que una pagina web cualquiera dispare acciones como desvincular WhatsApp o instalar updates).
 */
const ALLOWED_HOSTS = new Set([`127.0.0.1:${PORT}`, `localhost:${PORT}`, '127.0.0.1:5173', 'localhost:5173']);
app.use((req, res, next) => {
  const host = String(req.headers.host || '').toLowerCase();
  if (!ALLOWED_HOSTS.has(host)) {
    return res.status(403).json({ error: 'Host no permitido.' });
  }
  const origin = req.headers.origin;
  if (origin) {
    let originHost = '';
    try {
      originHost = new URL(origin).host.toLowerCase();
    } catch {
      originHost = '';
    }
    if (!ALLOWED_HOSTS.has(originHost)) {
      return res.status(403).json({ error: 'Origen no permitido.' });
    }
  }
  next();
});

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
    const settings = getSettings();
    const [ai, guides, conflicts] = await Promise.all([
      getAiStatus(validate),
      Promise.resolve(getAllGuides()),
      Promise.resolve(getActiveConflicts()),
    ]);
    res.json({
      appVersion: getCurrentAppVersion(),
      configuredRepo: getConfiguredRepoSlug(),
      updatesSigned: isUpdateSigningEnabled(),
      settings,
      ai,
      whatsapp: getWhatsAppStatus(),
      alerts: getAlertChannelsStatus(),
      ntfyTopicIsPublic: settings.ntfyEnabled && isLegacyPublicNtfyTopic(settings.ntfyTopic),
      windows: getWindowsGuardStatus(),
      guidesSummary: {
        total: guides.length,
        active: guides.filter((g) => isGuideEffectiveNow(g)).length,
        maxActive: MAX_ACTIVE_GUIDES,
        conflictsCount: conflicts.length,
        examplesActive: guides.filter((g) => g.isExample && isGuideEffectiveNow(g)).length,
        examplesTotal: guides.filter((g) => g.isExample).length,
      },
    });
  } catch (err) {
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
    } else if (
      updated.aiMode === 'local' &&
      updated.botEnabled &&
      prev.localModelFile !== updated.localModelFile &&
      prev.localModelFile !== ''
    ) {
      // Eligió otro .gguf en la interfaz: recargar llama-server con el modelo nuevo
      void restartLocalEngine('cambio de modelo');
    } else if (updated.aiMode === 'local' && updated.botEnabled) {
      void ensureLocalEngineRunning();
    }

    if (!updated.botEnabled) {
      stopLocalEngine('bot pausado manualmente');
    }

    res.json({ settings: getSettings(), notice: validationNotice });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'Error guardando ajustes' });
  }
});

// Validación explícita de conexiones IA (Local y Cloud)
app.post('/api/ai/validate', async (req, res) => {
  try {
    const target = req.body?.target as 'local' | 'cloud' | 'both' | undefined;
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
  } catch (err) {
    res.status(500).json({ ok: false, message: err instanceof Error ? err.message : 'Error' });
  }
});

app.post('/api/ai/stop-local', (_req, res) => {
  stopLocalEngine('descarga manual de VRAM');
  res.json({ ok: true });
});

app.put('/api/windows/autostart', (req, res) => {
  try {
    setAutoStart(Boolean(req.body?.enabled));
    res.json({ ok: true, windows: getWindowsGuardStatus() });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo cambiar el inicio automático.' });
  }
});

// Revisión rápida (sin efectos): insignia del menú y resumen del Centro de Mando
app.get('/api/system/health', async (_req, res) => {
  try {
    res.json({ items: await runSelfTest({ active: false }), checkedAt: new Date().toISOString() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'No se pudo revisar el estado.' });
  }
});

// Revisión completa: prueba la IA con una pregunta y manda una alerta de prueba
let selfTestRunning: Promise<unknown> | null = null;
app.post('/api/system/self-test', async (_req, res) => {
  if (selfTestRunning) return res.status(409).json({ error: 'Ya hay una revisión en curso.' });
  try {
    selfTestRunning = runSelfTest({ active: true });
    res.json({ items: await selfTestRunning, checkedAt: new Date().toISOString() });
  } catch (err) {
    res.status(500).json({ error: err instanceof Error ? err.message : 'No se pudo completar la revisión.' });
  } finally {
    selfTestRunning = null;
  }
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
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'No se pudo crear la guía' });
  }
});

app.put('/api/guides/:id', async (req, res) => {
  try {
    const prevGuides = getAllGuides();
    const prev = prevGuides.find((g) => g.id === req.params.id);
    const updated = updateGuide(req.params.id, req.body);

    const contentChanged =
      prev &&
      (prev.whenCustomerAsks !== updated.whenCustomerAsks ||
        prev.replyKnowledge !== updated.replyKnowledge ||
        (!prev.enabled && updated.enabled));

    const conflicts =
      contentChanged || !updated.enabled
        ? await detectConflictsForGuide(updated)
        : getActiveConflicts();

    res.json({ guide: updated, guides: getAllGuides(), conflicts });
  } catch (err) {
    res.status(400).json({ error: err instanceof Error ? err.message : 'Error actualizando guía' });
  }
});

app.delete('/api/guides/:id', (req, res) => {
  deleteGuide(req.params.id);
  res.json({ guides: getAllGuides(), conflicts: getActiveConflicts() });
});

app.post('/api/guides/pause-examples', (_req, res) => {
  const paused = pauseExampleGuides();
  res.json({ paused, guides: getAllGuides(), conflicts: getActiveConflicts() });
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
    } catch {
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
        reasonNote:
          'Bloqueado sin pasar por la IA: es un contacto protegido o un chat que ya tenías.',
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
  } catch (err) {
    res.status(500).json({
      error:
        err instanceof Error
          ? err.message
          : 'Error al consultar el motor IA. Revisá el estado del modelo en Inicio.',
    });
  }
});

// WhatsApp endpoints
const sendError = (res: express.Response, err: unknown, fallback: string) =>
  res.status(500).json({ error: err instanceof Error ? err.message : fallback });

app.post('/api/whatsapp/connect', async (_req, res) => {
  try {
    res.json(await connectWhatsApp());
  } catch (err) {
    sendError(res, err, 'No se pudo iniciar WhatsApp.');
  }
});

app.post('/api/whatsapp/disconnect', async (_req, res) => {
  try {
    res.json(await disconnectWhatsApp());
  } catch (err) {
    sendError(res, err, 'No se pudo pausar WhatsApp.');
  }
});

app.post('/api/whatsapp/unlink', async (_req, res) => {
  try {
    res.json(await unlinkAndSwitchWhatsAppNumber());
  } catch (err) {
    sendError(res, err, 'No se pudo desvincular WhatsApp.');
  }
});

app.get('/api/whatsapp/groups', async (_req, res) => {
  try {
    res.json({ groups: await listMyWhatsAppGroups() });
  } catch (err) {
    sendError(res, err, 'No se pudieron cargar los grupos.');
  }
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
  try {
    const [direct, ntfyRes, group] = await Promise.all([
      sendTestDirectOwnerWhatsAppAlert(formattedText),
      settings.ntfyEnabled
        ? sendNtfyPushAlert(samplePayload)
        : Promise.resolve({ ok: false, error: 'ntfy apagado' }),
      sendTestWhatsAppGroupAlert(formattedText),
    ]);

    res.json({
      directWhatsappSent: direct.sent,
      directWhatsappNote: direct.note,
      ntfyOk: ntfyRes.ok,
      ntfyError: ntfyRes.error || '',
      whatsappGroupSent: group.sent,
      whatsappGroupNote: group.note,
      alerts: getAlertChannelsStatus(),
    });
  } catch (err) {
    sendError(res, err, 'No se pudo enviar la alerta de prueba.');
  }
});

// Sistema de Actualizaciones Rapidas (sin tocar /models ni /data)
app.get('/api/system/check-update', async (req, res) => {
  try {
    const repoUrl = req.query.repo ? String(req.query.repo) : undefined;
    res.json(await checkRemoteGithubVersion(repoUrl));
  } catch (err) {
    sendError(res, err, 'No se pudo verificar la actualización.');
  }
});

app.get('/api/system/export-backup', (_req, res) => {
  const backup = exportUserCustomizations();
  res.json(backup);
});

app.post('/api/system/import-backup', (req, res) => {
  try {
    importUserCustomizations(req.body || {});
    res.json({ ok: true, message: 'Respaldo de guias, tono y ajustes restaurado.' });
  } catch (err) {
    res.status(400).json({ ok: false, error: err instanceof Error ? err.message : 'Respaldo invalido' });
  }
});

app.post('/api/system/update-online', async (req, res) => {
  try {
    const repoUrl = req.body?.repoUrl as string | undefined;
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
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Error aplicando actualizacion en linea',
    });
  }
});

app.post('/api/system/update-zip', async (req, res) => {
  try {
    const base64Zip = req.body?.base64Zip as string | undefined;
    if (!base64Zip) {
      return res.status(400).json({ ok: false, error: 'Selecciona un archivo .zip de actualizacion.' });
    }
    const result = await applyLocalZipBase64Update(base64Zip, { allowUnsigned: req.body?.allowUnsigned === true });
    res.json({
      ok: true,
      newVersion: result.newVersion,
      message: `Paquete v${result.newVersion} instalado. Reiniciando servidor...`,
    });
    scheduleSelfRestart();
  } catch (err) {
    res.status(400).json({
      ok: false,
      error: err instanceof Error ? err.message : 'Archivo .zip invalido',
      needsConfirmation: err instanceof UpdateVerificationError && err.unsigned,
    });
  }
});

// Reiniciar / apagar desde el panel (lo mismo que "Detener ShadyFC.bat", sin ir a la carpeta)
app.post('/api/system/restart', (_req, res) => {
  res.json({ ok: true, message: 'Reiniciando ShadyFC...' });
  scheduleSelfRestart();
});

app.post('/api/system/shutdown', (_req, res) => {
  res.json({ ok: true, message: 'ShadyFC se está apagando.' });
  setTimeout(() => {
    // El aviso de parada hace que el vigilante no lo vuelva a abrir
    try {
      fs.mkdirSync(path.resolve(process.cwd(), 'data'), { recursive: true });
      fs.writeFileSync(path.resolve(process.cwd(), 'data', 'stop.flag'), 'stop');
    } catch {
      // ignore
    }
    stopLocalEngine('apagado desde el panel');
    shutdownWindowsGuards();
    void disconnectWhatsApp().finally(() => process.exit(0));
    setTimeout(() => process.exit(0), 3000).unref();
  }, 500);
});

// Logs y sesiones
app.get('/api/activity', (_req, res) => {
  res.json({
    logs: getRecentActivityLogs(60),
    sessions: getRecentSessions(30),
    today: getTodayActivityStats(),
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

  cleanupStaleSleepGuards();
  // Restos de versiones anteriores (lanzadores duplicados, compilados viejos) y acceso de inicio
  try {
    const removed = cleanupObsoleteFiles();
    if (removed.length) console.log('[ShadyFC] Archivos viejos eliminados:', removed.join(', '));
  } catch {
    // ignore
  }
  refreshAutoStartShortcut();
  syncPreventSleepState();
  syncGameDetectorLoop();

  // Los registros guardan mensajes de clientes: no los acumulamos para siempre
  try {
    pruneActivityLogs(ACTIVITY_LOG_RETENTION_DAYS);
  } catch {
    // ignore
  }
  setInterval(() => {
    try {
      pruneActivityLogs(ACTIVITY_LOG_RETENTION_DAYS);
    } catch {
      // ignore
    }
  }, 24 * 3600 * 1000).unref();

  const initialSettings = getSettings();
  if (initialSettings.botEnabled && initialSettings.aiMode === 'local') {
    void ensureLocalEngineRunning();
  } else if (initialSettings.aiMode === 'cloud') {
    void validateCloudConnection(initialSettings);
  }

  // Reconectar WhatsApp automáticamente si ya había vinculado QR antes
  if (getWhatsAppStatus().hasSavedSession) {
    void connectWhatsApp().catch((err) => console.error('[ShadyFC] No se pudo reconectar WhatsApp:', err));
  }
});

const cleanShutdown = () => {
  stopLocalEngine('cierre de aplicación');
  shutdownWindowsGuards();
  server.close(() => process.exit(0));
};

process.on('SIGINT', cleanShutdown);
process.on('SIGTERM', cleanShutdown);
