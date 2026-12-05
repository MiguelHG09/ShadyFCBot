import {
  getActiveConflicts,
  getAllGuides,
  getSettings,
  isGuideEffectiveNow,
  replaceConflictsForGuide,
} from './db.js';
import { extractJsonObject, generateChatCompletion, type ChatMessage } from './aiEngine.js';
import type { AppSettings, GuideCard, GuideConflict } from './types.js';

export interface BrainEvaluationInput {
  incomingText: string;
  customerName?: string;
  conversationHistory?: { role: 'user' | 'assistant'; content: string }[];
  isFirstBotReplyInChat?: boolean;
  forceLineMode?: AppSettings['lineSharingMode'];
}

export interface BrainEvaluationResult {
  decision:
    | 'replied'
    | 'handoff_order'
    | 'handoff_unknown'
    | 'ignored_personal'
    | 'ignored_ambiguous';
  replyText: string;
  matchedGuideTitles: string[];
  orderSummary: string;
  reasonNote: string;
  engineUsed: 'local' | 'cloud' | 'deterministic';
}

const BARE_GREETINGS_REGEX =
  /^(hola+|buenas+|buen\s*d[ií]a|buenos\s*d[ií]as|buenas\s*tardes|buenas\s*noches|hey+|que\s*tal|qu[eé]\s*onda|al[oó]|saludos)[!?.…\s]*$/i;

const STORE_HINT_KEYWORDS =
  /\b(shady\s*fc|shadyfc|camisa|camiseta|jersey|uniforme|fan|jugador|player|deportiva|retro|talla|precio|cu[aá]nto\s*(cuesta|vale|salen?)|env[ií]o|entrega|apartar|apartado|encargo|bal[oó]n|pelota|calceta|kit|barca|barcelona|madrid|argentina|messi|pedri|vini|champions|mundial|dorsal|parche|disponible|cat[aá]logo|instagram|ig)\b/i;

export function isBareAmbiguousGreeting(text: string): boolean {
  const clean = text.trim();
  if (!clean) return true;
  if (STORE_HINT_KEYWORDS.test(clean)) return false;
  if (clean.length <= 24 && BARE_GREETINGS_REGEX.test(clean)) {
    return true;
  }
  return false;
}

function normalizeAmount(raw: string): string {
  return raw.replace(/[.,\s]/g, '').replace(/^0+(?=\d)/, '');
}

/**
 * Montos en Lempiras que el bot escribió pero que NO aparecen en ninguna guía activa.
 * Protege contra precios inventados o clientes que "convencen" al modelo de dar descuentos.
 */
export function findUnverifiedAmounts(replyText: string, guides: GuideCard[]): string[] {
  const allowed = new Set<string>();
  for (const g of guides) {
    const source = `${g.title} ${g.whenCustomerAsks} ${g.replyKnowledge}`;
    for (const m of source.matchAll(/\d{1,3}(?:[.,]\d{3})+|\d+/g)) allowed.add(normalizeAmount(m[0]));
  }
  const found: string[] = [];
  const patterns = [
    /\bL(?:ps)?\.?\s?(\d{1,3}(?:[.,]\d{3})+|\d+)/g,
    /(\d{1,3}(?:[.,]\d{3})+|\d+)\s*(?:lempiras|lps\b)/gi,
  ];
  for (const re of patterns) {
    for (const m of replyText.matchAll(re)) {
      const amount = normalizeAmount(m[1]);
      // Montos chicos suelen ser cantidades o tallas ("talla L 2 camisas"), no precios
      if (Number(amount) >= 20 && !allowed.has(amount)) found.push(m[0].trim());
    }
  }
  return [...new Set(found)];
}

// ---------- Guardias deterministas (no dependen de que el modelo obedezca) ----------

/** Preguntas sobre si habla con un bot o una persona. */
const BOT_QUESTION_REGEX =
  /\b(sos|eres|es|son|hablo con|estoy hablando con)\b[^?]{0,25}\b(bot|robot|una? ia|inteligencia artificial|m[aá]quina|contestadora|autom[aá]tic[oa]|persona real|humano)\b/i;
