import makeWASocket, {
  DisconnectReason,
  fetchLatestBaileysVersion,
  makeCacheableSignalKeyStore,
  useMultiFileAuthState,
  type proto,
  type WASocket,
} from '@whiskeysockets/baileys';
import fs from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import QRCode from 'qrcode';
import {
  addActivityLog,
  addProtectedContact,
  getChatSession,
  getPnForLid,
  getSettings,
  isPausedSessionExpired,
  isProtectedPersonalContact,
  isSavedContact,
  normalizePhoneDigits,
  normalizeUserJid,
  rememberLidMapping,
  upsertChatSession,
  upsertSavedContacts,
  type ChatSessionRecord,
} from './db.js';
import { evaluateIncomingCustomerMessage } from './gorgiasBrain.js';
import { formatWhatsAppGroupAlertText, sendNtfyPushAlert } from './notifier.js';

const AUTH_DIR = path.resolve(process.cwd(), 'data', 'whatsapp_auth');
const logger = pino({ level: 'silent' });

export type WhatsAppConnectionState = 'disconnected' | 'connecting' | 'qr_ready' | 'connected';

export interface WhatsAppStatusSnapshot {
  state: WhatsAppConnectionState;
  qrDataUrl: string | null;
  connectedPhone: string;
  connectedName: string;
  hasSavedSession: boolean;
  lastError: string;
}

export interface AlertChannelState {
  active: boolean;
  note: string;
}

export interface AlertChannelsStatus {
  directWhatsapp: AlertChannelState;
  whatsappGroup: AlertChannelState;
  ntfy: AlertChannelState;
  anyEffective: boolean;
  warning: string;
  notice: string;
}

// Baileys v7: remoteJidAlt trae la "otra cara" del chat (numero si llegó como @lid, o al revés).
// senderPn/senderLid son los nombres que usaba v6; se aceptan ambos.
type MessageKeyWithAlt = proto.IMessageKey & { remoteJidAlt?: string; senderPn?: string; senderLid?: string };

const PAUSED_STATUSES: ChatSessionRecord['status'][] = ['owner_takeover', 'handoff_pending', 'ignored'];

let sock: WASocket | null = null;
let connectionState: WhatsAppConnectionState = 'disconnected';
let currentQrDataUrl: string | null = null;
let connectedPhone = '';
let connectedName = '';
let lastError = '';
let manualDisconnect = false;
let reconnectAttempts = 0;
let reconnectTimer: NodeJS.Timeout | null = null;

// Control en memoria para anti-ban, agrupación (debounce) e identificación de mensajes propios del bot
const sentByBotMessageIds = new Set<string>();
// Copia de lo que envió el bot: WhatsApp la pide (getMessage) si el celular del cliente no pudo descifrarla
const sentMessageCache = new Map<string, proto.IMessage>();
const chatHistoryMap = new Map<string, { role: 'user' | 'assistant'; content: string }[]>();
// Cola por chat: nunca procesamos dos tandas del mismo cliente al mismo tiempo
const chatQueues = new Map<string, Promise<void>>();

interface PendingDebounceBucket {
  timer: NodeJS.Timeout;
  texts: string[];
  pushName: string;
  lastMsgObj: proto.IWebMessageInfo;
  replyJid: string;
  phoneDigits: string;
}
const debounceBuckets = new Map<string, PendingDebounceBucket>();

function hasSavedAuthFiles(): boolean {
  return fs.existsSync(path.join(AUTH_DIR, 'creds.json'));
}

export function getWhatsAppStatus(): WhatsAppStatusSnapshot {
  return {
    state: connectionState,
    qrDataUrl: currentQrDataUrl,
    connectedPhone,
    connectedName,
    hasSavedSession: hasSavedAuthFiles(),
    lastError,
  };
}

function rememberBotMessage(sent: proto.IWebMessageInfo | undefined | null): void {
  const id = sent?.key?.id;
  if (!id) return;
  sentByBotMessageIds.add(id);
  if (sent?.message) sentMessageCache.set(id, sent.message);
  if (sentByBotMessageIds.size > 500) {
    const first = sentByBotMessageIds.values().next().value;
    if (first) sentByBotMessageIds.delete(first);
  }
  if (sentMessageCache.size > 500) {
    const first = sentMessageCache.keys().next().value;
    if (first) sentMessageCache.delete(first);
  }
}

function unwrapMessage(msg: proto.IMessage | null | undefined): proto.IMessage | null | undefined {
  if (!msg) return msg;
  if (msg.ephemeralMessage?.message) return unwrapMessage(msg.ephemeralMessage.message);
  if (msg.viewOnceMessage?.message) return unwrapMessage(msg.viewOnceMessage.message);
  if (msg.viewOnceMessageV2?.message) return unwrapMessage(msg.viewOnceMessageV2.message);
  if (msg.documentWithCaptionMessage?.message) return unwrapMessage(msg.documentWithCaptionMessage.message);
  return msg;
}

