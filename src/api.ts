export type AiMode = 'local' | 'cloud';
export type CloudProvider = 'anthropic' | 'gemini' | 'openai';
export type LineSharingMode = 'shared_personal' | 'dedicated_store';
export type TransparencyMode = 'team_member' | 'ai_assistant';
export type GameDetectorAction = 'pause_bot' | 'switch_to_cloud';
export type GuideCategory = 'productos' | 'precios' | 'envios' | 'pagos' | 'promos' | 'otro';

export interface AppSettings {
  botEnabled: boolean;
  practiceMode: boolean;
  agentRoleMode: 'front_desk' | 'sales_assistant';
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
  preventSleepEnabled: boolean;
  gameDetectorEnabled: boolean;
  gameDetectorAction: GameDetectorAction;
  customGameExecutables: string[];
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
  sessionResumeHours: number;
  transparencyMode: TransparencyMode;
  teamModePrompt: string;
  aiIntroTemplate: string;
  toneGuidance: string;
  signaturePhrases: string[];
  handoffSendBridgeMessage: boolean;
  handoffGuidance: string;
  uiTheme?: 'dark' | 'light';
  ownerPersonalWhatsapp: string;
  directWhatsappAlertEnabled: boolean;
  whatsappAlertGroupId: string;
  whatsappAlertGroupName: string;
  markChatUnreadOnHandoff: boolean;
  ntfyEnabled: boolean;
  ntfyServerUrl: string;
  ntfyTopic: string;
  updateRepoUrl: string;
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

export interface ChatSession {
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

export type SelfTestFix =
  | { label: string; type: 'navigate'; tab: 'guides' | 'whatsapp' | 'persona' }
  | { label: string; type: 'request'; method: 'POST' | 'PUT'; url: string; body?: Record<string, unknown> };

export interface SelfTestItem {
  id: string;
  group: 'conexion' | 'respuestas' | 'avisos' | 'sistema';
  label: string;
  status: 'ok' | 'warn' | 'fail';
  detail: string;
  fix?: SelfTestFix;
}

export interface UnifiedStatus {
  appVersion?: string;
  configuredRepo?: string;
  updatesSigned?: boolean;
  settings: AppSettings;
  ai: {
    activeMode: AiMode;
    effectiveMode: AiMode | 'paused_gaming' | 'unavailable';
    pausedByGame: string | null;
    local: {
      binaryInstalled: boolean;
      detectedGpu: string;
      availableModels: { name: string; sizeGb: number }[];
      selectedModel: string;
      serverRunning: boolean;
      vramReleased: boolean;
      healthy: boolean;
      message: string;
      lastLog: string;
    };
    cloud: {
      provider: CloudProvider;
      hasKey: boolean;
      healthy: boolean;
      validatedAt: string | null;
      message: string;
    };
  };
  whatsapp: {
    state: 'disconnected' | 'connecting' | 'qr_ready' | 'connected';
    qrDataUrl: string | null;
    connectedPhone: string;
    connectedName: string;
    hasSavedSession: boolean;
    lastError: string;
  };
  alerts: AlertChannelsStatus;
  ntfyTopicIsPublic: boolean;
  windows: {
    autoStartSupported: boolean;
    autoStartEnabled: boolean;
    preventSleepActive: boolean;
    gameDetectorEnabled: boolean;
    detectedGame: string | null;
    lastScanAt: string | null;
  };
  guidesSummary: {
    total: number;
    active: number;
    maxActive: number;
    conflictsCount: number;
    examplesActive: number;
    examplesTotal: number;
  };
}

export async function apiRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  let data: any = null;
  try {
    data = await res.json();
  } catch {
    data = null;
  }
  if (!res.ok || data === null) {
    throw new Error(data?.error || data?.message || `Error HTTP ${res.status}`);
  }
  return data as T;
}