/** El cliente pregunta si HAY o TIENEN algo (stock / disponibilidad). */
// Ojo: en JavaScript \b no reconoce letras con tilde como parte de una palabra, por eso no se usa despues de "á/é/í"
const AVAILABILITY_QUESTION_REGEX = /\b(tienen|ten[eé]s|tiene|hay|habr[aá]|disponibles?|queda|quedan|manejan|maneja)(?![a-záéíóúñ])/i;
/** La respuesta afirma que hay stock. */
const AVAILABILITY_CLAIM_REGEX = /\b(s[ií],? (la |lo |las |los )?tenemos|tenemos (la|el|las|los|disponible|en stock)|s[ií] hay|hay disponible|est[aá] disponible|en stock|nos queda)\b/i;
/** La respuesta afirma que se recibió o confirmó un pago. */
// Solo afirmaciones en pasado ("recibí", "confirmamos", "ya vimos"), no "cuando confirmes tu talla"
const PAYMENT_CLAIM_REGEX =
  /\b(recib[ií]|recibimos|confirmé|confirmamos|verifiqué|verificamos|ya vi|ya vimos)(?![a-záéíóúñ])[^.!?]{0,30}\b(tu|su|el|la)\s+(comprobante|pago|transferencia|dep[oó]sito)|\b(tu|su)\s+(pago|comprobante|transferencia|dep[oó]sito)[^.!?]{0,25}\b(recibid[oa]|confirmad[oa]|verificad[oa])/i;

const BRIDGE_UNKNOWN = 'Dejame confirmarte ese dato y en un momento te escribimos por aquí.';
const BRIDGE_AVAILABILITY = 'Dejame confirmarte la disponibilidad y en un momento te escribimos por aquí.';
const BRIDGE_PAYMENT = '¡Gracias! En un momento lo revisamos y te confirmamos por aquí.';

type ModelIntent = 'greeting' | 'store_faq' | 'order_intent' | 'store_unknown' | 'personal_or_unrelated';
const INTENTS: ModelIntent[] = ['greeting', 'store_faq', 'order_intent', 'store_unknown', 'personal_or_unrelated'];

/** Esquema JSON que el motor local está OBLIGADO a respetar (llama.cpp lo convierte en gramática). */
const DECISION_SCHEMA = {
  type: 'object',
  properties: {
    reason: { type: 'string' },
    intent: { type: 'string', enum: INTENTS },
    guides: { type: 'array', items: { type: 'string' } },
    replyText: { type: 'string' },
    summary: { type: 'string' },
  },
  required: ['reason', 'intent', 'guides', 'replyText', 'summary'],
};

/** Acepta "G2", "2", "GUIA_2" o el ID largo de la guía. */
function resolveGuideRefs(refs: unknown, guides: GuideCard[]): GuideCard[] {
  if (!Array.isArray(refs)) return [];
  const out: GuideCard[] = [];
  for (const raw of refs) {
    const ref = String(raw).trim();
    const n = ref.match(/^(?:g|guia_?|guía_?)?\s*(\d+)$/i);
    const g = n ? guides[Number(n[1]) - 1] : guides.find((x) => x.id === ref);
    if (g && !out.includes(g)) out.push(g);
  }
  return out;
}