function extractMessagePlainText(raw: proto.IMessage | null | undefined): string {
  const msg = unwrapMessage(raw);
  if (!msg) return '';
  if (msg.conversation) return msg.conversation;
  if (msg.extendedTextMessage?.text) return msg.extendedTextMessage.text;
  if (msg.imageMessage?.caption) return `[Imagen adjunta] ${msg.imageMessage.caption}`;
  if (msg.videoMessage?.caption) return `[Video adjunto] ${msg.videoMessage.caption}`;
  if (msg.documentMessage?.caption) return `[Documento adjunto] ${msg.documentMessage.caption}`;
  if (msg.buttonsResponseMessage?.selectedDisplayText)
    return msg.buttonsResponseMessage.selectedDisplayText;
  if (msg.listResponseMessage?.title) return msg.listResponseMessage.title;
  return '';
}

/** Audios, fotos sin texto, stickers, etc.: el bot no los entiende, pero no deben perderse. */
function detectMediaKind(raw: proto.IMessage | null | undefined): string | null {
  const msg = unwrapMessage(raw);
  if (!msg) return null;
  if (msg.audioMessage) return msg.audioMessage.ptt ? 'nota de voz' : 'audio';
  if (msg.imageMessage) return 'foto';
  if (msg.videoMessage) return 'video';
  if (msg.stickerMessage) return 'sticker';
  if (msg.documentMessage) return 'documento';
  if (msg.locationMessage || msg.liveLocationMessage) return 'ubicación';
  if (msg.contactMessage || msg.contactsArrayMessage) return 'contacto';
  return null;
}

function jidToPhoneDigits(jid: string): string {
  const left = jid.split('@')[0] || '';
  const base = left.split(':')[0] || '';
  return normalizePhoneDigits(base);
}

/**
 * WhatsApp manda cada vez mas chats como "@lid" (un ID que NO es el telefono).
 * Unificamos: chatId = numero@s.whatsapp.net cuando lo conocemos; replyJid = lo que mandó WhatsApp.
 */
function resolveChatIdentity(
  remoteJid: string,
  key: MessageKeyWithAlt | null | undefined
): { chatId: string; replyJid: string; phoneDigits: string; aliasIds: string[] } {
  const replyJid = normalizeUserJid(remoteJid);
  // En mensajes propios (fromMe) la "alt" puede ser la de Daniel, no la del chat: no se usa
  const alts = key && !key.fromMe ? [key.remoteJidAlt, key.senderPn, key.senderLid] : [];
  if (replyJid.endsWith('@lid')) {
    const altPn = alts.find((j) => j?.endsWith('@s.whatsapp.net'));
    const pnFromKey = altPn ? normalizeUserJid(altPn) : null;
    if (pnFromKey) rememberLidMapping(replyJid, pnFromKey);
    const pn = pnFromKey || getPnForLid(replyJid);
    if (pn) {
      return { chatId: pn, replyJid: remoteJid, phoneDigits: jidToPhoneDigits(pn), aliasIds: [pn, replyJid] };
    }
    return { chatId: replyJid, replyJid: remoteJid, phoneDigits: '', aliasIds: [replyJid] };
  }
  const aliasIds = [replyJid];
  const altLid = alts.find((j) => j?.endsWith('@lid'));
  if (altLid) {
    rememberLidMapping(altLid, replyJid);
    aliasIds.push(normalizeUserJid(altLid));
  }
  return { chatId: replyJid, replyJid: remoteJid, phoneDigits: jidToPhoneDigits(replyJid), aliasIds };
}

type SyncedContact = {
  id?: string | null;
  lid?: string | null;
  jid?: string | null; // Baileys v6
  phoneNumber?: string | null; // Baileys v7
  name?: string | null;
};

function storeContactsFromSync(contacts: SyncedContact[] | undefined): void {
  if (!contacts || contacts.length === 0) return;
  const saved: { ids: (string | undefined | null)[]; name: string }[] = [];
  for (const c of contacts) {
    const pn = [c.phoneNumber, c.jid, c.id].find((j) => j?.endsWith('@s.whatsapp.net'));
    const lid = [c.lid, c.id].find((j) => j?.endsWith('@lid'));
    if (lid && pn) rememberLidMapping(lid, pn);
    if (c.name && c.name.trim()) {
      saved.push({ ids: [c.id, lid, pn], name: c.name.trim() });
    }
  }
  try {
    upsertSavedContacts(saved);
  } catch {
    // no bloquear la conexion por un error guardando la agenda
  }
}

function clearReconnectTimer(): void {
  if (reconnectTimer) {
    clearTimeout(reconnectTimer);
    reconnectTimer = null;
  }
}

function scheduleReconnect(delayMs: number): void {
  clearReconnectTimer();
  reconnectTimer = setTimeout(() => {
    reconnectTimer = null;
    if (!manualDisconnect) {
      void connectWhatsApp().catch((err) => {
        lastError = err instanceof Error ? err.message : 'Error reconectando con WhatsApp.';
        scheduleReconnect(Math.min(60_000, 4000 * 2 ** reconnectAttempts++));
      });
    }
  }, delayMs);
}

