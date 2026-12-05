import makeWASocket, { DisconnectReason, fetchLatestBaileysVersion, useMultiFileAuthState, } from '@whiskeysockets/baileys';
import fs from 'node:fs';
import path from 'node:path';
import pino from 'pino';
import QRCode from 'qrcode';
import { addActivityLog, addProtectedContact, getChatSession, getSettings, isProtectedPersonalContact, normalizePhoneDigits, upsertChatSession, } from './db.js';
import { evaluateIncomingCustomerMessage } from './gorgiasBrain.js';
import { formatWhatsAppGroupAlertText, sendNtfyPushAlert } from './notifier.js';
const AUTH_DIR = path.resolve(process.cwd(), 'data', 'whatsapp_auth');
const logger = pino({ level: 'silent' });
let sock = null;
let connectionState = 'disconnected';
let currentQrDataUrl = null;
let connectedPhone = '';
let connectedName = '';
let lastError = '';
let manualDisconnect = false;
// Control en memoria para anti-ban, agrupación (debounce) e identificación de mensajes propios del bot
const sentByBotMessageIds = new Set();
const knownSavedContactJids = new Set();
const chatHistoryMap = new Map();
const debounceBuckets = new Map();
function hasSavedAuthFiles() {
    return fs.existsSync(path.join(AUTH_DIR, 'creds.json'));
}
export function getWhatsAppStatus() {
    return {
        state: connectionState,
        qrDataUrl: currentQrDataUrl,
        connectedPhone,
        connectedName,
        hasSavedSession: hasSavedAuthFiles(),
        lastError,
    };
}
function extractMessagePlainText(msg) {
    if (!msg)
        return '';
    if (msg.conversation)
        return msg.conversation;
    if (msg.extendedTextMessage?.text)
        return msg.extendedTextMessage.text;
    if (msg.imageMessage?.caption)
        return `[Imagen adjunta] ${msg.imageMessage.caption}`;
    if (msg.videoMessage?.caption)
        return `[Video adjunto] ${msg.videoMessage.caption}`;
    if (msg.buttonsResponseMessage?.selectedDisplayText)
        return msg.buttonsResponseMessage.selectedDisplayText;
    if (msg.listResponseMessage?.title)
        return msg.listResponseMessage.title;
    if (msg.ephemeralMessage?.message)
        return extractMessagePlainText(msg.ephemeralMessage.message);
    if (msg.viewOnceMessage?.message)
        return extractMessagePlainText(msg.viewOnceMessage.message);
    return '';
}
function jidToPhoneDigits(jid) {
    const left = jid.split('@')[0] || '';
    const base = left.split(':')[0] || '';
    return normalizePhoneDigits(base);
}
export async function connectWhatsApp() {
    if (sock && (connectionState === 'connected' || connectionState === 'connecting' || connectionState === 'qr_ready')) {
        return getWhatsAppStatus();
    }
    manualDisconnect = false;
    lastError = '';
    connectionState = 'connecting';
    if (!fs.existsSync(AUTH_DIR)) {
        fs.mkdirSync(AUTH_DIR, { recursive: true });
    }
    const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);
    let version = [2, 3000, 1019707846];
    try {
        const latest = await fetchLatestBaileysVersion();
        if (latest?.version) {
            version = latest.version;
        }
    }
    catch {
        // Usa versión estable de respaldo si falla la consulta
    }
    const socket = makeWASocket({
        version,
        auth: state,
        logger,
        printQRInTerminal: false,
        browser: ['ShadyFC Panel', 'Desktop', '1.0.0'],
        markOnlineOnConnect: false,
        syncFullHistory: false,
    });
    sock = socket;
    socket.ev.on('creds.update', saveCreds);
    // Registrar contactos agendados y chats previos para el Escudo Personal
    socket.ev.on('contacts.upsert', (contacts) => {
        for (const c of contacts) {
            if (c.id && c.name) {
                knownSavedContactJids.add(c.id);
            }
        }
    });
    socket.ev.on('messaging-history.set', ({ chats, contacts }) => {
        const settings = getSettings();
        for (const c of contacts || []) {
            if (c.id && c.name) {
                knownSavedContactJids.add(c.id);
            }
        }
        if (settings.ignorePreexistingChats) {
            for (const ch of chats || []) {
                if (ch.id && ch.id.endsWith('@s.whatsapp.net') && !getChatSession(ch.id)) {
                    addProtectedContact(ch.id, ch.name || 'Chat previo existente', 'preexisting');
                }
            }
        }
    });
    socket.ev.on('connection.update', async (update) => {
        const { connection, lastDisconnect, qr } = update;
        if (qr) {
            connectionState = 'qr_ready';
            try {
                currentQrDataUrl = await QRCode.toDataURL(qr, {
                    margin: 2,
                    width: 300,
                    color: { dark: '#0B0E14', light: '#FFFFFF' },
                });
            }
            catch {
                currentQrDataUrl = null;
            }
        }
        if (connection === 'open') {
            connectionState = 'connected';
            currentQrDataUrl = null;
            lastError = '';
            const meId = socket.user?.id || '';
            connectedPhone = jidToPhoneDigits(meId);
            connectedName = socket.user?.name || 'WhatsApp Vinculado';
        }
        if (connection === 'close') {
            sock = null;
            currentQrDataUrl = null;
            const statusCode = lastDisconnect?.error?.output
                ?.statusCode;
            if (statusCode === DisconnectReason.loggedOut) {
                connectionState = 'disconnected';
                connectedPhone = '';
                connectedName = '';
                lastError = 'Sesión cerrada desde el teléfono. Podés vincular un nuevo código QR.';
                try {
                    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
                }
                catch {
                    // ignore
                }
            }
            else if (!manualDisconnect) {
                connectionState = 'connecting';
                lastError = 'Reconectando con WhatsApp...';
                setTimeout(() => {
                    if (!manualDisconnect) {
                        void connectWhatsApp();
                    }
                }, 4000);
            }
            else {
                connectionState = 'disconnected';
            }
        }
    });
    socket.ev.on('messages.upsert', async ({ messages, type }) => {
        if (type !== 'notify')
            return;
        const settings = getSettings();
        for (const msg of messages) {
            const remoteJid = msg.key?.remoteJid;
            if (!remoteJid)
                continue;
            // Barrera 1A: Ignorar grupos, canales, estados y difusión al 100%
            if (remoteJid === 'status@broadcast' ||
                remoteJid.endsWith('@g.us') ||
                remoteJid.endsWith('@broadcast') ||
                remoteJid.endsWith('@newsletter')) {
                continue;
            }
            const msgId = msg.key?.id || '';
            // Barrera 1B: Detectar si Daniel escribió manualmente desde su celular o WhatsApp Web
            if (msg.key?.fromMe) {
                if (msgId && sentByBotMessageIds.has(msgId)) {
                    continue; // Fue enviado por nuestro propio bot
                }
                // Intervención manual real de Daniel -> Silencio inmediato en este chat
                const existing = getChatSession(remoteJid);
                if (!existing) {
                    // Daniel inició conversación con alguien -> proteger como personal / manual
                    addProtectedContact(remoteJid, msg.pushName || 'Iniciado por Daniel', 'owner_initiated');
                }
                upsertChatSession({
                    chatId: remoteJid,
                    status: 'owner_takeover',
                });
                const pending = debounceBuckets.get(remoteJid);
                if (pending) {
                    clearTimeout(pending.timer);
                    debounceBuckets.delete(remoteJid);
                }
                continue;
            }
            if (!settings.botEnabled)
                continue;
            const text = extractMessagePlainText(msg.message).trim();
            if (!text)
                continue;
            const phoneDigits = jidToPhoneDigits(remoteJid);
            const customerLabel = msg.pushName || (phoneDigits ? `+${phoneDigits}` : remoteJid);
            // Barrera 1C: Lista de Contactos Personales Protegidos o Contactos Guardados
            if (isProtectedPersonalContact(remoteJid, phoneDigits)) {
                continue;
            }
            if (settings.lineSharingMode === 'shared_personal' &&
                settings.ignoreSavedContacts &&
                knownSavedContactJids.has(remoteJid)) {
                continue;
            }
            const session = getChatSession(remoteJid);
            if (session &&
                (session.status === 'owner_takeover' ||
                    session.status === 'handoff_pending' ||
                    session.status === 'ignored')) {
                continue;
            }
            // Agrupador de mensajes cortados (Debounce de X segundos)
            const waitMs = Math.max(2, Math.min(20, settings.debounceSeconds || 6)) * 1000;
            const existingBucket = debounceBuckets.get(remoteJid);
            if (existingBucket) {
                clearTimeout(existingBucket.timer);
                existingBucket.texts.push(text);
                existingBucket.lastMsgObj = msg;
                if (msg.pushName)
                    existingBucket.pushName = msg.pushName;
                existingBucket.timer = setTimeout(() => {
                    void processBufferedConversation(remoteJid);
                }, waitMs);
            }
            else {
                const timer = setTimeout(() => {
                    void processBufferedConversation(remoteJid);
                }, waitMs);
                debounceBuckets.set(remoteJid, {
                    timer,
                    texts: [text],
                    pushName: customerLabel,
                    lastMsgObj: msg,
                });
            }
        }
    });
    return getWhatsAppStatus();
}
async function processBufferedConversation(remoteJid) {
    const bucket = debounceBuckets.get(remoteJid);
    debounceBuckets.delete(remoteJid);
    if (!bucket || !sock)
        return;
    const settings = getSettings();
    if (!settings.botEnabled)
        return;
    const combinedText = bucket.texts.join('\n').trim();
    const phoneDigits = jidToPhoneDigits(remoteJid);
    const customerName = bucket.pushName || '';
    const session = getChatSession(remoteJid);
    // Límite sano de turnos automáticos por chat antes de pasar a Daniel
    if (session && session.autoRepliesCount >= settings.maxAutoRepliesPerChat) {
        upsertChatSession({
            chatId: remoteJid,
            customerName,
            customerPhone: phoneDigits,
            status: 'handoff_pending',
            lastSummary: `Alcanzó límite de ${settings.maxAutoRepliesPerChat} respuestas automáticas.`,
        });
        await dispatchOwnerAlerts({
            remoteJid,
            lastMsgObj: bucket.lastMsgObj,
            customerName,
            customerPhoneDigits: phoneDigits,
            reasonLabel: 'Conversación extendida',
            summary: `El cliente lleva varias consultas seguidas y requiere tu atención directa.`,
            lastCustomerMessage: combinedText,
        });
        return;
    }
    const history = chatHistoryMap.get(remoteJid) || [];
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
                    chatId: remoteJid,
                    customerName,
                    customerPhone: phoneDigits,
                    classification: 'personal_ignored',
                    status: 'ignored',
                });
            }
            addActivityLog({
                chatId: remoteJid,
                customerLabel: customerName || `+${phoneDigits}`,
                incomingText: combinedText,
                decision: evalResult.decision,
                matchedGuides: [],
                outgoingText: '',
                engineUsed: evalResult.engineUsed,
                reasonNote: evalResult.reasonNote,
            });
            return;
        }
        // Enviar respuesta o mensaje puente con simulación humana ("Escribiendo...")
        if (evalResult.replyText && sock) {
            try {
                await sock.sendPresenceUpdate('composing', remoteJid);
            }
            catch {
                // ignore
            }
            const typingMs = Math.min(6500, Math.max(2400, evalResult.replyText.length * 22));
            await new Promise((r) => setTimeout(r, typingMs));
            const sent = await sock.sendMessage(remoteJid, { text: evalResult.replyText });
            if (sent?.key?.id) {
                sentByBotMessageIds.add(sent.key.id);
                if (sentByBotMessageIds.size > 500) {
                    const first = sentByBotMessageIds.values().next().value;
                    if (first)
                        sentByBotMessageIds.delete(first);
                }
            }
            try {
                await sock.sendPresenceUpdate('paused', remoteJid);
            }
            catch {
                // ignore
            }
            history.push({ role: 'user', content: combinedText });
            history.push({ role: 'assistant', content: evalResult.replyText });
            chatHistoryMap.set(remoteJid, history.slice(-10));
        }
        const isHandoff = evalResult.decision === 'handoff_order' || evalResult.decision === 'handoff_unknown';
        upsertChatSession({
            chatId: remoteJid,
            customerName,
            customerPhone: phoneDigits,
            classification: 'store_customer',
            status: isHandoff ? 'handoff_pending' : 'bot_active',
            autoRepliesCount: (session?.autoRepliesCount || 0) + (evalResult.replyText ? 1 : 0),
            hasSentIntro: true,
            lastSummary: evalResult.orderSummary || session?.lastSummary || '',
        });
        addActivityLog({
            chatId: remoteJid,
            customerLabel: customerName || `+${phoneDigits}`,
            incomingText: combinedText,
            decision: evalResult.decision,
            matchedGuides: evalResult.matchedGuideTitles,
            outgoingText: evalResult.replyText,
            engineUsed: evalResult.engineUsed,
            reasonNote: evalResult.reasonNote,
        });
        if (isHandoff) {
            await dispatchOwnerAlerts({
                remoteJid,
                lastMsgObj: bucket.lastMsgObj,
                customerName,
                customerPhoneDigits: phoneDigits,
                reasonLabel: evalResult.decision === 'handoff_order'
                    ? 'Intención de Orden'
                    : 'Consulta Específica',
                summary: evalResult.orderSummary,
                lastCustomerMessage: combinedText,
            });
        }
    }
    catch (err) {
        lastError = err instanceof Error ? err.message : 'Error procesando mensaje.';
    }
}
async function dispatchOwnerAlerts(params) {
    const settings = getSettings();
    const alertText = formatWhatsAppGroupAlertText({
        customerName: params.customerName,
        customerPhoneDigits: params.customerPhoneDigits,
        reasonLabel: params.reasonLabel,
        summary: params.summary,
        lastCustomerMessage: params.lastCustomerMessage,
    });
    // 1. Mandar alerta directa del WhatsApp Business al WhatsApp Personal de Daniel (suena y vibra nativo!)
    const ownerDigits = normalizePhoneDigits(settings.ownerPersonalWhatsapp || '');
    if (sock &&
        settings.directWhatsappAlertEnabled &&
        ownerDigits.length >= 8 &&
        ownerDigits !== connectedPhone) {
        try {
            const ownerJid = `${ownerDigits}@s.whatsapp.net`;
            const sentDirect = await sock.sendMessage(ownerJid, { text: alertText });
            if (sentDirect?.key?.id) {
                sentByBotMessageIds.add(sentDirect.key.id);
            }
        }
        catch {
            // ignore direct send error
        }
    }
    // 2. Mandar ficha al Grupo Privado de WhatsApp (si selecciono uno)
    if (sock && settings.whatsappAlertGroupId) {
        try {
            const sentGrp = await sock.sendMessage(settings.whatsappAlertGroupId, { text: alertText });
            if (sentGrp?.key?.id) {
                sentByBotMessageIds.add(sentGrp.key.id);
            }
        }
        catch {
            // ignore group error
        }
    }
    // 3. Dejar bolita verde de "No leido" en el chat del cliente en WhatsApp Business
    if (sock && settings.markChatUnreadOnHandoff) {
        try {
            await sock.chatModify({
                markRead: false,
                lastMessages: [
                    {
                        key: params.lastMsgObj.key,
                        messageTimestamp: params.lastMsgObj.messageTimestamp,
                    },
                ],
            }, params.remoteJid);
        }
        catch {
            // ignore
        }
    }
    // 4. Opcional: Disparar notificacion via ntfy si esta activado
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
export async function disconnectWhatsApp() {
    manualDisconnect = true;
    if (sock) {
        try {
            sock.end(undefined);
        }
        catch {
            // ignore
        }
        sock = null;
    }
    connectionState = 'disconnected';
    currentQrDataUrl = null;
    return getWhatsAppStatus();
}
export async function unlinkAndSwitchWhatsAppNumber() {
    manualDisconnect = true;
    if (sock) {
        try {
            await sock.logout();
        }
        catch {
            // ignore
        }
        try {
            sock.end(undefined);
        }
        catch {
            // ignore
        }
        sock = null;
    }
    try {
        fs.rmSync(AUTH_DIR, { recursive: true, force: true });
    }
    catch {
        // ignore
    }
    connectionState = 'disconnected';
    currentQrDataUrl = null;
    connectedPhone = '';
    connectedName = '';
    lastError = '';
    return getWhatsAppStatus();
}
export async function listMyWhatsAppGroups() {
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
    }
    catch {
        return [];
    }
}
export async function sendTestWhatsAppGroupAlert(text) {
    const settings = getSettings();
    if (!sock || connectionState !== 'connected' || !settings.whatsappAlertGroupId) {
        return false;
    }
    try {
        const sent = await sock.sendMessage(settings.whatsappAlertGroupId, { text });
        if (sent?.key?.id)
            sentByBotMessageIds.add(sent.key.id);
        return true;
    }
    catch {
        return false;
    }
}
export async function sendTestDirectOwnerWhatsAppAlert(text) {
    const settings = getSettings();
    const ownerDigits = normalizePhoneDigits(settings.ownerPersonalWhatsapp || '');
    if (!sock ||
        connectionState !== 'connected' ||
        !settings.directWhatsappAlertEnabled ||
        ownerDigits.length < 8) {
        return false;
    }
    try {
        const sent = await sock.sendMessage(`${ownerDigits}@s.whatsapp.net`, { text });
        if (sent?.key?.id)
            sentByBotMessageIds.add(sent.key.id);
        return true;
    }
    catch {
        return false;
    }
}