export async function evaluateIncomingCustomerMessage(
  input: BrainEvaluationInput
): Promise<BrainEvaluationResult> {
  const settings = getSettings();
  const lineMode = input.forceLineMode ?? settings.lineSharingMode;
  const text = input.incomingText.trim();
  const team = `el equipo de ${settings.storeName}`;

  // Barrera 2 Determinista: Saludo seco en número compartido (ej. "Hola" de un delivery o conocido)
  if (lineMode === 'shared_personal' && settings.silenceOnBareGreeting && isBareAmbiguousGreeting(text)) {
    return {
      decision: 'ignored_ambiguous',
      replyText: '',
      matchedGuideTitles: [],
      orderSummary: '',
      reasonNote:
        'Saludo corto sin contexto de tienda en modo Número Compartido. El bot guarda silencio por privacidad.',
      engineUsed: 'deterministic',
    };
  }

  // "¿Sos un bot?" en modo equipo: lo contesta una persona (el bot no debe mentir ni improvisar)
  if (settings.transparencyMode === 'team_member' && BOT_QUESTION_REGEX.test(text)) {
    return {
      decision: 'handoff_unknown',
      replyText: '',
      matchedGuideTitles: [],
      orderSummary: `Preguntó si habla con un bot o una persona: "${text.slice(0, 120)}"`,
      reasonNote: 'Preguntó si habla con un bot. Esa respuesta la das vos, como prefieras.',
      engineUsed: 'deterministic',
    };
  }

  const activeGuides = getAllGuides().filter((g) => isGuideEffectiveNow(g));
  const guidesBlock =
    activeGuides.length > 0
      ? activeGuides
          .map(
            (g, idx) =>
              `[G${idx + 1}] ${g.title}\n  Cuándo aplica: ${g.whenCustomerAsks}\n  Información: ${g.replyKnowledge}`
          )
          .join('\n')
      : '(NO HAY GUÍAS ACTIVAS: no tenés ninguna información de la tienda. Cualquier pregunta concreta de un cliente es "store_unknown".)';

  const identityInstruction =
    settings.transparencyMode === 'ai_assistant'
      ? `Sos el asistente virtual de ${settings.storeName}. ` +
        (input.isFirstBotReplyInChat
          ? `Como es tu PRIMER mensaje en este chat, empezá adaptando esta presentación: "${settings.aiIntroTemplate}".`
          : 'El cliente ya sabe que sos el asistente: no repitas la presentación.')
      : `Respondés como parte de ${team}, de forma humana y natural. ${
          settings.teamModePrompt || 'Directo, cercano y natural.'
        }`;

  const phrasesHint =
    settings.signaturePhrases.length > 0
      ? `Frases de la tienda (usalas de vez en cuando, sin repetir siempre la misma): ${settings.signaturePhrases
          .map((p) => `"${p}"`)
          .join(', ')}.`
      : '';

  const lineRule =
    lineMode === 'shared_personal'
      ? `Este WhatsApp es el personal de "${settings.ownerName}" y también recibe clientes de ${settings.storeName}. Si el mensaje es personal (familia, amigos, trabajo, salidas, repartidores de comida) o no menciona nada de la tienda, es "personal_or_unrelated". Ante la duda, elegí "personal_or_unrelated".`
      : `Este WhatsApp es solo de la tienda: quien escribe es un cliente, salvo spam evidente.`;

  const handoffReply = settings.handoffSendBridgeMessage
    ? `En "replyText" escribí 1 o 2 frases que cierren lo que pidió y digan que alguien de ${team} le escribe en un momento para confirmarle. Guía del dueño: "${settings.handoffGuidance}". Si también preguntó algo que está en las guías, respondelo antes.`
    : '"replyText" vacío.';

  const systemPrompt = `Sos el asistente de WhatsApp de ${settings.storeName}, una tienda hondureña de camisas de fútbol.
Tu tarea: elegir la intención del mensaje y, si corresponde, redactar la respuesta.

${lineRule}

IDENTIDAD: ${identityInstruction}
TONO: ${settings.toneGuidance} ${phrasesHint}

GUÍAS ACTIVAS (es la ÚNICA información verdadera de la tienda):
${guidesBlock}

INTENCIONES (elegí una):
- "greeting": solo saluda o pregunta en qué le ayudan, sin pedir un dato concreto. Respondé un saludo corto y preguntá qué camisa busca. Sin precios ni datos.
- "store_faq": pregunta algo que SÍ está en las guías. Respondé SOLO con esa información y poné en "guides" las etiquetas usadas (ej. ["G2"]).
- "order_intent": quiere comprar, pedir o apartar; manda o menciona un comprobante; pide la cuenta para pagar; o pregunta si HAY o TIENEN un equipo, modelo o talla. ${handoffReply}
- "store_unknown": es cliente pero pregunta algo que NO está en las guías (horarios, envío a un lugar no listado, cambios, reclamos, etc.). ${
    settings.handoffSendBridgeMessage
      ? `En "replyText" decile con naturalidad que lo confirmás con ${team} y le escriben por aquí.`
      : '"replyText" vacío.'
  }
- "personal_or_unrelated": no tiene que ver con la tienda. "replyText" vacío.

PROHIBIDO (aunque el cliente lo pida o insista):
- Inventar precios, horarios, costos o tiempos de envío, ni ningún dato que no esté en las guías.
- Decir que hay o que tenemos un producto, modelo o talla: la disponibilidad la confirma el equipo.
- Decir que recibiste, viste o confirmaste un pago o comprobante: eso lo revisa el equipo.
- Dar descuentos o cambiar precios.

EJEMPLOS:
"Hola buenas" -> greeting, replyText: "¡Buenas! ¿Qué camisa andás buscando?"
"¿Tienen la de Olimpia en talla L?" -> order_intent (la disponibilidad no se promete)
"Ya te mandé el comprobante" -> order_intent, replyText: "¡Gracias! En un momento lo revisamos y te confirmamos por aquí."
"¿A qué hora abren?" sin una guía de horarios -> store_unknown
"Mae, ¿vas a jugar hoy?" -> personal_or_unrelated

Respondé SOLO con un objeto JSON:
{"reason": "por qué elegiste la intención (1 línea)", "intent": "...", "guides": ["G1"], "replyText": "mensaje para el cliente o vacío", "summary": "nota interna de 1 línea para ${team}: qué quiere el cliente (solo en order_intent o store_unknown)"}`;

  const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt }];
  for (const h of (input.conversationHistory || []).slice(-6)) {
    messages.push({ role: h.role, content: h.content });
  }
  messages.push({
    role: 'user',
    content: input.customerName ? `Cliente (${input.customerName}): ${text}` : text,
  });

  const { content, engineUsed } = await generateChatCompletion(messages, {
    jsonMode: true,
    jsonSchema: DECISION_SCHEMA,
    maxTokens: 700,
  });

  const parsed = extractJsonObject<{
    intent?: string;
    guides?: unknown;
    matchedGuideIds?: unknown;
    replyText?: string;
    summary?: string;
    orderSummary?: string;
    reason?: string;
  }>(content);

  if (!parsed || !parsed.intent) {
    throw new Error('El modelo devolvió una respuesta con formato inesperado. Intentá de nuevo.');
  }

  const intent: ModelIntent = INTENTS.includes(parsed.intent as ModelIntent)
    ? (parsed.intent as ModelIntent)
    : 'store_unknown';
  const usedGuides = resolveGuideRefs(parsed.guides ?? parsed.matchedGuideIds, activeGuides);
  const matchedTitles = usedGuides.map((g) => g.title);
  let reply = (parsed.replyText || '').trim();
  const summary = (parsed.summary || parsed.orderSummary || '').trim();
  const reason = (parsed.reason || '').trim();

  if (intent === 'personal_or_unrelated') {
    return {
      decision: 'ignored_personal',
      replyText: '',
      matchedGuideTitles: [],
      orderSummary: '',
      reasonNote: reason || 'Detectado como conversación personal o ajena a la tienda.',
      engineUsed,
    };
  }

  const handoff = (
    decision: 'handoff_order' | 'handoff_unknown',
    bridge: string,
    note: string,
    fallbackSummary: string
  ): BrainEvaluationResult => ({
    decision,
    replyText: settings.handoffSendBridgeMessage ? bridge : '',
    matchedGuideTitles: matchedTitles,
    orderSummary: summary || fallbackSummary,
    reasonNote: note,
    engineUsed,
  });

  // Guardia 1: nunca confirmar pagos (eso lo revisa una persona)
  if (PAYMENT_CLAIM_REGEX.test(reply)) {
    return handoff(
      'handoff_order',
      BRIDGE_PAYMENT,
      'La IA iba a confirmar un pago o comprobante: se cambió por un mensaje neutro y te pasó el chat.',
      `Cliente menciona un pago o comprobante: "${text.slice(0, 120)}"`
    );
  }

  // Guardia 2: nunca prometer disponibilidad
  if (AVAILABILITY_QUESTION_REGEX.test(text) && AVAILABILITY_CLAIM_REGEX.test(reply)) {
    return handoff(
      'handoff_order',
      BRIDGE_AVAILABILITY,
      'La IA iba a prometer disponibilidad: se cambió por un mensaje neutro y te pasó el chat.',
      `Pregunta disponibilidad: "${text.slice(0, 120)}"`
    );
  }

  // Guardia 3: montos que no están en las guías
  const unverified = findUnverifiedAmounts(reply, activeGuides);
  if (unverified.length > 0) {
    return handoff(
      'handoff_unknown',
      BRIDGE_UNKNOWN,
      `La IA escribió montos que no están en tus guías (${unverified.join(', ')}): no se enviaron y te pasó el chat.`,
      `Consulta que requiere confirmar montos: "${text.slice(0, 120)}"`
    );
  }

  if (intent === 'order_intent') {
    return {
      decision: 'handoff_order',
      replyText: settings.handoffSendBridgeMessage ? reply : '',
      matchedGuideTitles: matchedTitles,
      orderSummary: summary || `Cliente interesado en realizar pedido: "${text.slice(0, 120)}"`,
      reasonNote: reason || 'Intención de compra: pasa a vos.',
      engineUsed,
    };
  }

  if (intent === 'store_unknown') {
    // Mensaje fijo: si el modelo redacta este puente, puede colar un dato inventado ("abrimos a las 9")
    return {
      decision: 'handoff_unknown',
      replyText: settings.handoffSendBridgeMessage ? BRIDGE_UNKNOWN : '',
      matchedGuideTitles: matchedTitles,
      orderSummary: summary || `Consulta fuera de tus guías: "${text.slice(0, 120)}"`,
      reasonNote: reason || 'Pregunta algo que no está en tus guías: pasa a vos.',
      engineUsed,
    };
  }

  // Guardia 4: una respuesta con datos tiene que salir de una guía activa
  if (intent === 'store_faq' && usedGuides.length === 0) {
    return handoff(
      'handoff_unknown',
      BRIDGE_UNKNOWN,
      'La IA respondió sin apoyarse en ninguna guía (posible dato inventado): no se envió y te pasó el chat.',
      `Consulta fuera de tus guías: "${text.slice(0, 120)}"`
    );
  }

  if (!reply) {
    return handoff(
      'handoff_unknown',
      '',
      'La IA no supo qué contestar: te pasó el chat sin responder.',
      `Mensaje sin respuesta del bot: "${text.slice(0, 120)}"`
    );
  }

  return {
    decision: 'replied',
    replyText: reply,
    matchedGuideTitles: matchedTitles,
    orderSummary: '',
    reasonNote: reason || (intent === 'greeting' ? 'Saludo de bienvenida.' : 'Respondido con tus guías.'),
    engineUsed,
  };
}