export async function connectWhatsApp(): Promise<WhatsAppStatusSnapshot> {
  if (sock && (connectionState === 'connected' || connectionState === 'connecting' || connectionState === 'qr_ready')) {
    return getWhatsAppStatus();
  }

  clearReconnectTimer();
  manualDisconnect = false;
  lastError = '';
  connectionState = 'connecting';

  if (!fs.existsSync(AUTH_DIR)) {
    fs.mkdirSync(AUTH_DIR, { recursive: true });
  }

  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

  let version: [number, number, number] = [2, 3000, 1019707846];
  try {
    const latest = await fetchLatestBaileysVersion();
    if (latest?.version) {
      version = latest.version;
    }
  } catch {
    // Usa versión estable de respaldo si falla la consulta
  }

  const socket = makeWASocket({
    version,
    auth: {
      creds: state.creds,
      keys: makeCacheableSignalKeyStore(state.keys, logger),
    },
    logger,
    browser: ['ShadyFC Panel', 'Desktop', '1.0.0'],
    markOnlineOnConnect: false,
    syncFullHistory: false,
    // Permite reenviar un mensaje del bot si el celular del cliente pide reintento
    getMessage: async (key) => (key.id ? sentMessageCache.get(key.id) : undefined),
  });

  sock = socket;

  socket.ev.on('creds.update', saveCreds);

  // Agenda de contactos para el Escudo Personal (se guarda en disco: tras reiniciar no se vuelve a recibir)
  socket.ev.on('contacts.upsert', (contacts) => storeContactsFromSync(contacts));
  socket.ev.on('contacts.update', (updates) => storeContactsFromSync(updates));

  socket.ev.on('lid-mapping.update', (mapping) => {
    try {
      rememberLidMapping(mapping.lid, mapping.pn);
    } catch {
      // ignore
    }
  });

  socket.ev.on('messaging-history.set', ({ chats, contacts, lidPnMappings }) => {
    for (const m of lidPnMappings || []) rememberLidMapping(m.lid, m.pn);
    storeContactsFromSync(contacts);
    const settings = getSettings();
    if (settings.ignorePreexistingChats) {
      for (const ch of chats || []) {
        if (!ch.id || !(ch.id.endsWith('@s.whatsapp.net') || ch.id.endsWith('@lid'))) continue;
        const { chatId } = resolveChatIdentity(ch.id, null);
        if (!getChatSession(chatId)) {
          addProtectedContact(normalizeUserJid(ch.id), ch.name || 'Chat previo existente', 'preexisting');
        }
      }
    }
  });

  socket.ev.on('connection.update', async (update) => {
    if (sock !== socket) return; // eventos de un socket viejo
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      connectionState = 'qr_ready';
      try {
        currentQrDataUrl = await QRCode.toDataURL(qr, {
          margin: 2,
          width: 300,
          color: { dark: '#0B0E14', light: '#FFFFFF' },
        });
      } catch {
        currentQrDataUrl = null;
      }
    }

    if (connection === 'open') {
      connectionState = 'connected';
      currentQrDataUrl = null;
      lastError = '';
      reconnectAttempts = 0;
      const meId = socket.user?.id || '';
      connectedPhone = jidToPhoneDigits(meId);
      connectedName = socket.user?.name || 'WhatsApp Vinculado';
    }

    if (connection === 'close') {
      sock = null;
      currentQrDataUrl = null;
      const statusCode = (lastDisconnect?.error as { output?: { statusCode?: number } })?.output
        ?.statusCode;

      if (statusCode === DisconnectReason.loggedOut) {
        connectionState = 'disconnected';
        connectedPhone = '';
        connectedName = '';
        lastError = 'Sesión cerrada desde el teléfono. Podés vincular un nuevo código QR.';
        try {
          fs.rmSync(AUTH_DIR, { recursive: true, force: true });
        } catch {
          // ignore
        }
      } else if (statusCode === DisconnectReason.connectionReplaced) {
        // Otra instancia abrió esta misma sesión: si reconectamos, se pelean en bucle
        connectionState = 'disconnected';
        lastError =
          'Otra ventana o PC abrió esta misma sesión de ShadyFC y reemplazó la conexión. Cerrá la otra y tocá "Conectar WhatsApp".';
      } else if (statusCode === DisconnectReason.forbidden) {
        connectionState = 'disconnected';
        lastError = 'WhatsApp rechazó la conexión (403). Revisá el teléfono antes de volver a intentar.';
      } else if (!manualDisconnect) {
        connectionState = 'connecting';
        const delay =
          statusCode === DisconnectReason.restartRequired
            ? 500
            : Math.min(60_000, 4000 * 2 ** reconnectAttempts++);
        lastError = `Reconectando con WhatsApp en ${Math.round(delay / 1000)} s...`;
        scheduleReconnect(delay);
      } else {
        connectionState = 'disconnected';
      }
    }
  });

  socket.ev.on('messages.upsert', ({ messages, type }) => {
    if (type !== 'notify') return;
    try {
      handleIncomingBatch(messages);
    } catch (err) {
      lastError = err instanceof Error ? err.message : 'Error leyendo mensajes entrantes.';
    }
  });

  return getWhatsAppStatus();
}

