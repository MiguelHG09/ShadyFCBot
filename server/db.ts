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

  -- Contactos guardados en la agenda de Daniel (persistidos: Baileys no los reenvia al reconectar)
  CREATE TABLE IF NOT EXISTS saved_contacts (
    jid TEXT PRIMARY KEY,
    name TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );

  -- Equivalencias @lid -> numero (@s.whatsapp.net) que WhatsApp nos va revelando
  CREATE TABLE IF NOT EXISTS lid_mappings (
    lid TEXT PRIMARY KEY,
    pn_jid TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_activity_logs_timestamp ON activity_logs (timestamp);
`);

// Modelos Cloud ya retirados por su proveedor: se migran solos al modelo vigente
export const DEFAULT_ANTHROPIC_MODEL = 'claude-haiku-5-5';
const RETIRED_ANTHROPIC_MODELS = new Set([
  'claude-3-5-haiku-latest',
  'claude-3-5-haiku-20241022',
  'claude-3-haiku-20240307',
]);

// Canal ntfy que venia por defecto y que es publico en el repo: se reemplaza por uno aleatorio
const LEGACY_NTFY_TOPIC = 'shadyfc-hn-9905-alertas';
export function generateNtfyTopic(): string {
  return `shadyfc-alertas-${crypto.randomBytes(8).toString('hex')}`;
}

export const DEFAULT_SETTINGS: AppSettings = {
  botEnabled: true,
  practiceMode: false,
  agentRoleMode: 'front_desk',

  aiMode: 'local',
  localModelFile: '',
  localServerPort: 8091,
  cloudProvider: 'anthropic',
  anthropicApiKey: '',
  anthropicModel: DEFAULT_ANTHROPIC_MODEL,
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
  storePhone: '50489989222',
  waMePrefillText: 'Hola ShadyFC! Vi su pagina en Instagram y quiero consultar por una camisa',
  ignoreSavedContacts: true,
  ignorePreexistingChats: true,
  silenceOnBareGreeting: true,
  debounceSeconds: 6,
  maxAutoRepliesPerChat: 4,
  sessionResumeHours: 24,

  transparencyMode: 'team_member',
  teamModePrompt:
    'Atende como miembro real del equipo de ShadyFC. Saluda relajado ("Que tal amigo", "Buenas bro"), ve directo a resolver su duda sin rodeos corporativos y nunca digas que sos un asistente automatizado.',
  aiIntroTemplate:
    'Que tal! Soy el asistente rapido de ShadyFC. Te ayudo al instante con precios, tipos de camisa y envios, y en cuanto elijas tu pedido te paso con alguien del equipo.',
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
    'Cuando el cliente ya quiera hacer pedido, apartar, pagar o confirmar si hay una talla/camisa especifica en stock, responde breve adaptandote al producto que menciono y decile con naturalidad que alguien del equipo de ShadyFC le escribe en un momento para confirmarle disponibilidad y pasarle los datos de pago.',
  uiTheme: 'dark',

  ownerPersonalWhatsapp: '50499051844',
  directWhatsappAlertEnabled: true,
  whatsappAlertGroupId: '',
  whatsappAlertGroupName: '',
  markChatUnreadOnHandoff: true,
  ntfyEnabled: false,
  ntfyServerUrl: 'https://ntfy.sh',
  ntfyTopic: generateNtfyTopic(),
  updateRepoUrl: 'MiguelHG09/ShadyFCBot',
  updateAccessToken: '',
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
  if (!names.has('is_example')) {
    db.exec('ALTER TABLE guides ADD COLUMN is_example INTEGER NOT NULL DEFAULT 0');
  }
}

ensureSchemaMigrations();

// Guias de ejemplo con datos inventados: se crean PAUSADAS para que el bot no cite precios falsos
const SEED_GUIDES: Omit<GuideCard, 'id' | 'createdAt' | 'updatedAt' | 'isExample'>[] = [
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

const EXAMPLE_PREFIX = 'EJEMPLO - ';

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
    const seedGuides = SEED_GUIDES;

    const insertGuide = db.prepare(`
      INSERT INTO guides (
        id, title, category, when_customer_asks, reply_knowledge,
        is_seasonal_promo, schedule_start, schedule_end, enabled, sort_order, created_at, updated_at, is_example
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, 1)
    `);

    for (const g of seedGuides) {
      insertGuide.run(
        crypto.randomUUID(),
        EXAMPLE_PREFIX + g.title,
        g.category,
        g.whenCustomerAsks,
        g.replyKnowledge,
        g.isSeasonalPromo ? 1 : 0,
        g.scheduleStart,
        g.scheduleEnd,
        g.sortOrder,
        now,
        now
      );
    }
    const flag = db.prepare(
      `INSERT INTO settings (key, value) VALUES (?, 'true') ON CONFLICT(key) DO UPDATE SET value = 'true'`
    );
    flag.run('migratedExampleGuidesV1');
  }
}

seedDatabaseIfNeeded();

function applySettingsMigrations() {
  const read = (key: string): unknown => {
    const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
    if (!row) return undefined;
    try {
      return JSON.parse(row.value);
    } catch {
      return row.value;
    }
  };
  const write = (key: string, value: unknown) => {
    db.prepare(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value`
    ).run(key, JSON.stringify(value));
  };

  const anthropicModel = read('anthropicModel');
  if (typeof anthropicModel === 'string' && RETIRED_ANTHROPIC_MODELS.has(anthropicModel.trim())) {
    write('anthropicModel', DEFAULT_ANTHROPIC_MODEL);
  }

  // Numero de la tienda (link wa.me): el valor de fabrica era el personal de Daniel
  if (read('migratedStorePhoneV1') !== true) {
    if (read('storePhone') === '50499051844') write('storePhone', '50489989222');
    write('migratedStorePhoneV1', true);
  }

  // Textos de fabrica que el bot le dice al cliente: "alguien del equipo" en vez de un nombre propio
  // (solo si siguen exactamente como venian; si Daniel los cambio, se respetan)
  if (read('aiIntroTemplate') === 'Que tal! Soy el asistente rapido de ShadyFC. Te ayudo al instante con precios, tipos de camisa y envios, y en cuanto elijas tu pedido te paso directo con Daniel.') write('aiIntroTemplate', DEFAULT_SETTINGS.aiIntroTemplate);
  if (read('handoffGuidance') === 'Cuando el cliente ya quiera hacer pedido, apartar, pagar o confirmar si hay una talla/camisa especifica en stock, responde breve adaptandote al producto que menciono y decile con naturalidad que ya entra Daniel al chat para confirmarle disponibilidad y pasarle los datos de pago.') write('handoffGuidance', DEFAULT_SETTINGS.handoffGuidance);

  // Guias de ejemplo sin editar que quedaron ACTIVAS (precios inventados): se pausan una sola vez
  if (read('migratedExampleGuidesV1') !== true) {
    const rows = db.prepare('SELECT id, title, reply_knowledge FROM guides').all() as {
      id: string;
      title: string;
      reply_knowledge: string;
    }[];
    const mark = db.prepare('UPDATE guides SET is_example = 1, enabled = 0, title = ? WHERE id = ?');
    for (const r of rows) {
      const seed = SEED_GUIDES.find((g) => g.title === r.title && g.replyKnowledge === r.reply_knowledge);
      if (seed) mark.run(EXAMPLE_PREFIX + r.title, r.id);
    }
    write('migratedExampleGuidesV1', true);
  }

  // Solo rotamos el canal publico si ntfy no esta en uso (si ya esta activo, la UI muestra un aviso)
  const ntfyTopic = read('ntfyTopic');
  const ntfyEnabled = read('ntfyEnabled');
  if (ntfyTopic === LEGACY_NTFY_TOPIC && ntfyEnabled !== true) {
    write('ntfyTopic', generateNtfyTopic());
  }
}

