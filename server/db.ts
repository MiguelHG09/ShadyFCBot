import { DatabaseSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type {
  ActivityLogItem,
  AppSettings,
  GuideCard,
  GuideConflict,
  ProtectedContact,
} from './types.js';

export const MAX_ACTIVE_GUIDES = 20;

const DATA_DIR = path.resolve(process.cwd(), 'data');
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}

const DB_PATH = path.join(DATA_DIR, 'shadyfc.sqlite');
export const db = new DatabaseSync(DB_PATH);

db.exec(`
  PRAGMA journal_mode = WAL;

  CREATE TABLE IF NOT EXISTS settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS guides (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    category TEXT NOT NULL DEFAULT 'productos',
    when_customer_asks TEXT NOT NULL,
    reply_knowledge TEXT NOT NULL,
    is_seasonal_promo INTEGER NOT NULL DEFAULT 0,
    schedule_start TEXT NOT NULL DEFAULT '',
    schedule_end TEXT NOT NULL DEFAULT '',
    enabled INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS guide_conflicts (
    id TEXT PRIMARY KEY,
    guide_a_id TEXT NOT NULL,
    guide_a_title TEXT NOT NULL,
    guide_b_id TEXT NOT NULL,
    guide_b_title TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'media',
    description TEXT NOT NULL,
    suggestion TEXT NOT NULL,
    dismissed INTEGER NOT NULL DEFAULT 0,
    detected_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS protected_contacts (
    jid_or_phone TEXT PRIMARY KEY,
    label TEXT NOT NULL,
    reason TEXT NOT NULL DEFAULT 'manual',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS chat_sessions (
    chat_id TEXT PRIMARY KEY,
    customer_name TEXT NOT NULL DEFAULT '',
    customer_phone TEXT NOT NULL DEFAULT '',
    classification TEXT NOT NULL DEFAULT 'unknown',
    status TEXT NOT NULL DEFAULT 'bot_active',
    auto_replies_count INTEGER NOT NULL DEFAULT 0,
    has_sent_intro INTEGER NOT NULL DEFAULT 0,
    last_summary TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS activity_logs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    timestamp TEXT NOT NULL,
    chat_id TEXT NOT NULL,
    customer_label TEXT NOT NULL,
    incoming_text TEXT NOT NULL,
    decision TEXT NOT NULL,
    matched_guides TEXT NOT NULL DEFAULT '[]',
    outgoing_text TEXT NOT NULL DEFAULT '',
    engine_used TEXT NOT NULL DEFAULT 'local',
    reason_note TEXT NOT NULL DEFAULT ''
  );
`);

export const DEFAULT_SETTINGS: AppSettings = {
  botEnabled: true,
  agentRoleMode: 'front_desk',

  aiMode: 'local',
  localModelFile: '',
  localServerPort: 8091,
  cloudProvider: 'anthropic',
  anthropicApiKey: '',
  anthropicModel: 'claude-3-5-haiku-latest',
  geminiApiKey: '',
  geminiModel: 'gemini-2.5-flash',
  openaiApiKey: '',
  openaiModel: 'gpt-4o-mini',

  preventSleepEnabled: true,
  gameDetectorEnabled: true,
  gameDetectorAction: 'pause_bot',
  customGameExecutables: [],

  lineSharingMode: 'shared_personal',
  ownerName: 'Daniel Amador',
  storeName: 'ShadyFC',
  storePhone: '50499051844',
  waMePrefillText: 'Hola ShadyFC! Vi su pagina en Instagram y quiero consultar por una camisa',
  ignoreSavedContacts: true,
  ignorePreexistingChats: true,
  silenceOnBareGreeting: true,
  debounceSeconds: 6,
  maxAutoRepliesPerChat: 4,

  transparencyMode: 'team_member',
  teamModePrompt:
    'Atende como miembro real del equipo de ShadyFC. Saluda relajado ("Que tal amigo", "Buenas bro"), ve directo a resolver su duda sin rodeos corporativos y nunca digas que sos un asistente automatizado.',
  aiIntroTemplate:
    'Que tal! Soy el asistente rapido de ShadyFC. Te ayudo al instante con precios, tipos de camisa y envios, y en cuanto elijas tu pedido te paso directo con Daniel.',
  toneGuidance:
    'Habla natural, amigable y relajado, como joven hondureno atendiendo su tienda de futbol (ShadyFC). Podes usar "amigo" o "que tal", y si el cliente habla relajado podes decir "bro" sin exagerar. Evita sonar como IA corporativa: nunca uses "Estimado cliente" ni listas llenas de emojis roboticos. Mensajes cortos de 1 o 2 parrafos y precios siempre en Lempiras (L).',
  signaturePhrases: [
    'Te comento que...',
    'Cualquier consulta estamos a la orden',
    'Quedamos pendientes amigo',
    'Con gusto te ayudo',
  ],
  handoffSendBridgeMessage: true,
  handoffGuidance:
    'Cuando el cliente ya quiera hacer pedido, apartar, pagar o confirmar si hay una talla/camisa especifica en stock, responde breve adaptandote al producto que menciono y decile con naturalidad que ya entra Daniel al chat para confirmarle disponibilidad y pasarle los datos de pago.',
  uiTheme: 'dark',

  ownerPersonalWhatsapp: '50499051844',
  directWhatsappAlertEnabled: true,
  whatsappAlertGroupId: '',
  whatsappAlertGroupName: '',
  markChatUnreadOnHandoff: true,
  ntfyEnabled: false,
  ntfyServerUrl: 'https://ntfy.sh',
  ntfyTopic: 'shadyfc-hn-9905-alertas',
  updateRepoUrl: 'MiguelHG09/ShadyFCBot',
};

