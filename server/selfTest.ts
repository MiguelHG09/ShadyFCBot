import { getAllGuides, getSettings, isGuideEffectiveNow, normalizePhoneDigits } from './db.js';
import { generateChatCompletion, getActiveGameDetected, getAiStatus } from './aiEngine.js';
import { evaluateIncomingCustomerMessage } from './gorgiasBrain.js';
import { formatWhatsAppGroupAlertText } from './notifier.js';
import { checkRemoteGithubVersion } from './updater.js';
import {
  getAlertChannelsStatus,
  getWhatsAppStatus,
  sendTestDirectOwnerWhatsAppAlert,
  sendTestWhatsAppGroupAlert,
} from './whatsappService.js';
import { isAutoStartEnabled, isAutoStartSupported } from './windowsUtils.js';

/**
 * Revisión del sistema, escrita para la persona que usa el panel (en segunda persona).
 *  - Modo rápido (active = false): sin efectos, se puede consultar seguido (insignia y resumen del panel).
 *  - Modo completo (active = true): además prueba la IA con una pregunta real y manda una alerta de prueba.
 */
export type SelfTestFix =
  | { label: string; type: 'navigate'; tab: 'guides' | 'whatsapp' | 'persona' }
  | { label: string; type: 'request'; method: 'POST' | 'PUT'; url: string; body?: Record<string, unknown> };

export type SelfTestGroup = 'conexion' | 'respuestas' | 'avisos' | 'sistema';

export interface SelfTestItem {
  id: string;
  group: SelfTestGroup;
  label: string;
  status: 'ok' | 'warn' | 'fail';
  detail: string;
  fix?: SelfTestFix;
}

const fmtPhone = (digits: string) => (digits ? `+${digits}` : 'sin número');

let updateCache: { at: number; value: Awaited<ReturnType<typeof checkRemoteGithubVersion>> } | null = null;
async function getUpdateInfoCached() {
  if (!updateCache || Date.now() - updateCache.at > 30 * 60_000) {
    updateCache = { at: Date.now(), value: await checkRemoteGithubVersion() };
  }
  return updateCache.value;
}