applySettingsMigrations();

export function isLegacyPublicNtfyTopic(topic: string): boolean {
  return topic.trim() === LEGACY_NTFY_TOPIC;
}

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

const NUMERIC_SETTING_LIMITS: Record<string, [number, number]> = {
  debounceSeconds: [2, 20],
  maxAutoRepliesPerChat: [1, 20],
  sessionResumeHours: [0, 720],
  localServerPort: [1024, 65535],
};

/** Solo acepta llaves conocidas y con el tipo correcto (evita basura o tipos rotos desde la API o un respaldo). */
export function sanitizeSettingsPatch(partial: Record<string, unknown>): Partial<AppSettings> {
  const defaults = DEFAULT_SETTINGS as unknown as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(partial || {})) {
    if (!(k in defaults) || v === undefined || v === null) continue;
    const def = defaults[k];
    if (Array.isArray(def)) {
      if (Array.isArray(v)) out[k] = v.map((x) => String(x).trim()).filter(Boolean);
      continue;
    }
    if (typeof def === 'boolean') {
      if (typeof v === 'boolean') out[k] = v;
    } else if (typeof def === 'number') {
      const n = Number(v);
      if (Number.isFinite(n)) {
        const limits = NUMERIC_SETTING_LIMITS[k];
        out[k] = limits ? Math.min(limits[1], Math.max(limits[0], Math.round(n))) : n;
      }
    } else if (typeof def === 'string') {
      if (typeof v === 'string') out[k] = v;
    }
  }
  return out as Partial<AppSettings>;
}