function handleIncomingBatch(messages: proto.IWebMessageInfo[]): void {
  const settings = getSettings();

  for (const msg of messages) {
    const remoteJid = msg.key?.remoteJid;
    if (!remoteJid) continue;

    // Barrera 1A: Ignorar grupos, canales, estados y difusión al 100%
    if (
      remoteJid === 'status@broadcast' ||
      remoteJid.endsWith('@g.us') ||
      remoteJid.endsWith('@broadcast') ||
      remoteJid.endsWith('@newsletter')
    ) {
      continue;
    }

    const key = msg.key as MessageKeyWithAlt;
    const msgId = key.id || '';
    const { chatId, replyJid, phoneDigits, aliasIds } = resolveChatIdentity(remoteJid, key);

    // Barrera 1B: Detectar si Daniel escribió manualmente desde su celular o WhatsApp Web
    if (key.fromMe) {
      if (msgId && sentByBotMessageIds.has(msgId)) {
        continue; // Fue enviado por nuestro propio bot
      }
      const existing = getChatSession(chatId);
      if (!existing) {
        // Daniel inició conversación con alguien -> proteger como personal / manual
        // (pushName en un mensaje propio es el nombre de Daniel, no del contacto)
        addProtectedContact(chatId, 'Chat que iniciaste vos', 'owner_initiated');
      }
      upsertChatSession({ chatId, status: 'owner_takeover' });
      const pending = debounceBuckets.get(chatId);
      if (pending) {
        clearTimeout(pending.timer);
        debounceBuckets.delete(chatId);
      }
      continue;
    }

    if (!settings.botEnabled) continue;

    // El WhatsApp personal de Daniel nunca es tratado como cliente (ej. cuando prueba la tienda o responde una alerta)
    const ownerDigits = getOwnerDigits();
    if (ownerDigits.length >= 8 && phoneDigits.length >= 8 && phoneDigits.slice(-8) === ownerDigits.slice(-8)) {
      continue;
    }

    const customerLabel = msg.pushName || (phoneDigits ? `+${phoneDigits}` : 'Contacto');

    // Barrera 1C: Lista de Contactos Personales Protegidos o Contactos Guardados
    if (isProtectedPersonalContact(aliasIds, phoneDigits)) continue;
    if (settings.lineSharingMode === 'shared_personal' && settings.ignoreSavedContacts && isSavedContact(aliasIds)) {
      continue;
    }

    let session = getChatSession(chatId);
    if (session && isPausedSessionExpired(session, settings.sessionResumeHours)) {
      // Pasaron X horas sin actividad de Daniel/bot: el chat vuelve al bot con contador limpio
      session = upsertChatSession({ chatId, status: 'bot_active', autoRepliesCount: 0 });
    }
    if (session && PAUSED_STATUSES.includes(session.status)) continue;

    const text = extractMessagePlainText(msg.message).trim();

    if (!text) {
      const mediaKind = detectMediaKind(msg.message);
      if (mediaKind) {
        handleMediaWithoutText({ chatId, replyJid, phoneDigits, customerLabel, mediaKind, msg, session });
      }
      continue;
    }

    // Agrupador de mensajes cortados (Debounce de X segundos)
    const waitMs = Math.max(2, Math.min(20, settings.debounceSeconds || 6)) * 1000;
    const existingBucket = debounceBuckets.get(chatId);
    if (existingBucket) {
      clearTimeout(existingBucket.timer);
      existingBucket.texts.push(text);
      existingBucket.lastMsgObj = msg;
      existingBucket.replyJid = replyJid;
      if (msg.pushName) existingBucket.pushName = msg.pushName;
      existingBucket.timer = setTimeout(() => enqueueConversation(chatId), waitMs);
    } else {
      debounceBuckets.set(chatId, {
        timer: setTimeout(() => enqueueConversation(chatId), waitMs),
        texts: [text],
        pushName: customerLabel,
        lastMsgObj: msg,
        replyJid,
        phoneDigits,
      });
    }
  }
}