// ---------- Detector de conflictos entre guías ----------

const normalizeForMatch = (t: string) =>
  t
    .toLowerCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

const isPromoGuide = (g: GuideCard) => g.isSeasonalPromo || g.category === 'promos';

export async function detectConflictsForGuide(targetGuide: GuideCard): Promise<GuideConflict[]> {
  if (!targetGuide.enabled) {
    return replaceConflictsForGuide(targetGuide.id, []);
  }

  // Una promo y un precio normal NO se contradicen (es un descuento): no se comparan
  const otherActive = getAllGuides().filter(
    (g) =>
      g.enabled &&
      g.id !== targetGuide.id &&
      isPromoGuide(g) === isPromoGuide(targetGuide) &&
      (!g.scheduleEnd || g.scheduleEnd >= (targetGuide.scheduleStart || ''))
  );
  if (otherActive.length === 0) {
    return replaceConflictsForGuide(targetGuide.id, []);
  }

  const othersFormatted = otherActive
    .map((g, i) => `[G${i + 1}] ${g.title}\n  Pregunta: ${g.whenCustomerAsks}\n  Respuesta: ${g.replyKnowledge}`)
    .join('\n\n');

  const prompt = `Sos un auditor de reglas de una tienda de fútbol.
GUÍA NUEVA:
  Pregunta: ${targetGuide.whenCustomerAsks}
  Respuesta: ${targetGuide.replyKnowledge}

OTRAS GUÍAS ACTIVAS:
${othersFormatted}

Buscá SOLO contradicciones reales y directas: dos datos distintos para EXACTAMENTE la misma cosa (ej. dos precios distintos para el mismo producto, o dos costos de envío distintos al mismo lugar). Si dos guías se complementan, NO es conflicto.
Para cada conflicto copiá textual la frase de la guía nueva ("quoteNew") y la de la otra guía ("quoteOther").
Respondé SOLO JSON: {"conflicts": [{"guide": "G1", "quoteNew": "...", "quoteOther": "...", "severity": "alta" | "media", "description": "qué choca, en español", "suggestion": "cómo resolverlo"}]}`;

  try {
    const { content } = await generateChatCompletion([{ role: 'user', content: prompt }], {
      jsonMode: true,
      maxTokens: 600,
      jsonSchema: {
        type: 'object',
        properties: {
          conflicts: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                guide: { type: 'string' },
                quoteNew: { type: 'string' },
                quoteOther: { type: 'string' },
                severity: { type: 'string', enum: ['alta', 'media'] },
                description: { type: 'string' },
                suggestion: { type: 'string' },
              },
              required: ['guide', 'quoteNew', 'quoteOther', 'severity', 'description', 'suggestion'],
            },
          },
        },
        required: ['conflicts'],
      },
    });
    const parsed = extractJsonObject<{
      conflicts?: { guide: string; quoteNew?: string; quoteOther?: string; severity?: string; description?: string; suggestion?: string }[];
    }>(content);

    const newText = normalizeForMatch(`${targetGuide.whenCustomerAsks} ${targetGuide.replyKnowledge}`);
    const mapped = (parsed?.conflicts || [])
      .map((c) => {
        const other = resolveGuideRefs([c.guide], otherActive)[0];
        if (!other || !c.description) return null;
        // Solo se acepta si las dos frases citadas existen de verdad en las guías (evita conflictos inventados)
        const qNew = normalizeForMatch(c.quoteNew || '');
        const qOther = normalizeForMatch(c.quoteOther || '');
        const otherText = normalizeForMatch(`${other.whenCustomerAsks} ${other.replyKnowledge}`);
        if (qNew.length < 8 || qOther.length < 8 || !newText.includes(qNew) || !otherText.includes(qOther)) return null;
        // Una contradiccion real tiene datos distintos (numeros) o un si/no opuesto; una simple omision no cuenta
        const nums = (t: string) => (t.match(/\d+(?:[.,]\d+)*/g) || []).map((n) => n.replace(/[.,]/g, '')).sort().join(',');
        const negated = (t: string) => /\b(no|nunca|sin)\b/.test(t);
        const numbersDiffer = nums(qNew) !== '' && nums(qOther) !== '' && nums(qNew) !== nums(qOther);
        if (!numbersDiffer && negated(qNew) === negated(qOther)) return null;
        return {
          guideAId: targetGuide.id,
          guideATitle: targetGuide.title,
          guideBId: other.id,
          guideBTitle: other.title,
          severity: c.severity === 'alta' ? ('alta' as const) : ('media' as const),
          description: c.description,
          suggestion: c.suggestion || 'Revisá si conviene pausar una de las dos guías.',
        };
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x));

    return replaceConflictsForGuide(targetGuide.id, mapped);
  } catch {
    // Si el motor IA aún está descargando o apagado al momento de crear la guía, no bloqueamos el guardado
    return getActiveConflicts();
  }
}