export async function runSelfTest(opts: { active: boolean }): Promise<SelfTestItem[]> {
  const items: SelfTestItem[] = [];
  const settings = getSettings();
  const wa = getWhatsAppStatus();
  const connected = wa.state === 'connected' ? wa.connectedPhone : '';
  const owner = normalizePhoneDigits(settings.ownerPersonalWhatsapp || '');
  const store = normalizePhoneDigits(settings.storePhone || '');

  // ---------- Conexión ----------
  items.push(
    settings.botEnabled
      ? { id: 'bot', group: 'conexion', label: 'Bot encendido', status: 'ok', detail: 'Está atendiendo mensajes.' }
      : {
          id: 'bot',
          group: 'conexion',
          label: 'Bot encendido',
          status: 'warn',
          detail: 'El bot está en pausa: no le contesta a nadie.',
          fix: { label: 'Encender el bot', type: 'request', method: 'PUT', url: '/api/settings', body: { botEnabled: true } },
        }
  );

  if (settings.practiceMode) {
    items.push({
      id: 'practice',
      group: 'conexion',
      label: 'Modo práctica',
      status: 'warn',
      detail: 'Está activo: el bot no le contesta a los clientes, te manda a tus alertas lo que respondería. Apagalo cuando sus respuestas te convenzan.',
      fix: { label: 'Salir del modo práctica', type: 'request', method: 'PUT', url: '/api/settings', body: { practiceMode: false } },
    });
  }

  if (connected) {
    items.push({ id: 'whatsapp', group: 'conexion', label: 'WhatsApp', status: 'ok', detail: `Conectado a ${fmtPhone(connected)}.` });
  } else {
    items.push({
      id: 'whatsapp',
      group: 'conexion',
      label: 'WhatsApp',
      status: 'fail',
      detail:
        wa.state === 'qr_ready'
          ? 'Falta escanear el código QR con el celular de la tienda (WhatsApp > Dispositivos vinculados).'
          : wa.state === 'connecting'
            ? 'Conectando con WhatsApp...'
            : 'No está conectado. Tocá "Conectar WhatsApp" y escaneá el código con el celular de la tienda.',
      fix: { label: 'Ir a WhatsApp', type: 'navigate', tab: 'whatsapp' },
    });
  }

  if (connected) {
    if (owner && connected === owner) {
      items.push({
        id: 'numbers',
        group: 'conexion',
        label: 'Números',
        status: 'warn',
        detail: `El bot está vinculado a tu WhatsApp personal (${fmtPhone(owner)}): las alertas no te van a sonar.`,
        fix: { label: 'Revisar números', type: 'navigate', tab: 'whatsapp' },
      });
    } else if (store !== connected) {
      items.push({
        id: 'numbers',
        group: 'conexion',
        label: 'Números',
        status: 'warn',
        detail: `Tu link de WhatsApp para Instagram lleva a ${fmtPhone(store)}, pero el bot está en ${fmtPhone(connected)}.`,
        fix: { label: `Usar ${fmtPhone(connected)} en el link`, type: 'request', method: 'PUT', url: '/api/settings', body: { storePhone: connected } },
      });
    } else {
      items.push({
        id: 'numbers',
        group: 'conexion',
        label: 'Números',
        status: 'ok',
        detail: `Tienda: ${fmtPhone(connected)}. Tus alertas llegan a ${fmtPhone(owner)}.`,
      });
    }
    if (settings.lineSharingMode === 'shared_personal' && connected !== owner) {
      items.push({
        id: 'line_mode',
        group: 'conexion',
        label: 'Modo de línea',
        status: 'warn',
        detail:
          'Está en "Número compartido", que es para un número personal. En un número solo de tienda, un "Hola" de un cliente se queda sin respuesta.',
        fix: {
          label: 'Cambiar a Número Exclusivo de Tienda',
          type: 'request',
          method: 'PUT',
          url: '/api/settings',
          body: { lineSharingMode: 'dedicated_store' },
        },
      });
    }
  }

  // ---------- Respuestas ----------
  const guides = getAllGuides();
  const active = guides.filter((g) => isGuideEffectiveNow(g));
  const activeExamples = active.filter((g) => g.isExample).length;
  const pausedExamples = guides.filter((g) => g.isExample && !isGuideEffectiveNow(g)).length;
  if (activeExamples > 0) {
    items.push({
      id: 'guides',
      group: 'respuestas',
      label: 'Guías',
      status: 'warn',
      detail: `Tenés ${activeExamples} guía(s) de EJEMPLO activas, con precios inventados: el bot podría decírselos a un cliente.`,
      fix: { label: 'Pausar las de ejemplo', type: 'request', method: 'POST', url: '/api/guides/pause-examples' },
    });
  } else if (active.length === 0) {
    items.push({
      id: 'guides',
      group: 'respuestas',
      label: 'Guías',
      status: 'warn',
      detail:
        'No tenés guías activas: el bot solo saluda y te pasa todas las preguntas (precios, envíos, pagos). Cargá tus datos reales en Guías.',
      fix: { label: 'Ir a Guías', type: 'navigate', tab: 'guides' },
    });
  } else {
    items.push({
      id: 'guides',
      group: 'respuestas',
      label: 'Guías',
      status: 'ok',
      detail:
        `${active.length} guía(s) activa(s).` +
        (pausedExamples ? ` ${pausedExamples} de ejemplo en pausa (editalas con tus datos si las querés usar).` : ''),
    });
  }

  const game = getActiveGameDetected();
  const gamePaused =
    game && settings.gameDetectorEnabled && settings.gameDetectorAction === 'pause_bot' && settings.aiMode === 'local';
  if (gamePaused) {
    items.push({
      id: 'ai',
      group: 'respuestas',
      label: 'Inteligencia artificial',
      status: 'warn',
      detail: `Tenés un juego abierto (${game}): la IA está en pausa para liberar la tarjeta gráfica. Los clientes que escriban te llegan como alerta.`,
    });
  } else if (!opts.active) {
    const ai = await getAiStatus(false);
    const ready = settings.aiMode === 'local' ? ai.local.serverRunning : ai.cloud.hasKey;
    items.push(
      ready
        ? { id: 'ai', group: 'respuestas', label: 'Inteligencia artificial', status: 'ok', detail: settings.aiMode === 'local' ? `Lista en la tarjeta gráfica (${ai.local.selectedModel}).` : 'Lista (API en la nube).' }
        : {
            id: 'ai',
            group: 'respuestas',
            label: 'Inteligencia artificial',
            status: 'warn',
            detail: settings.aiMode === 'local' ? ai.local.message : ai.cloud.message,
          }
    );
  } else {
    const t0 = Date.now();
    let aiOk = false;
    try {
      const { engineUsed } = await generateChatCompletion([{ role: 'user', content: 'Responde solo: OK' }], { maxTokens: 8 });
      aiOk = true;
      items.push({
        id: 'ai',
        group: 'respuestas',
        label: 'Inteligencia artificial',
        status: 'ok',
        detail: `Respondió en ${((Date.now() - t0) / 1000).toFixed(1)} s (${engineUsed === 'local' ? 'tarjeta gráfica de la PC' : 'API en la nube'}).`,
      });
    } catch (err) {
      items.push({
        id: 'ai',
        group: 'respuestas',
        label: 'Inteligencia artificial',
        status: 'fail',
        detail: `No respondió: ${err instanceof Error ? err.message : 'error desconocido'}`,
      });
    }

    if (aiOk) {
      const question = 'Hola, ¿qué precio tienen las camisas?';
      try {
        const r = await evaluateIncomingCustomerMessage({ incomingText: question, customerName: 'Cliente de prueba', isFirstBotReplyInChat: true });
        if (r.decision === 'replied' && r.replyText) {
          items.push({ id: 'reply', group: 'respuestas', label: 'Prueba de respuesta', status: 'ok', detail: `A "${question}" contestaría: "${r.replyText}"` });
        } else if (r.decision === 'handoff_order' || r.decision === 'handoff_unknown') {
          items.push({
            id: 'reply',
            group: 'respuestas',
            label: 'Prueba de respuesta',
            status: active.length === 0 ? 'warn' : 'ok',
            detail:
              `A "${question}" te pasaría el chat` +
              (r.replyText ? ` y le diría al cliente: "${r.replyText}"` : '') +
              (active.length === 0 ? '. Es lo esperado mientras no tengas guías activas.' : `. ${r.reasonNote}`),
          });
        } else {
          items.push({
            id: 'reply',
            group: 'respuestas',
            label: 'Prueba de respuesta',
            status: 'warn',
            detail: `Tomó "${question}" como un mensaje personal y no contestaría. Revisá "Cómo se usa este número" en WhatsApp y Alertas.`,
          });
        }
      } catch (err) {
        items.push({
          id: 'reply',
          group: 'respuestas',
          label: 'Prueba de respuesta',
          status: 'fail',
          detail: `No pudo armar una respuesta: ${err instanceof Error ? err.message : 'error desconocido'}`,
        });
      }
    }
  }

  // ---------- Avisos ----------
  const channels = getAlertChannelsStatus();
  if (!channels.anyEffective) {
    items.push({
      id: 'alerts',
      group: 'avisos',
      label: 'Alertas a tu celular',
      status: 'fail',
      detail: channels.warning || 'No hay ningún canal de alerta activo.',
      fix: { label: 'Configurar alertas', type: 'navigate', tab: 'whatsapp' },
    });
  } else if (!opts.active) {
    const where = [
      channels.whatsappGroup.active ? `grupo "${settings.whatsappAlertGroupName || 'de alertas'}"` : '',
      channels.directWhatsapp.active ? 'tu WhatsApp personal' : '',
      channels.ntfy.active ? 'ntfy' : '',
    ].filter(Boolean);
    items.push({
      id: 'alerts',
      group: 'avisos',
      label: 'Alertas a tu celular',
      status: channels.notice ? 'warn' : 'ok',
      detail: `Te llegan por: ${where.join(' y ')}.${channels.notice ? ` ${channels.notice}` : ''}`,
      fix: channels.notice
        ? { label: 'Dejar solo el grupo', type: 'request', method: 'PUT', url: '/api/settings', body: { directWhatsappAlertEnabled: false } }
        : undefined,
    });
  } else {
    const text = formatWhatsAppGroupAlertText({
      customerName: 'PRUEBA del sistema',
      customerPhoneDigits: '',
      reasonLabel: 'Revisión completa',
      summary: 'Si ves este mensaje, las alertas de ShadyFC funcionan. No hace falta responder.',
      lastCustomerMessage: 'Mensaje de prueba',
    });
    const sentTo: string[] = [];
    const notes: string[] = [];
    if (channels.directWhatsapp.active) {
      const r = await sendTestDirectOwnerWhatsAppAlert(text);
      if (r.sent) sentTo.push('tu WhatsApp personal');
      else notes.push(r.note);
    }
    if (channels.whatsappGroup.active) {
      const r = await sendTestWhatsAppGroupAlert(text);
      if (r.sent) sentTo.push(`el grupo "${settings.whatsappAlertGroupName || 'de alertas'}"`);
      else notes.push(r.note);
    }
    if (channels.ntfy.active) sentTo.push('ntfy');
    if (sentTo.length === 0) {
      items.push({ id: 'alerts', group: 'avisos', label: 'Alertas a tu celular', status: 'fail', detail: `No salió la alerta de prueba. ${notes.join(' ')}` });
    } else {
      items.push({
        id: 'alerts',
        group: 'avisos',
        label: 'Alertas a tu celular',
        status: channels.notice ? 'warn' : 'ok',
        detail: `Te mandamos una alerta de prueba a ${sentTo.join(' y ')}. Fijate que te haya llegado.${channels.notice ? ` ${channels.notice}` : ''}`,
        fix: channels.notice
          ? { label: 'Dejar solo el grupo', type: 'request', method: 'PUT', url: '/api/settings', body: { directWhatsappAlertEnabled: false } }
          : undefined,
      });
    }
  }

  // ---------- Sistema ----------
  if (isAutoStartSupported()) {
    items.push(
      isAutoStartEnabled()
        ? { id: 'autostart', group: 'sistema', label: 'Abrir solo al prender la PC', status: 'ok', detail: 'Activado: si la PC se reinicia, el bot vuelve solo.' }
        : {
            // Es una preferencia (toggle), no un problema: no se cuenta como "para revisar"
            id: 'autostart',
            group: 'sistema',
            label: 'Abrir solo al prender la PC',
            status: 'ok',
            detail: 'Apagado (lo podés activar en Ajustes). Si la PC se reinicia, abrí ShadyFC con "Abrir ShadyFC".',
          }
    );
  }

  try {
    const u = await getUpdateInfoCached();
    if (u.hasUpdate && u.remoteVersion) {
      items.push({
        id: 'update',
        group: 'sistema',
        label: 'Actualizaciones',
        status: 'warn',
        detail: `Hay una versión nueva (v${u.remoteVersion}). Tocá "Instalar versión nueva" arriba a la derecha.`,
      });
    } else if (u.remoteVersion) {
      items.push({ id: 'update', group: 'sistema', label: 'Actualizaciones', status: 'ok', detail: `Tenés la última versión (v${u.currentVersion}).` });
    }
  } catch {
    // sin internet: no es critico para atender
  }

  return items;
}

/** Despues de una actualizacion, que la proxima revision vuelva a consultar GitHub. */
export function clearUpdateCache(): void {
  updateCache = null;
}