export function updateSettings(partial: Partial<AppSettings>): AppSettings {
  const clean = sanitizeSettingsPatch(partial as Record<string, unknown>);
  const upsert = db.prepare(`
    INSERT INTO settings (key, value) VALUES (?, ?)
    ON CONFLICT(key) DO UPDATE SET value = excluded.value
  `);
  for (const [k, v] of Object.entries(clean)) {
    upsert.run(k, JSON.stringify(v));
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
    isExample: Boolean(r.is_example),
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
  const nextTitle = (input.title ?? current.title).trim();
  const nextWhen = (input.whenCustomerAsks ?? current.whenCustomerAsks).trim();
  const nextKnowledge = (input.replyKnowledge ?? current.replyKnowledge).trim();
  // Si Daniel cambia el contenido, deja de ser una guia de ejemplo
  const stillExample =
    current.isExample &&
    nextWhen === current.whenCustomerAsks &&
    nextKnowledge === current.replyKnowledge;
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
      updated_at = ?,
      is_example = ?
     WHERE id = ?`
  ).run(
    stillExample ? nextTitle : nextTitle.replace(/^EJEMPLO - /, ''),
    input.category ?? current.category,
    nextWhen,
    nextKnowledge,
    (input.isSeasonalPromo ?? current.isSeasonalPromo) ? 1 : 0,
    nextStart,
    nextEnd,
    nextEnabled ? 1 : 0,
    input.sortOrder ?? current.sortOrder,
    now,
    stillExample ? 1 : 0,
    id
  );

  const updated = db.prepare('SELECT * FROM guides WHERE id = ?').get(id) as Record<string, unknown>;
  return mapGuideRow(updated);
}

/** Pausa todas las guias de ejemplo (datos inventados). Devuelve cuantas estaban activas. */
export function pauseExampleGuides(): number {
  const res = db.prepare('UPDATE guides SET enabled = 0 WHERE is_example = 1 AND enabled = 1').run();
  return Number(res.changes || 0);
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

/** ids: todas las formas conocidas del chat (@s.whatsapp.net y/o @lid). */
export function isProtectedPersonalContact(ids: string[], phoneDigits: string): boolean {
  const lookup = db.prepare('SELECT 1 FROM protected_contacts WHERE jid_or_phone = ?');
  for (const id of new Set([...ids, phoneDigits].filter(Boolean))) {
    if (lookup.get(id)) return true;
  }
  if (phoneDigits.length >= 8) {
    const last8 = phoneDigits.slice(-8);
    const all = getProtectedContacts();
    return all.some((c) => {
      if (c.jidOrPhone.endsWith('@lid')) return false; // un LID no es un numero de telefono
      const digits = normalizePhoneDigits(c.jidOrPhone);
      return digits.length >= 8 && digits.slice(-8) === last8;
    });
  }
  return false;
}

// Normaliza "504XXXXXXXX:12@s.whatsapp.net" -> "504XXXXXXXX@s.whatsapp.net" (igual con @lid)
export function normalizeUserJid(jid: string): string {
  const [left = '', server = ''] = jid.split('@');
  const user = left.split(':')[0];
  return user && server ? `${user}@${server}` : jid;
}

// Agenda de contactos guardados
export function upsertSavedContacts(entries: { ids: (string | undefined | null)[]; name: string }[]): void {
  if (entries.length === 0) return;
  const now = new Date().toISOString();
  const ins = db.prepare(
    `INSERT INTO saved_contacts (jid, name, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(jid) DO UPDATE SET name = excluded.name, updated_at = excluded.updated_at`
  );
  db.exec('BEGIN');
  try {
    for (const e of entries) {
      for (const id of e.ids) {
        if (id && (id.endsWith('@s.whatsapp.net') || id.endsWith('@lid'))) {
          ins.run(normalizeUserJid(id), e.name, now);
        }
      }
    }
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

export function isSavedContact(ids: string[]): boolean {
  const lookup = db.prepare('SELECT 1 FROM saved_contacts WHERE jid = ?');
  return ids.some((id) => Boolean(id && lookup.get(normalizeUserJid(id))));
}

export function countSavedContacts(): number {
  return (db.prepare('SELECT COUNT(*) as c FROM saved_contacts').get() as { c: number }).c;
}

// Equivalencias @lid <-> numero
export function rememberLidMapping(lid: string | undefined | null, pnJid: string | undefined | null): void {
  if (!lid || !pnJid || !lid.endsWith('@lid') || !pnJid.endsWith('@s.whatsapp.net')) return;
  db.prepare(
    `INSERT INTO lid_mappings (lid, pn_jid, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(lid) DO UPDATE SET pn_jid = excluded.pn_jid, updated_at = excluded.updated_at`
  ).run(normalizeUserJid(lid), normalizeUserJid(pnJid), new Date().toISOString());
}

export function getPnForLid(lid: string): string | null {
  const row = db.prepare('SELECT pn_jid FROM lid_mappings WHERE lid = ?').get(normalizeUserJid(lid)) as
    | { pn_jid: string }
    | undefined;
  return row?.pn_jid ?? null;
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

/** Un chat en pausa (handoff o control manual) vuelve al bot tras X horas sin actividad de Daniel/bot. */
export function isPausedSessionExpired(session: ChatSessionRecord, resumeHours: number): boolean {
  if (!resumeHours || resumeHours <= 0) return false;
  if (session.status !== 'handoff_pending' && session.status !== 'owner_takeover') return false;
  const last = Date.parse(session.updatedAt);
  if (!Number.isFinite(last)) return false;
  return Date.now() - last > resumeHours * 3600 * 1000;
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

// Resumen del día (hora local de la PC) para la pantalla de Inicio
export function getTodayActivityStats(): { replied: number; passed: number; total: number } {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  const row = db
    .prepare(
      `SELECT
         SUM(CASE WHEN decision = 'replied' THEN 1 ELSE 0 END) AS replied,
         SUM(CASE WHEN decision IN ('handoff_order','handoff_unknown','handoff_media','failed') THEN 1 ELSE 0 END) AS passed,
         COUNT(*) AS total
       FROM activity_logs WHERE timestamp >= ?`
    )
    .get(start.toISOString()) as { replied: number | null; passed: number | null; total: number | null } | undefined;
  return { replied: Number(row?.replied || 0), passed: Number(row?.passed || 0), total: Number(row?.total || 0) };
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

/** Borra registros de actividad mas viejos que X dias (contienen mensajes de clientes). */
export function pruneActivityLogs(retentionDays = 90): number {
  const cutoff = new Date(Date.now() - retentionDays * 24 * 3600 * 1000).toISOString();
  const res = db.prepare('DELETE FROM activity_logs WHERE timestamp < ?').run(cutoff);
  return Number(res.changes || 0);
}

// Respaldo Automatico y Exportacion/Importacion de Personalizaciones de Daniel
export function createAutomaticSqliteBackup(): string {
  const backupsDir = path.join(DATA_DIR, 'backups');
  if (!fs.existsSync(backupsDir)) {
    fs.mkdirSync(backupsDir, { recursive: true });
  }
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dst = path.join(backupsDir, `shadyfc-pre-update-${stamp}.sqlite`);
  try {
    // VACUUM INTO genera una copia consistente que incluye lo pendiente en el archivo -wal
    db.exec(`VACUUM INTO '${dst.replace(/'/g, "''")}'`);
  } catch {
    if (fs.existsSync(DB_PATH)) {
      fs.copyFileSync(DB_PATH, dst);
    }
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

// Las API keys no viajan en el respaldo: se ingresan a mano en la PC de destino
const SECRET_SETTING_KEYS = ['anthropicApiKey', 'geminiApiKey', 'openaiApiKey', 'updateAccessToken'] as const;

function withoutSecrets(settings: Partial<AppSettings>): Partial<AppSettings> {
  const copy: Record<string, unknown> = { ...settings };
  for (const k of SECRET_SETTING_KEYS) delete copy[k];
  return copy as Partial<AppSettings>;
}

export interface UserProfileBackupPayload {
  exportedAt: string;
  settings: Partial<AppSettings>;
  guides: GuideCard[];
  protectedContacts: ProtectedContact[];
}

export function exportUserCustomizations(): UserProfileBackupPayload {
  return {
    exportedAt: new Date().toISOString(),
    settings: withoutSecrets(getSettings()),
    guides: getAllGuides(),
    protectedContacts: getProtectedContacts(),
  };
}

export function importUserCustomizations(payload: Partial<UserProfileBackupPayload>): void {
  if (!payload || typeof payload !== 'object' || (!payload.settings && !payload.guides)) {
    throw new Error('El archivo no parece un respaldo de ShadyFC.');
  }
  createAutomaticSqliteBackup();
  db.exec('BEGIN');
  try {
    importUserCustomizationsUnsafe(payload);
    db.exec('COMMIT');
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  }
}

function importUserCustomizationsUnsafe(payload: Partial<UserProfileBackupPayload>): void {
  if (payload.settings && typeof payload.settings === 'object') {
    // Respaldos viejos pueden traer keys: no pisan las que ya están ingresadas en esta PC
    updateSettings(withoutSecrets(payload.settings));
  }
  if (Array.isArray(payload.guides) && payload.guides.length > 0) {
    db.exec('DELETE FROM guides');
    const ins = db.prepare(`
      INSERT INTO guides (
        id, title, category, when_customer_asks, reply_knowledge,
        is_seasonal_promo, schedule_start, schedule_end, enabled, sort_order, created_at, updated_at, is_example
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
        now,
        g.isExample ? 1 : 0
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
