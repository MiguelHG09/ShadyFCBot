export type AiMode = 'local' | 'cloud';
export type CloudProvider = 'anthropic' | 'gemini' | 'openai';
export type AgentRoleMode = 'front_desk' | 'sales_assistant';
export type LineSharingMode = 'shared_personal' | 'dedicated_store';
export type TransparencyMode = 'team_member' | 'ai_assistant';
export type GameDetectorAction = 'pause_bot' | 'switch_to_cloud';
export type GuideCategory = 'productos' | 'precios' | 'envios' | 'pagos' | 'promos' | 'otro';

export interface AppSettings {
  botEnabled: boolean;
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
    | 'ignored_takeover';
  matchedGuides: string[];
  outgoingText: string;
  engineUsed: string;
  reasonNote: string;
}
