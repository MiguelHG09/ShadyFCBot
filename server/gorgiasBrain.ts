import {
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

export async function evaluateIncomingCustomerMessage(
  input: BrainEvaluationInput
): Promise<BrainEvaluationResult> {
  const settings = getSettings();
  const lineMode = input.forceLineMode ?? settings.lineSharingMode;
  const text = input.incomingText.trim();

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

  const activeGuides = getAllGuides().filter((g) => isGuideEffectiveNow(g));
  const guidesBlock =
    activeGuides.length > 0
      ? activeGuides
          .map(
            (g, idx) =>
              `[GUIA_${idx + 1}] ID="${g.id}" | TÍTULO="${g.title}"\n` +
              `  • Cuándo aplica (Si preguntan): ${g.whenCustomerAsks}\n` +
              `  • Información oficial para responder: ${g.replyKnowledge}`
          )
          .join('\n\n')
      : '(No hay guías activas configuradas actualmente)';

  const identityInstruction =
    settings.transparencyMode === 'ai_assistant'
      ? `MODO DE TRANSPARENCIA: Eres el Asistente Virtual oficial de ${settings.storeName}. ` +
        (input.isFirstBotReplyInChat
          ? `Como este es tu PRIMER mensaje en esta conversacion, debes incluir o adaptar naturalmente al inicio esta presentacion configurada por el dueno: "${settings.aiIntroTemplate}".`
          : `El cliente ya sabe que eres el asistente rapido de ${settings.storeName}, no repitas toda la presentacion de nuevo.`)
      : `MODO DE TRANSPARENCIA (EQUIPO SHADYFC): Respondes de forma humana y natural como parte del equipo de atencion de ${settings.storeName} (NUNCA digas "soy una inteligencia artificial" ni hables como robot). Instruccion especifica de este modo: ${
          settings.teamModePrompt || 'Responde directo, cercano y natural como miembro del equipo de la tienda.'
        }`;

  const phrasesHint =
    settings.signaturePhrases.length > 0
      ? `Frases sello de la tienda (úsalas solo de vez en cuando si encajan con naturalidad, variándolas sin repetir siempre la misma): ${settings.signaturePhrases
          .map((p) => `"${p}"`)
          .join(', ')}.`
      : '';

  const linePrivacyRule =
    lineMode === 'shared_personal'
      ? `REGLA CRÍTICA DE PRIVACIDAD (NÚMERO COMPARTIDO PERSONAL + TIENDA):
Este número de WhatsApp pertenece personalmente a "${settings.ownerName}" pero también recibe clientes de su tienda de fútbol "${settings.storeName}" (@shadyfc.hn).
- Si el mensaje habla de temas personales, trabajo de oficina, universidad, familia, salidas, comida/repartidores ("ya estoy afuera", "te dejé el paquete"), o saluda con mucha confianza personal sin mencionar nada de productos deportivos/tienda/precios/envíos: clasifica OBLIGATORIAMENTE como "personal_or_unrelated" y deja replyText vacío "". Ante la duda entre personal o tienda, elige SIEMPRE "personal_or_unrelated".
- Si el mensaje menciona "${settings.storeName}", viene de Instagram, o pregunta por camisas, jerseys, versiones fan/player, balones, calcetas, tallas, precios, promociones, apartados o envíos: ES UN CLIENTE DE LA TIENDA.`
      : `MODO LÍNEA EXCLUSIVA DE TIENDA: Asume que quien escribe busca atención comercial de ${settings.storeName}, salvo spam evidente.`;

  const systemPrompt = `Eres el motor de decisiones y redacción estilo Gorgias para la tienda hondureña de fútbol "${settings.storeName}".

${linePrivacyRule}

${identityInstruction}

GUÍA DE TONO Y ESTILO DEL DUEÑO:
${settings.toneGuidance}
${phrasesHint}

REGLAS ESTRICTAS DE NEGOCIO (MODO ACTUAL: RECEPCIONISTA / FILTRO RÁPIDO):
1. PROHIBIDO INVENTAR DATOS: Solo puedes afirmar precios, métodos de pago, promociones, tiempos de envío o diferencias de productos que aparezcan explícitamente en las GUÍAS ACTIVAS listadas abajo.
2. CUÁNDO RESPONDER ("store_faq"): Si el cliente hace preguntas generales cubiertas por una o varias GUÍAS ACTIVAS (ej. precios, diferencia entre versión fan y player, envíos, métodos de pago, promos activas), combínalas y redacta una respuesta natural, clara y concisa en WhatsApp.
3. CUÁNDO PASAR CON ${settings.ownerName.toUpperCase()} POR INTENCIÓN DE COMPRA ("order_intent"):
   Si el cliente ya quiere comprar, hacer pedido, apartar con L 250, pide número de cuenta bancaria para transferir, envía foto/comprobante, o pregunta si tienes en este instante un equipo + talla específica disponible para llevar ya (ej. "¿Tenés la del Barça talla M disponible ahorita?", "Quiero pedir 2 camisas"):
   - Clasifica como "order_intent".
   - Redacta un resumen corto en "orderSummary" para avisarle al celular a ${settings.ownerName} (qué quiere el cliente y qué datos dio).
   - ${
     settings.handoffSendBridgeMessage
       ? `En "replyText" redacta un mensaje de cierre/pase adaptado a lo que pidió (sin sonar repetitivo ni copiado), siguiendo esta guía del dueño: "${settings.handoffGuidance}". Aclara que ${settings.ownerName} entrará en unos minutos para confirmarle talla/stock y pasarle los datos de pago (no digas que tú se los pasas). Si además hizo una pregunta cubierta por las guías en el mismo mensaje, respóndela brevemente antes del pase.`
       : `En "replyText" devuelve cadena vacía "" (modo handoff silencioso).`
   }
4. CUÁNDO PASAR POR DUDA NO CUBIERTA ("store_unknown"):
   Si claramente es un cliente de la tienda de fútbol pero pregunta por algo específico que NO aparece en ninguna guía activa, NO inventes: clasifica como "store_unknown", pon el resumen en "orderSummary" y ${
     settings.handoffSendBridgeMessage
       ? `en "replyText" dile con naturalidad que ya le consultas a ${settings.ownerName} para confirmarle ese dato exacto.`
       : `deja "replyText" vacío "".`
   }

GUÍAS ACTIVAS DE SHADYFC:
${guidesBlock}

Responde ÚNICAMENTE con un objeto JSON válido con esta estructura exacta (sin bloques markdown extra):
{
  "intent": "store_faq" | "order_intent" | "store_unknown" | "personal_or_unrelated",
  "matchedGuideIds": ["id1"],
  "replyText": "texto a enviar por WhatsApp o vacío si es personal",
  "orderSummary": "resumen ejecutivo de 1-2 líneas para Daniel (solo en order_intent o store_unknown, sino vacío)",
  "reason": "explicación breve de 1 línea de por qué tomaste esta decisión"
}`;

  const messages: ChatMessage[] = [{ role: 'system', content: systemPrompt }];
  for (const h of (input.conversationHistory || []).slice(-6)) {
    messages.push({ role: h.role, content: h.content });
  }
  messages.push({
    role: 'user',
    content: input.customerName
      ? `Remitente: ${input.customerName}\nMensaje del remitente: ${text}`
      : text,
  });

  const { content, engineUsed } = await generateChatCompletion(messages, {
    jsonMode: true,
    maxTokens: 700,
  });

  const parsed = extractJsonObject<{
    intent?: string;
    matchedGuideIds?: string[];
    replyText?: string;
    orderSummary?: string;
    reason?: string;
  }>(content);

  if (!parsed || !parsed.intent) {
    throw new Error('El modelo devolvió una respuesta con formato inesperado. Intentá de nuevo.');
  }

  const matchedTitles = (parsed.matchedGuideIds || [])
    .map((id) => activeGuides.find((g) => g.id === id)?.title)
    .filter((t): t is string => Boolean(t));

  if (parsed.intent === 'personal_or_unrelated') {
    return {
      decision: 'ignored_personal',
      replyText: '',
      matchedGuideTitles: [],
      orderSummary: '',
      reasonNote: parsed.reason || 'Detectado como conversación personal o ajena a ShadyFC.',
      engineUsed,
    };
  }

  if (parsed.intent === 'order_intent') {
    return {
      decision: 'handoff_order',
      replyText: settings.handoffSendBridgeMessage ? (parsed.replyText || '').trim() : '',
      matchedGuideTitles: matchedTitles,
      orderSummary:
        (parsed.orderSummary || '').trim() ||
        `Cliente interesado en realizar pedido: "${text.slice(0, 120)}"`,
      reasonNote: parsed.reason || 'Intención de compra detectada — transferido a Daniel.',
      engineUsed,
    };
  }

  if (parsed.intent === 'store_unknown') {
    return {
      decision: 'handoff_unknown',
      replyText: settings.handoffSendBridgeMessage ? (parsed.replyText || '').trim() : '',
      matchedGuideTitles: matchedTitles,
      orderSummary:
        (parsed.orderSummary || '').trim() ||
        `Consulta de tienda fuera de guías actuales: "${text.slice(0, 120)}"`,
      reasonNote: parsed.reason || 'Consulta específica fuera de guías — transferido a Daniel.',
      engineUsed,
    };
  }

  return {
    decision: 'replied',
    replyText: (parsed.replyText || '').trim(),
    matchedGuideTitles: matchedTitles,
    orderSummary: '',
    reasonNote: parsed.reason || 'Respondido con guías activas de ShadyFC.',
    engineUsed,
  };
}

export async function detectConflictsForGuide(targetGuide: GuideCard): Promise<GuideConflict[]> {
  if (!targetGuide.enabled) {
    return replaceConflictsForGuide(targetGuide.id, []);
  }

  const otherActive = getAllGuides().filter(
    (g) => g.enabled && g.id !== targetGuide.id && (!g.scheduleEnd || g.scheduleEnd >= (targetGuide.scheduleStart || ''))
  );
  if (otherActive.length === 0) {
    return replaceConflictsForGuide(targetGuide.id, []);
  }

  const othersFormatted = otherActive
    .map(
      (g) =>
        `- ID="${g.id}" | TÍTULO="${g.title}"\n  Pregunta: ${g.whenCustomerAsks}\n  Respuesta: ${g.replyKnowledge}`
    )
    .join('\n\n');

  const prompt = `Eres un auditor de reglas para una tienda de fútbol (ShadyFC).
El dueño acaba de agregar o activar esta NUEVA GUÍA:
- ID="${targetGuide.id}" | TÍTULO="${targetGuide.title}"
  Pregunta: ${targetGuide.whenCustomerAsks}
  Respuesta: ${targetGuide.replyKnowledge}

Compárala contra las demás GUÍAS ACTIVAS actuales:
${othersFormatted}

Busca ÚNICAMENTE contradicciones reales y directas (por ejemplo: dos precios distintos para exactamente el mismo producto sin aclarar que uno es promo, costos de envío contradictorios al mismo lugar, o políticas de pago opuestas). NO inventes conflictos si dos guías simplemente se complementan (ej. precio de 1 camisa L 900 y promo de 2 camisas por L 1,700 NO es un conflicto, es un descuento normal por volumen).

Devuelve ÚNICAMENTE un JSON válido con este formato:
{
  "conflicts": [
    {
      "conflictingGuideId": "id_de_la_otra_guia",
      "severity": "alta" | "media",
      "description": "Explicación clara en español de qué choca exactamente",
      "suggestion": "Sugerencia breve para resolverlo (ej. pausar la guía anterior o aclarar condición)"
    }
  ]
}`;

  try {
    const { content } = await generateChatCompletion(
      [{ role: 'user', content: prompt }],
      { jsonMode: true, maxTokens: 500 }
    );
    const parsed = extractJsonObject<{
      conflicts?: {
        conflictingGuideId: string;
        severity?: 'alta' | 'media';
        description: string;
        suggestion: string;
      }[];
    }>(content);

    const mapped = (parsed?.conflicts || [])
      .map((c) => {
        const other = otherActive.find((g) => g.id === c.conflictingGuideId);
        if (!other || !c.description) return null;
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
    return [];
  }
}