function handleMediaWithoutText(params: {
  chatId: string;
  replyJid: string;
  phoneDigits: string;
  customerLabel: string;
  mediaKind: string;
  msg: proto.IWebMessageInfo;
  session: ChatSessionRecord | null;
}): void {
  const settings = getSettings();
  const { chatId, replyJid, phoneDigits, customerLabel, mediaKind, msg, session } = params;
  const isKnownCustomer = session?.classification === 'store_customer';
  const isStoreLine = settings.lineSharingMode === 'dedicated_store';

  if (isKnownCustomer || isStoreLine) {
    // El bot no puede escuchar ni ver: pasa el chat a Daniel en vez de dejarlo sin respuesta
    upsertChatSession({
      chatId,
      customerName: customerLabel,
      customerPhone: phoneDigits,
      classification: 'store_customer',
      status: 'handoff_pending',
      lastSummary: `Mandó ${mediaKind} sin texto.`,
    });
    addActivityLog({
      chatId,
      customerLabel,
      incomingText: `[${mediaKind}]`,
      decision: 'handoff_media',
      matchedGuides: [],
      outgoingText: '',
      engineUsed: 'deterministic',
      reasonNote: `El bot no puede ver ni escuchar ${mediaKind}: te pasó el chat.`,
    });
    void dispatchOwnerAlerts({
      remoteJid: replyJid,
      lastMsgObj: msg,
      customerName: customerLabel,
      customerPhoneDigits: phoneDigits,
      reasonLabel: `Mandó ${mediaKind}`,
      summary: `El cliente mandó ${mediaKind} sin texto. El bot no puede verlo/escucharlo.`,
      lastCustomerMessage: `[${mediaKind}]`,
    });
    return;
  }

  // Número compartido y remitente desconocido: puede ser personal, solo queda registrado
  addActivityLog({
    chatId,
    customerLabel,
    incomingText: `[${mediaKind}]`,
    decision: 'ignored_media',
    matchedGuides: [],
    outgoingText: '',
    engineUsed: 'deterministic',
    reasonNote: `Remitente nuevo mandó ${mediaKind} sin texto. El bot no responde; revisá el chat si es cliente.`,
  });
}

function enqueueConversation(chatId: string): void {
  const previous = chatQueues.get(chatId) ?? Promise.resolve();
  const next = previous
    .then(() => processBufferedConversation(chatId))
    .catch((err) => {
      lastError = err instanceof Error ? err.message : 'Error procesando mensaje.';
    })
    .finally(() => {
      if (chatQueues.get(chatId) === next) chatQueues.delete(chatId);
    });
  chatQueues.set(chatId, next);
}

/** true si Daniel tomó el chat (o se pausó el bot) mientras la IA pensaba o "escribía". */
function ownerTookOverMeanwhile(chatId: string): boolean {
  if (!getSettings().botEnabled) return true;
  const fresh = getChatSession(chatId);
  return Boolean(fresh && PAUSED_STATUSES.includes(fresh.status));
}