function ensureSchemaMigrations() {
  const cols = db.prepare('PRAGMA table_info(guides)').all() as { name: string }[];
  const names = new Set(cols.map((c) => c.name));
  if (!names.has('schedule_start')) {
    db.exec("ALTER TABLE guides ADD COLUMN schedule_start TEXT NOT NULL DEFAULT ''");
  }
  if (!names.has('schedule_end')) {
    db.exec("ALTER TABLE guides ADD COLUMN schedule_end TEXT NOT NULL DEFAULT ''");
  }
}

ensureSchemaMigrations();

function seedDatabaseIfNeeded() {
  const existingSettings = db.prepare('SELECT COUNT(*) as c FROM settings').get() as { c: number };
  if (existingSettings.c === 0) {
    const insertSetting = db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)');
    for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
      insertSetting.run(k, JSON.stringify(v));
    }
  }

  const existingGuides = db.prepare('SELECT COUNT(*) as c FROM guides').get() as { c: number };
  if (existingGuides.c === 0) {
    const now = new Date().toISOString();
    const seedGuides: Omit<GuideCard, 'id' | 'createdAt' | 'updatedAt'>[] = [
      {
        title: 'Diferencias entre Version Fan y Version Jugador (Player)',
        category: 'productos',
        whenCustomerAsks:
          'tipos de camisas que vendemos, diferencia entre version fan y version jugador, deportiva o player, calidad de tela o como viene el corte/talla',
        replyKnowledge:
          'Manejamos dos versiones principales: 1) Version Fan: corte normal/comodo ideal para uso diario, con escudos y logos bordados; podes pedir tu talla habitual. 2) Version Jugador (Player / Deportiva): tela ultra ligera y transpirable con microperforaciones, escudos termosellados y corte pegado al cuerpo (slim fit), recomendamos pedir una talla mas de la habitual.',
        isSeasonalPromo: false,
        scheduleStart: '',
        scheduleEnd: '',
        enabled: true,
        sortOrder: 1,
      },
      {
        title: 'Precios Generales de Camisas y Productos',
        category: 'precios',
        whenCustomerAsks:
          'precio de las camisas, cuanto valen, cuanto cuestan los jerseys, kits, retro, balones o calcetas',
        replyKnowledge:
          'La camisa Version Fan cuesta L 900 y la Version Jugador (Player) L 1,050. Tambien manejamos camisas Retro, Kits de nino, balones y calcetas deportivas, ademas de personalizacion con nombre/numero y parches.',
        isSeasonalPromo: false,
        scheduleStart: '',
        scheduleEnd: '',
        enabled: true,
        sortOrder: 2,
      },
      {
        title: 'Envios a toda Honduras y Entregas Locales',
        category: 'envios',
        whenCustomerAsks:
          'si hacen envios, entregas a domicilio, costo de envio, si mandan a San Pedro Sula, Tegucigalpa, Ceiba u otros departamentos de Honduras, cuanto tarda',
        replyKnowledge:
          'Hacemos envios a toda Honduras. Las entregas locales tienen costo segun zona y para el resto del pais enviamos por encomienda segura (Cargo Expreso / C807) entre L 90 y L 120 segun departamento, llegando en 24 a 48 horas habiles.',
        isSeasonalPromo: false,
        scheduleStart: '',
        scheduleEnd: '',
        enabled: true,
        sortOrder: 3,
      },
      {
        title: 'Metodos de Pago y Apartados por Encargo (L 250)',
        category: 'pagos',
        whenCustomerAsks:
          'metodos de pago, que bancos aceptan, transferencia, efectivo o como encargar/apartar una camisa',
        replyKnowledge:
          'Aceptamos transferencia bancaria (BAC, Atlantida, Ficohsa) y efectivo en entregas locales seleccionadas. Para encargos personalizados podes apartar la tuya con L 250 y cancelar el resto cuando este lista para entrega.',
        isSeasonalPromo: false,
        scheduleStart: '',
        scheduleEnd: '',
        enabled: true,
        sortOrder: 4,
      },
      {
        title: 'Promo Dupla: 2 Camisas por L 1,700',
        category: 'promos',
        whenCustomerAsks:
          'promociones actuales, descuento si compra dos camisas, armar dupla con un amigo o combos',
        replyKnowledge:
          'Tenemos activa la promo Arma tu Dupla: llevate 2 camisas por L 1,700 en modelos seleccionados.',
        isSeasonalPromo: true,
        scheduleStart: '',
        scheduleEnd: '',
        enabled: true,
        sortOrder: 5,
      },
      {
        title: 'Paquete Regalo Futbolero (L 1,750)',
        category: 'promos',
        whenCustomerAsks:
          'regalos para cumpleanos, amigo secreto, navidad, cajas de regalo o paquetes con balon y calcetas',
        replyKnowledge:
          'Contamos con el Paquete Futbolero de regalo por L 1,750 que incluye camisa + calcetas antideslizantes + balon en caja lista para regalar.',
        isSeasonalPromo: true,
        scheduleStart: '',
        scheduleEnd: '',
        enabled: false,
        sortOrder: 6,
      },
    ];

    const insertGuide = db.prepare(`
      INSERT INTO guides (
        id, title, category, when_customer_asks, reply_knowledge,
        is_seasonal_promo, schedule_start, schedule_end, enabled, sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    for (const g of seedGuides) {
      insertGuide.run(
        crypto.randomUUID(),
        g.title,
        g.category,
        g.whenCustomerAsks,
        g.replyKnowledge,
        g.isSeasonalPromo ? 1 : 0,
        g.scheduleStart,
        g.scheduleEnd,
        g.enabled ? 1 : 0,
        g.sortOrder,
        now,
        now
      );
    }
  }
}

seedDatabaseIfNeeded();

export function getSettings(): AppSettings {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const merged: Record<string, unknown> = { ...DEFAULT_SETTINGS };
  for (const row of rows) {
    try {
      merged[row.key] = JSON.parse(row.value);
    } catch {
      merged[row.key] = row.value;
    }
  }
  return merged as unknown as AppSettings;
}

export function updateSettings(partial: Partial<AppSettings>): AppSettings {
  const upsert = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  for (const [k, v] of Object.entries(partial)) {
    if (v !== undefined) {
      upsert.run(k, JSON.stringify(v));
    }
  }
  return getSettings();
}

function mapGuideRow(r: Record<string, unknown>): GuideCard {
  return {
    id: String(r.id),
    title: String(r.title),
    category: r.category as GuideCard['category'],
    whenCustomerAsks: String(r.when_customer_asks),
    replyKnowledge: String(r.reply_knowledge),
    isSeasonalPromo: Boolean(r.is_seasonal_promo),
    scheduleStart: String(r.schedule_start || ''),
    scheduleEnd: String(r.schedule_end || ''),
    enabled: Boolean(r.enabled),
    sortOrder: Number(r.sort_order),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
  };
}

export function getTodayLocalISO(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getGuideScheduleState(
  guide: GuideCard,
  today = getTodayLocalISO()
): 'active' | 'paused' | 'scheduled' | 'expired' {
  if (!guide.enabled) return 'paused';
  if (guide.scheduleStart && today < guide.scheduleStart) return 'scheduled';
  if (guide.scheduleEnd && today > guide.scheduleEnd) return 'expired';
  return 'active';
}

export function isGuideEffectiveNow(guide: GuideCard, today = getTodayLocalISO()): boolean {
  return getGuideScheduleState(guide, today) === 'active';
}

export function getAllGuides(): GuideCard[] {
  const rows = db
    .prepare('SELECT * FROM guides ORDER BY enabled DESC, sort_order ASC, created_at DESC')
    .all() as Record<string, unknown>[];
  return rows.map(mapGuideRow);
}

export function getActiveGuidesCount(excludeId?: string): number {
  const today = getTodayLocalISO();
  return getAllGuides().filter(
    (g) => g.id !== excludeId && isGuideEffectiveNow(g, today)
  ).length;
}

export function createGuide(input: {
  title: string;
  category: GuideCard['category'];
  whenCustomerAsks: string;
  replyKnowledge: string;
  isSeasonalPromo?: boolean;
  scheduleStart?: string;
  scheduleEnd?: string;
  enabled?: boolean;
}): GuideCard {
  const wantEnabled = input.enabled ?? true;
  const start = (input.scheduleStart || '').trim();
  const end = (input.scheduleEnd || '').trim();
  if (start && end && start > end) {
    throw new Error('La fecha de inicio no puede ser posterior a la fecha final.');
  }
  const candidateEffective =
    wantEnabled &&
    (!start || getTodayLocalISO() >= start) &&
    (!end || getTodayLocalISO() <= end);

  if (candidateEffective && getActiveGuidesCount() >= MAX_ACTIVE_GUIDES) {
    throw new Error(
      `Limite alcanzado (${MAX_ACTIVE_GUIDES}/${MAX_ACTIVE_GUIDES} guias activas hoy). Guardala en pausa o programa otra fecha.`
    );
  }
  const id = crypto.randomUUID();
  const now = new Date().toISOString();
  const maxOrderRow = db.prepare('SELECT COALESCE(MAX(sort_order), 0) as m FROM guides').get() as {
    m: number;
  };
  db.prepare(
    `INSERT INTO guides (
      id, title, category, when_customer_asks, reply_knowledge,
      is_seasonal_promo, schedule_start, schedule_end, enabled, sort_order, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    input.title.trim(),
    input.category || 'productos',
    input.whenCustomerAsks.trim(),
    input.replyKnowledge.trim(),
    input.isSeasonalPromo ? 1 : 0,
    start,
    end,
    wantEnabled ? 1 : 0,
    maxOrderRow.m + 1,
    now,
    now
  );

  const row = db.prepare('SELECT * FROM guides WHERE id = ?').get(id) as Record<string, unknown>;
  return mapGuideRow(row);
}

export function updateGuide(
  id: string,
  input: Partial<Omit<GuideCard, 'id' | 'createdAt' | 'updatedAt'>>
): GuideCard {
  const existingRow = db.prepare('SELECT * FROM guides WHERE id = ?').get(id) as
    | Record<string, unknown>
    | undefined;
  if (!existingRow) {
    throw new Error('La guia solicitada no existe.');
  }
  const current = mapGuideRow(existingRow);
  const nextEnabled = input.enabled !== undefined ? input.enabled : current.enabled;
  const nextStart =
    input.scheduleStart !== undefined ? input.scheduleStart.trim() : current.scheduleStart;
  const nextEnd = input.scheduleEnd !== undefined ? input.scheduleEnd.trim() : current.scheduleEnd;

  if (nextStart && nextEnd && nextStart > nextEnd) {
    throw new Error('La fecha de inicio no puede ser posterior a la fecha final.');
  }

  const today = getTodayLocalISO();
  const willBeEffective =
    nextEnabled && (!nextStart || today >= nextStart) && (!nextEnd || today <= nextEnd);

  if (willBeEffective && getActiveGuidesCount(id) >= MAX_ACTIVE_GUIDES) {
    throw new Error(
      `Limite alcanzado (${MAX_ACTIVE_GUIDES}/${MAX_ACTIVE_GUIDES} guias activas). Apaga otra guia antes de activar esta.`
    );
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE guides SET
      title = ?,
      category = ?,
      when_customer_asks = ?,
      reply_knowledge = ?,
      is_seasonal_promo = ?,
      schedule_start = ?,
      schedule_end = ?,
      enabled = ?,
      sort_order = ?,
      updated_at = ?
     WHERE id = ?`
  ).run(
    (input.title ?? current.title).trim(),
    input.category ?? current.category,
    (input.whenCustomerAsks ?? current.whenCustomerAsks).trim(),
    (input.replyKnowledge ?? current.replyKnowledge).trim(),
    (input.isSeasonalPromo ?? current.isSeasonalPromo) ? 1 : 0,
    nextStart,
    nextEnd,
    nextEnabled ? 1 : 0,
    input.sortOrder ?? current.sortOrder,
    now,
    id
  );

  const updated = db.prepare('SELECT * FROM guides WHERE id = ?').get(id) as Record<string, unknown>;
  return mapGuideRow(updated);
}

export function deleteGuide(id: string): void {
  db.prepare('DELETE FROM guides WHERE id = ?').run(id);
  db.prepare('DELETE FROM guide_conflicts WHERE guide_a_id = ? OR guide_b_id = ?').run(id, id);
}

export function replaceConflictsForGuide(guideId: string, conflicts: Omit<GuideConflict, 'id' | 'detectedAt' | 'dismissed'>[]): GuideConflict[] {
  db.prepare('DELETE FROM guide_conflicts WHERE guide_a_id = ? OR guide_b_id = ?').run(guideId, guideId);
  const now = new Date().toISOString();
  const ins = db.prepare(`
    INSERT INTO guide_conflicts (
      id, guide_a_id, guide_a_title, guide_b_id, guide_b_title,
      severity, description, suggestion, dismissed, detected_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?)
  `);
  for (const c of conflicts) {
    ins.run(
      crypto.randomUUID(),
      c.guideAId,
      c.guideATitle,
      c.guideBId,
      c.guideBTitle,
      c.severity,
      c.description,
      c.suggestion,
      now
    );
  }
  return getActiveConflicts();
}

export function getActiveConflicts(): GuideConflict[] {
  const rows = db
    .prepare('SELECT * FROM guide_conflicts WHERE dismissed = 0 ORDER BY detected_at DESC')
    .all() as Record<string, unknown>[];
  return rows.map((r) => ({
    id: String(r.id),
    guideAId: String(r.guide_a_id),
    guideATitle: String(r.guide_a_title),
    guideBId: String(r.guide_b_id),
    guideBTitle: String(r.guide_b_title),
    severity: (r.severity as 'alta' | 'media') || 'media',
    description: String(r.description),
    suggestion: String(r.suggestion),
    dismissed: Boolean(r.dismissed),
    detectedAt: String(r.detected_at),
  }));
}

export function dismissConflict(id: string): void {
  db.prepare('UPDATE guide_conflicts SET dismissed = 1 WHERE id = ?').run(id);
}

export function clearAllConflicts(): void {
  db.prepare('DELETE FROM guide_conflicts').run();
}

// Contactos Personales Protegidos
export function getProtectedContacts(): ProtectedContact[] {
  const rows = db
    .prepare('SELECT * FROM protected_contacts ORDER BY created_at DESC')
    .all() as Record<string, unknown>[];
  return rows.map((r) => ({
    jidOrPhone: String(r.jid_or_phone),
    label: String(r.label),
    reason: r.reason as ProtectedContact['reason'],
    createdAt: String(r.created_at),
  }));
}

export function normalizePhoneDigits(raw: string): string {
  return raw.replace(/[^\d]/g, '');
}

export function addProtectedContact(
  jidOrPhone: string,
  label: string,
  reason: ProtectedContact['reason'] = 'manual'
): void {
  const clean = jidOrPhone.includes('@') ? jidOrPhone.trim() : normalizePhoneDigits(jidOrPhone);
  if (!clean) return;
  db.prepare(
    `INSERT INTO protected_contacts (jid_or_phone, label, reason, created_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(jid_or_phone) DO UPDATE SET label = excluded.label`
  ).run(clean, label.trim() || 'Contacto Personal', reason, new Date().toISOString());
}

export function removeProtectedContact(jidOrPhone: string): void {
  db.prepare('DELETE FROM protected_contacts WHERE jid_or_phone = ?').run(jidOrPhone);
}

export function isProtectedPersonalContact(chatId: string, phoneDigits: string): boolean {
  const exact = db
    .prepare('SELECT 1 FROM protected_contacts WHERE jid_or_phone = ? OR jid_or_phone = ?')
    .get(chatId, phoneDigits);
  if (exact) return true;
  if (phoneDigits.length >= 8) {
    const last8 = phoneDigits.slice(-8);
    const all = getProtectedContacts();
    return all.some((c) => {
      const digits = normalizePhoneDigits(c.jidOrPhone);
      return digits.length >= 8 && digits.slice(-8) === last8;
    });
  }
  return false;
}

// Sesiones de conversación
export interface ChatSessionRecord {
  chatId: string;
  customerName: string;
  customerPhone: string;
  classification: 'unknown' | 'store_customer' | 'personal_ignored';
  status: 'bot_active' | 'handoff_pending' | 'owner_takeover' | 'ignored';
  autoRepliesCount: number;
  hasSentIntro: boolean;
  lastSummary: string;
  updatedAt: string;
}

export function getChatSession(chatId: string): ChatSessionRecord | null {
  const r = db.prepare('SELECT * FROM chat_sessions WHERE chat_id = ?').get(chatId) as
    | Record<string, unknown>
    | undefined;
  if (!r) return null;
  return {
    chatId: String(r.chat_id),
    customerName: String(r.customer_name),
    customerPhone: String(r.customer_phone),
    classification: r.classification as ChatSessionRecord['classification'],
    status: r.status as ChatSessionRecord['status'],
    autoRepliesCount: Number(r.auto_replies_count),
    hasSentIntro: Boolean(r.has_sent_intro),
    lastSummary: String(r.last_summary),
    updatedAt: String(r.updated_at),
  };
}

export function upsertChatSession(session: Partial<ChatSessionRecord> & { chatId: string }): ChatSessionRecord {
  const existing = getChatSession(session.chatId);
  const next: ChatSessionRecord = {
    chatId: session.chatId,
    customerName: session.customerName ?? existing?.customerName ?? '',
    customerPhone: session.customerPhone ?? existing?.customerPhone ?? '',
    classification: session.classification ?? existing?.classification ?? 'unknown',
    status: session.status ?? existing?.status ?? 'bot_active',
    autoRepliesCount: session.autoRepliesCount ?? existing?.autoRepliesCount ?? 0,
    hasSentIntro: session.hasSentIntro ?? existing?.hasSentIntro ?? false,
    lastSummary: session.lastSummary ?? existing?.lastSummary ?? '',
    updatedAt: new Date().toISOString(),
  };

  db.prepare(
    `INSERT INTO chat_sessions (
      chat_id, customer_name, customer_phone, classification, status,
      auto_replies_count, has_sent_intro, last_summary, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(chat_id) DO UPDATE SET
      customer_name = excluded.customer_name,
      customer_phone = excluded.customer_phone,
      classification = excluded.classification,
      status = excluded.status,
      auto_replies_count = excluded.auto_replies_count,
      has_sent_intro = excluded.has_sent_intro,
      last_summary = excluded.last_summary,
      updated_at = excluded.updated_at`
  ).run(
    next.chatId,
    next.customerName,
    next.customerPhone,
    next.classification,
    next.status,
    next.autoRepliesCount,
    next.hasSentIntro ? 1 : 0,
    next.lastSummary,
    next.updatedAt
  );
  return next;
}

export function resetChatSession(chatId: string): void {
  db.prepare('DELETE FROM chat_sessions WHERE chat_id = ?').run(chatId);
}

export function getRecentSessions(limit = 30): ChatSessionRecord[] {
  const rows = db
    .prepare('SELECT * FROM chat_sessions ORDER BY updated_at DESC LIMIT ?')
    .all(limit) as Record<string, unknown>[];
  return rows.map((r) => ({
    chatId: String(r.chat_id),
    customerName: String(r.customer_name),
    customerPhone: String(r.customer_phone),
    classification: r.classification as ChatSessionRecord['classification'],
    status: r.status as ChatSessionRecord['status'],
    autoRepliesCount: Number(r.auto_replies_count),
    hasSentIntro: Boolean(r.has_sent_intro),
    lastSummary: String(r.last_summary),
    updatedAt: String(r.updated_at),
  }));
}

// Logs de Actividad
export function addActivityLog(entry: Omit<ActivityLogItem, 'id' | 'timestamp'>): void {
  db.prepare(
    `INSERT INTO activity_logs (
      timestamp, chat_id, customer_label, incoming_text,
      decision, matched_guides, outgoing_text, engine_used, reason_note
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    new Date().toISOString(),
    entry.chatId,
    entry.customerLabel,
    entry.incomingText,
    entry.decision,
    JSON.stringify(entry.matchedGuides || []),
    entry.outgoingText || '',
    entry.engineUsed || 'local',
    entry.reasonNote || ''
  );
}

export function getRecentActivityLogs(limit = 50): ActivityLogItem[] {
  const rows = db
    .prepare('SELECT * FROM activity_logs ORDER BY id DESC LIMIT ?')
    .all(limit) as Record<string, unknown>[];
  return rows.map((r) => {
    let parsedGuides: string[] = [];
    try {
      parsedGuides = JSON.parse(String(r.matched_guides || '[]'));
    } catch {
      parsedGuides = [];
    }
    return {
      id: Number(r.id),
      timestamp: String(r.timestamp),
      chatId: String(r.chat_id),
      customerLabel: String(r.customer_label),
      incomingText: String(r.incoming_text),
      decision: r.decision as ActivityLogItem['decision'],
      matchedGuides: parsedGuides,
      outgoingText: String(r.outgoing_text || ''),
      engineUsed: String(r.engine_used || 'local'),
      reasonNote: String(r.reason_note || ''),
    };
  });
}

// Respaldo Automatico y Exportacion/Importacion de Personalizaciones de Daniel
export function createAutomaticSqliteBackup(): string {
  const backupsDir = path.join(DATA_DIR, 'backups');
  if (!fs.existsSync(backupsDir)) {
    fs.mkdirSync(backupsDir, { recursive: true });
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dst = path.join(backupsDir, `shadyfc-pre-update-${stamp}.sqlite`);
  if (fs.existsSync(DB_PATH)) {
    fs.copyFileSync(DB_PATH, dst);
  }
  // Mantener solo los ultimos 8 respaldos automaticos para no llenar disco
  try {
    const files = fs
      .readdirSync(backupsDir)
      .filter((f) => f.endsWith('.sqlite'))
      .sort()
      .reverse();
    for (const old of files.slice(8)) {
      fs.unlinkSync(path.join(backupsDir, old));
    }
  } catch {
    // ignore
  }
  return dst;
}

export interface UserProfileBackupPayload {
  exportedAt: string;
  settings: AppSettings;
  guides: GuideCard[];
  protectedContacts: ProtectedContact[];
}

export function exportUserCustomizations(): UserProfileBackupPayload {
  return {
    exportedAt: new Date().toISOString(),
    settings: getSettings(),
    guides: getAllGuides(),
    protectedContacts: getProtectedContacts(),
  };
}

export function importUserCustomizations(payload: Partial<UserProfileBackupPayload>): void {
  createAutomaticSqliteBackup();
  if (payload.settings && typeof payload.settings === 'object') {
    updateSettings(payload.settings);
  }
  if (Array.isArray(payload.guides) && payload.guides.length > 0) {
    db.exec('DELETE FROM guides');
    const ins = db.prepare(`
      INSERT INTO guides (
        id, title, category, when_customer_asks, reply_knowledge,
        is_seasonal_promo, schedule_start, schedule_end, enabled, sort_order, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    const now = new Date().toISOString();
    payload.guides.forEach((g, idx) => {
      ins.run(
        g.id || crypto.randomUUID(),
        String(g.title || 'Guia'),
        String(g.category || 'productos'),
        String(g.whenCustomerAsks || ''),
        String(g.replyKnowledge || ''),
        g.isSeasonalPromo ? 1 : 0,
        String(g.scheduleStart || ''),
        String(g.scheduleEnd || ''),
        g.enabled ? 1 : 0,
        Number(g.sortOrder ?? idx + 1),
        g.createdAt || now,
        now
      );
    });
  }
  if (Array.isArray(payload.protectedContacts)) {
    for (const c of payload.protectedContacts) {
      if (c?.jidOrPhone) {
        addProtectedContact(c.jidOrPhone, c.label || 'Contacto Personal', c.reason || 'manual');
      }
    }
  }
}
