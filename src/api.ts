export type AiMode = 'local' | 'cloud';
export type CloudProvider = 'anthropic' | 'gemini' | 'openai';
export type LineSharingMode = 'shared_personal' | 'dedicated_store';
export type TransparencyMode = 'team_member' | 'ai_assistant';
export type GameDetectorAction = 'pause_bot' | 'switch_to_cloud';
export type GuideCategory = 'productos' | 'precios' | 'envios' | 'pagos' | 'promos' | 'otro';

export interface AppSettings {
  botEnabled: boolean;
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

export interface UnifiedStatus {
  appVersion?: string;
  configuredRepo?: string;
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
  windows: {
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
  };
}

export async function apiRequest<T>(url: string, options?: RequestInit): Promise<T> {
  const res = await fetch(url, {
    headers: { 'Content-Type': 'application/json' },
    ...options,
  });
  const data = await res.json();
  if (!res.ok) {
    throw new Error(data?.error || data?.message || `Error HTTP ${res.status}`);
  }
  return data as T;
}