async function processBufferedConversation(chatId: string): Promise<void> {
  const bucket = debounceBuckets.get(chatId);
  if (!bucket) return;
  debounceBuckets.delete(chatId);
  clearTimeout(bucket.timer);
  if (!sock) return;

  const settings = getSettings();
  if (!settings.botEnabled) return;

  const combinedText = bucket.texts.join('\n').trim();
  const phoneDigits = bucket.phoneDigits;
  const customerName = bucket.pushName || '';
  const customerLabel = customerName || (phoneDigits ? `+${phoneDigits}` : 'Contacto');
  const session = getChatSession(chatId);

  // Daniel pudo haber respondido durante el debounce
  if (session && PAUSED_STATUSES.includes(session.status)) return;

  // Límite sano de turnos automáticos por chat antes de pasar a Daniel
  if (session && session.autoRepliesCount >= settings.maxAutoRepliesPerChat) {
    upsertChatSession({
      chatId,
      customerName,
      customerPhone: phoneDigits,
      status: 'handoff_pending',
      lastSummary: `Alcanzó límite de ${settings.maxAutoRepliesPerChat} respuestas automáticas.`,
    });
    addActivityLog({
      chatId,
      customerLabel,
      incomingText: combinedText,
      decision: 'handoff_unknown',
      matchedGuides: [],
      outgoingText: '',
      engineUsed: 'deterministic',
      reasonNote: `Llegó al límite de ${settings.maxAutoRepliesPerChat} respuestas automáticas: te pasó el chat.`,
    });
    await dispatchOwnerAlerts({
      remoteJid: bucket.replyJid,
      lastMsgObj: bucket.lastMsgObj,
      customerName,
      customerPhoneDigits: phoneDigits,
      reasonLabel: 'Conversación extendida',
      summary: `El cliente lleva varias consultas seguidas y requiere tu atención directa.`,
      lastCustomerMessage: combinedText,
    });
    return;
  }

  const history = chatHistoryMap.get(chatId) || [];

  try {
    const evalResult = await evaluateIncomingCustomerMessage({
      incomingText: combinedText,
      customerName,
      conversationHistory: history,
      isFirstBotReplyInChat: !session || !session.hasSentIntro,
    });

    if (evalResult.decision === 'ignored_personal' || evalResult.decision === 'ignored_ambiguous') {
      if (evalResult.decision === 'ignored_personal') {
        upsertChatSession({
          chatId,
          customerName,
          customerPhone: phoneDigits,
          classification: 'personal_ignored',
          status: 'ignored',
        });
      }
      addActivityLog({
        chatId,
        customerLabel,
        incomingText: combinedText,
        decision: evalResult.decision,
        matchedGuides: [],
        outgoingText: '',
        engineUsed: evalResult.engineUsed,
        reasonNote: evalResult.reasonNote,
      });
      return;
    }

    const isHandoffDecision =
      evalResult.decision === 'handoff_order' || evalResult.decision === 'handoff_unknown';

    // Modo práctica: no se le manda nada al cliente; la sugerencia te llega a vos
    if (settings.practiceMode) {
      upsertChatSession({
        chatId,
        customerName,
        customerPhone: phoneDigits,
        classification: 'store_customer',
        status: isHandoffDecision ? 'handoff_pending' : 'bot_active',
        autoRepliesCount: (session?.autoRepliesCount || 0) + (evalResult.replyText ? 1 : 0),
        lastSummary: evalResult.orderSummary || session?.lastSummary || '',
      });
      addActivityLog({
        chatId,
        customerLabel,
        incomingText: combinedText,
        decision: isHandoffDecision ? evalResult.decision : 'practice',
        matchedGuides: evalResult.matchedGuideTitles,
        outgoingText: evalResult.replyText,
        engineUsed: evalResult.engineUsed,
        reasonNote: `[Práctica: no se envió] ${evalResult.reasonNote}`.slice(0, 300),
      });
      await dispatchOwnerAlerts({
        remoteJid: bucket.replyJid,
        lastMsgObj: bucket.lastMsgObj,
        customerName,
        customerPhoneDigits: phoneDigits,
        reasonLabel: isHandoffDecision
          ? `${evalResult.decision === 'handoff_order' ? 'Intención de Orden' : 'Consulta Específica'} (práctica)`
          : 'Modo práctica',
        summary:
          (isHandoffDecision && evalResult.orderSummary ? `${evalResult.orderSummary} · ` : '') +
          (evalResult.replyText ? `El bot respondería: "${evalResult.replyText}"` : 'El bot no le respondería nada.'),
        lastCustomerMessage: combinedText,
      });
      return;
    }

    const logTakeoverSkip = () =>
      addActivityLog({
        chatId,
        customerLabel,
        incomingText: combinedText,
        decision: 'ignored_takeover',
        matchedGuides: evalResult.matchedGuideTitles,
        outgoingText: '',
        engineUsed: evalResult.engineUsed,
        reasonNote: 'Respondiste vos (o pausaste el bot) mientras la IA preparaba la respuesta: no se envió nada.',
      });

    // Enviar respuesta o mensaje puente con simulación humana ("Escribiendo...")
    if (evalResult.replyText && sock) {
      if (ownerTookOverMeanwhile(chatId)) return logTakeoverSkip();
      try {
        await sock.sendPresenceUpdate('composing', bucket.replyJid);
      } catch {
        // ignore
      }
      const typingMs = Math.min(6500, Math.max(2400, evalResult.replyText.length * 22));
      await new Promise((r) => setTimeout(r, typingMs));

      // Volver a revisar justo antes de enviar: Daniel pudo escribir durante el "Escribiendo..."
      if (ownerTookOverMeanwhile(chatId) || !sock) {
        try {
          await sock?.sendPresenceUpdate('paused', bucket.replyJid);
        } catch {
          // ignore
        }
        return logTakeoverSkip();
      }

      const sent = await sock.sendMessage(bucket.replyJid, { text: evalResult.replyText });
      rememberBotMessage(sent);
      try {
        await sock.sendPresenceUpdate('paused', bucket.replyJid);
      } catch {
        // ignore
      }

      history.push({ role: 'user', content: combinedText });
      history.push({ role: 'assistant', content: evalResult.replyText });
      chatHistoryMap.set(chatId, history.slice(-10));
    }

    const isHandoff =
      evalResult.decision === 'handoff_order' || evalResult.decision === 'handoff_unknown';

    upsertChatSession({
      chatId,
      customerName,
      customerPhone: phoneDigits,
      classification: 'store_customer',
      status: isHandoff ? 'handoff_pending' : 'bot_active',
      autoRepliesCount: (session?.autoRepliesCount || 0) + (evalResult.replyText ? 1 : 0),
      hasSentIntro: true,
      lastSummary: evalResult.orderSummary || session?.lastSummary || '',
    });

    addActivityLog({
      chatId,
      customerLabel,
      incomingText: combinedText,
      decision: evalResult.decision,
      matchedGuides: evalResult.matchedGuideTitles,
      outgoingText: evalResult.replyText,
      engineUsed: evalResult.engineUsed,
      reasonNote: evalResult.reasonNote,
    });

    if (isHandoff) {
      await dispatchOwnerAlerts({
        remoteJid: bucket.replyJid,
        lastMsgObj: bucket.lastMsgObj,
        customerName,
        customerPhoneDigits: phoneDigits,
        reasonLabel:
          evalResult.decision === 'handoff_order'
            ? 'Intención de Orden'
            : 'Consulta Específica',
        summary: evalResult.orderSummary,
        lastCustomerMessage: combinedText,
      });
    }
  } catch (err) {
    // Antes este error se tragaba en silencio y el cliente se quedaba sin respuesta ni aviso.
    const reason = err instanceof Error ? err.message : 'Error procesando mensaje.';
    lastError = reason;
    upsertChatSession({
      chatId,
      customerName,
      customerPhone: phoneDigits,
      status: 'handoff_pending',
      lastSummary: `El bot no pudo responder: ${reason}`.slice(0, 240),
    });
    addActivityLog({
      chatId,
      customerLabel,
      incomingText: combinedText,
      decision: 'failed',
      matchedGuides: [],
      outgoingText: '',
      engineUsed: 'none',
      reasonNote: `El bot no pudo responder y te pasó el chat: ${reason}`.slice(0, 300),
    });
    await dispatchOwnerAlerts({
      remoteJid: bucket.replyJid,
      lastMsgObj: bucket.lastMsgObj,
      customerName,
      customerPhoneDigits: phoneDigits,
      reasonLabel: 'Bot sin respuesta',
      summary: `El bot no pudo contestar (${reason.slice(0, 120)}). Revisá el chat.`,
      lastCustomerMessage: combinedText,
    });
  }
}

