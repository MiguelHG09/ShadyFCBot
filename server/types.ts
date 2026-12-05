export type AiMode = 'local' | 'cloud';
export type CloudProvider = 'anthropic' | 'gemini' | 'openai';
export type AgentRoleMode = 'front_desk' | 'sales_assistant';
export type LineSharingMode = 'shared_personal' | 'dedicated_store';
export type TransparencyMode = 'team_member' | 'ai_assistant';
export type GameDetectorAction = 'pause_bot' | 'switch_to_cloud';
export type GuideCategory = 'productos' | 'precios' | 'envios' | 'pagos' | 'promos' | 'otro';

export interface AppSettings {
  botEnabled: boolean;
  /** Modo práctica: el bot NO le contesta a los clientes; manda su sugerencia a tus alertas. */
  practiceMode: boolean;
  agentRoleMode: AgentRoleMode;

  // Motor IA Híbrido
  aiMode: AiMode;
  localModelFile: string;
  localServerPort: number;
  cloudProvider: CloudProvider;
  anthropicApiKey: string;
  anthropicModel: string;
  geminiApiKey: string;
  geminiModel: string;
  openaiApiKey: string;
  openaiModel: string;

  // Windows Inteligente (Gaming + Anti-Hibernación)
  preventSleepEnabled: boolean;
  gameDetectorEnabled: boolean;
  gameDetectorAction: GameDetectorAction;
  customGameExecutables: string[];

  // Escudo Privacidad Personal vs Tienda & wa.me
  lineSharingMode: LineSharingMode;
  ownerName: string;
  storeName: string;
  storePhone: string;
  waMePrefillText: string;
  ignoreSavedContacts: boolean;
  ignorePreexistingChats: boolean;
  silenceOnBareGreeting: boolean;
  debounceSeconds: number;
  maxAutoRepliesPerChat: number;
  /** Horas sin actividad del bot/Daniel tras las que un chat en pausa (handoff o control manual) vuelve al bot. 0 = nunca. */
  sessionResumeHours: number;

  // Estilo Gorgias: Identidad, Tono y Handoff
  transparencyMode: TransparencyMode;
  teamModePrompt: string;
  aiIntroTemplate: string;
  toneGuidance: string;
  signaturePhrases: string[];
  handoffSendBridgeMessage: boolean;
  handoffGuidance: string;
  uiTheme?: 'dark' | 'light';

  // Notificaciones (WhatsApp Personal directo + Grupo Privado + ntfy)
  ownerPersonalWhatsapp: string;
  directWhatsappAlertEnabled: boolean;
  whatsappAlertGroupId: string;
  whatsappAlertGroupName: string;
  markChatUnreadOnHandoff: boolean;
  ntfyEnabled: boolean;
  ntfyServerUrl: string;
  ntfyTopic: string;

  // Actualizaciones remotas (GitHub repo ej: "usuario/shadyfc-chatbot")
  updateRepoUrl: string;
  /** Clave de solo lectura de GitHub, solo si el repositorio es privado. */
  updateAccessToken: string;
}

export interface GuideCard {
  id: string;
  title: string;
  category: GuideCategory;
  whenCustomerAsks: string;
  replyKnowledge: string;
  isSeasonalPromo: boolean;
  scheduleStart: string;
  scheduleEnd: string;
  enabled: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;
  /** Guia de ejemplo que trae la app (datos inventados). Deja de serlo cuando Daniel la edita. */
  isExample: boolean;
}

export interface GuideConflict {
  id: string;
  guideAId: string;
  guideATitle: string;
  guideBId: string;
  guideBTitle: string;
  severity: 'alta' | 'media';
  description: string;
  suggestion: string;
  dismissed: boolean;
  detectedAt: string;
}

export interface ProtectedContact {
  jidOrPhone: string;
  label: string;
  reason: 'manual' | 'preexisting' | 'owner_initiated';
  createdAt: string;
}

export interface ActivityLogItem {
  id: number;
  timestamp: string;
  chatId: string;
  customerLabel: string;
  incomingText: string;
  decision:
    | 'replied'
    | 'handoff_order'
    | 'handoff_unknown'
    | 'ignored_personal'
    | 'ignored_ambiguous'
    | 'ignored_takeover'
    | 'ignored_media'
    | 'handoff_media'
    | 'practice'
    | 'failed';
  matchedGuides: string[];
  outgoingText: string;
  engineUsed: string;
  reasonNote: string;
}