function getOwnerDigits(): string {
  return normalizePhoneDigits(getSettings().ownerPersonalWhatsapp || '');
}

/** WhatsApp no notifica mensajes que uno se manda a sí mismo (ni en grupos): mismo número = alerta muda. */
function alertsComeFromOwnNumber(): boolean {
  const ownerDigits = getOwnerDigits();
  return Boolean(connectedPhone) && ownerDigits.length >= 8 && ownerDigits === connectedPhone;
}

export function getAlertChannelsStatus(): AlertChannelsStatus {
  const settings = getSettings();
  const ownerDigits = getOwnerDigits();
  const sameNumber = alertsComeFromOwnNumber();

  let directWhatsapp: AlertChannelState;
  if (!settings.directWhatsappAlertEnabled) {
    directWhatsapp = { active: false, note: 'Apagado.' };
  } else if (ownerDigits.length < 8) {
    directWhatsapp = { active: false, note: 'Falta tu número personal.' };
  } else if (sameNumber) {
    directWhatsapp = {
      active: false,
      note: 'El bot está vinculado a tu mismo número: WhatsApp no avisa los mensajes que uno se manda a sí mismo.',
    };
  } else if (connectionState !== 'connected') {
    directWhatsapp = { active: false, note: 'WhatsApp no está conectado.' };
  } else {
    directWhatsapp = { active: true, note: `Te avisa a +${ownerDigits}.` };
  }

  let whatsappGroup: AlertChannelState;
  if (!settings.whatsappAlertGroupId) {
    whatsappGroup = { active: false, note: 'Sin grupo seleccionado.' };
  } else if (sameNumber) {
    whatsappGroup = {
      active: false,
      note: 'Los mensajes al grupo salen de tu propia cuenta: tu teléfono no los notifica.',
    };
  } else if (connectionState !== 'connected') {
    whatsappGroup = { active: false, note: 'WhatsApp no está conectado.' };
  } else {
    whatsappGroup = { active: true, note: `Grupo: ${settings.whatsappAlertGroupName || 'seleccionado'}.` };
  }

  const ntfy: AlertChannelState =
    settings.ntfyEnabled && settings.ntfyTopic.trim()
      ? { active: true, note: 'Push al celular por ntfy.' }
      : { active: false, note: settings.ntfyEnabled ? 'Falta el canal ntfy.' : 'Apagado.' };

  const anyEffective = directWhatsapp.active || whatsappGroup.active || ntfy.active;
  let warning = '';
  if (!anyEffective) {
    if (sameNumber) {
      warning =
        'Con esta configuración no te llega ninguna alerta que suene: el bot está vinculado a tu mismo número personal.';
    } else if (connectionState !== 'connected') {
      warning = 'Las alertas salen por WhatsApp y ahora no está conectado: no te vas a enterar de los pedidos.';
    } else {
      warning =
        'Ningún canal de alerta está activo: no te vas a enterar de los pedidos. Elegí el grupo de alertas en "WhatsApp y Alertas".';
    }
  }
  const notice =
    directWhatsapp.active && whatsappGroup.active
      ? 'El aviso a tu WhatsApp personal y el del grupo están activos: cada alerta te llega dos veces. Apagá uno de los dos.'
      : '';
  return { directWhatsapp, whatsappGroup, ntfy, anyEffective, warning, notice };
}

async function dispatchOwnerAlerts(params: {
  remoteJid: string;
  lastMsgObj: proto.IWebMessageInfo;
  customerName: string;
  customerPhoneDigits: string;
  reasonLabel: string;
  summary: string;
  lastCustomerMessage: string;
}): Promise<void> {
  const settings = getSettings();
  const alertText = formatWhatsAppGroupAlertText({
    customerName: params.customerName,
    customerPhoneDigits: params.customerPhoneDigits,
    reasonLabel: params.reasonLabel,
    summary: params.summary,
    lastCustomerMessage: params.lastCustomerMessage,
  });
  const channels = getAlertChannelsStatus();

  // 1. Alerta directa al WhatsApp Personal de Daniel (solo si el bot corre en OTRO número)
  if (sock && channels.directWhatsapp.active) {
    try {
      const sentDirect = await sock.sendMessage(`${getOwnerDigits()}@s.whatsapp.net`, { text: alertText });
      rememberBotMessage(sentDirect);
    } catch {
      // ignore direct send error
    }
  }

  // 2. Ficha al Grupo Privado de WhatsApp (si seleccionó uno)
  if (sock && settings.whatsappAlertGroupId) {
    try {
      const sentGrp = await sock.sendMessage(settings.whatsappAlertGroupId, { text: alertText });
      rememberBotMessage(sentGrp);
    } catch {
      // ignore group error
    }
  }

  // 3. Dejar bolita verde de "No leído" en el chat del cliente
  if (sock && settings.markChatUnreadOnHandoff && params.lastMsgObj.key) {
    try {
      await sock.chatModify(
        {
          markRead: false,
          lastMessages: [
            {
              key: params.lastMsgObj.key,
              messageTimestamp: params.lastMsgObj.messageTimestamp,
            },
          ],
        },
        params.remoteJid
      );
    } catch {
      // ignore
    }
  }

  // 4. Push por ntfy (el único canal que suena si el bot usa el mismo número de Daniel)
  if (settings.ntfyEnabled) {
    await sendNtfyPushAlert({
      customerName: params.customerName,
      customerPhoneDigits: params.customerPhoneDigits,
      reasonLabel: params.reasonLabel,
      summary: params.summary,
      lastCustomerMessage: params.lastCustomerMessage,
    });
  }
}

export async function disconnectWhatsApp(): Promise<WhatsAppStatusSnapshot> {
  manualDisconnect = true;
  clearReconnectTimer();
  if (sock) {
    const current = sock;
    sock = null;
    try {
      current.end(undefined);
    } catch {
      // ignore
    }
  }
  connectionState = 'disconnected';
  currentQrDataUrl = null;
  return getWhatsAppStatus();
}

export async function unlinkAndSwitchWhatsAppNumber(): Promise<WhatsAppStatusSnapshot> {
  manualDisconnect = true;
  clearReconnectTimer();
  if (sock) {
    const current = sock;
    sock = null;
    try {
      await current.logout();
    } catch {
      // ignore
    }
    try {
      current.end(undefined);
    } catch {
      // ignore
    }
  }
  try {
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
  } catch {
    // ignore
  }
  connectionState = 'disconnected';
  currentQrDataUrl = null;
  connectedPhone = '';
  connectedName = '';
  lastError = '';
  return getWhatsAppStatus();
}

export async function listMyWhatsAppGroups(): Promise<{ id: string; subject: string; size: number }[]> {
  if (!sock || connectionState !== 'connected') {
    return [];
  }
  try {
    const groups = await sock.groupFetchAllParticipating();
    return Object.values(groups)
      .map((g) => ({
        id: g.id,
        subject: g.subject || 'Grupo sin nombre',
        size: g.participants?.length || 0,
      }))
      .sort((a, b) => a.subject.localeCompare(b.subject));
  } catch {
    return [];
  }
}

export interface TestAlertResult {
  sent: boolean;
  note: string;
}

export async function sendTestWhatsAppGroupAlert(text: string): Promise<TestAlertResult> {
  const settings = getSettings();
  if (!settings.whatsappAlertGroupId) return { sent: false, note: 'Sin grupo seleccionado.' };
  if (!sock || connectionState !== 'connected') return { sent: false, note: 'WhatsApp no está conectado.' };
  try {
    const sent = await sock.sendMessage(settings.whatsappAlertGroupId, { text });
    rememberBotMessage(sent);
    return alertsComeFromOwnNumber()
      ? { sent: true, note: 'Llegó al grupo, pero sale de tu propia cuenta: tu teléfono no va a sonar.' }
      : { sent: true, note: '' };
  } catch {
    return { sent: false, note: 'No se pudo enviar al grupo.' };
  }
}

export async function sendTestDirectOwnerWhatsAppAlert(text: string): Promise<TestAlertResult> {
  // Mismas reglas que una alerta real: si la prueba "funciona" la alerta real también.
  const channel = getAlertChannelsStatus().directWhatsapp;
  if (!channel.active || !sock) return { sent: false, note: channel.note };
  try {
    const sent = await sock.sendMessage(`${getOwnerDigits()}@s.whatsapp.net`, { text });
    rememberBotMessage(sent);
    return { sent: true, note: '' };
  } catch {
    return { sent: false, note: 'No se pudo enviar el WhatsApp de prueba.' };
  }
}
