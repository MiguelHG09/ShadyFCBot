import React, { useState } from 'react';
import {
  Activity,
  CheckCircle2,
  DownloadCloud,
  ExternalLink,
  FlaskConical,
  FolderUp,
  Gamepad2,
  KeyRound,
  MessagesSquare,
  Power,
  RefreshCw,
  TriangleAlert,
  Wrench,
  Zap,
} from 'lucide-react';
import {
  apiRequest,
  type ActivityLogItem,
  type AppSettings,
  type ChatSession,
  type CloudProvider,
  type SelfTestItem,
  type UnifiedStatus,
} from '../api';


const SESSION_STATUS_LABEL: Record<ChatSession['status'], { label: string; cls: string }> = {
  bot_active: { label: 'Lo atiende el bot', cls: 'tag tag-ok' },
  handoff_pending: { label: 'Esperando tu respuesta', cls: 'tag tag-promo' },
  owner_takeover: { label: 'Lo atendés vos', cls: 'tag tag-cobalt' },
  ignored: { label: 'Personal (el bot no contesta)', cls: 'tag' },
};

const STATUS_ORDER: Record<ChatSession['status'], number> = {
  handoff_pending: 0,
  owner_takeover: 1,
  bot_active: 2,
  ignored: 3,
};

export type NavTab = 'dashboard' | 'guides' | 'persona' | 'whatsapp' | 'simulator' | 'health' | 'settings';

const scrollToId = (id: string) => document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

const MODEL_FIELD: Record<CloudProvider, 'anthropicModel' | 'geminiModel' | 'openaiModel'> = {
  anthropic: 'anthropicModel',
  gemini: 'geminiModel',
  openai: 'openaiModel',
};

const MODEL_PLACEHOLDER: Record<CloudProvider, string> = {
  anthropic: 'claude-haiku-5-5',
  gemini: 'gemini-2.5-flash',
  openai: 'gpt-4o-mini',
};

const formatDateTime = (iso: string) =>
  new Date(iso).toLocaleString('es-HN', {
    day: '2-digit',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
  });

interface Props {
  section: 'home' | 'settings';
  todayStats?: { replied: number; passed: number; total: number };
  status: UnifiedStatus;
  logs: ActivityLogItem[];
  sessions: ChatSession[];
  health: SelfTestItem[] | null;
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  onRefreshAll: (validate?: boolean) => Promise<void>;
  onNavigate: (tab: NavTab) => void;
  showNotice: (type: 'ok' | 'error', text: string) => void;
}

export const DashboardView: React.FC<Props> = ({
  section,
  todayStats,
  status,
  logs,
  sessions,
  health,
  onUpdateSettings,
  onRefreshAll,
  onNavigate,
  showNotice,
}) => {
  const { settings, ai, whatsapp, windows, guidesSummary } = status;
  const [validating, setValidating] = useState(false);
  const [updatingApp, setUpdatingApp] = useState(false);
  const [repoDraft, setRepoDraft] = useState(
    settings.updateRepoUrl || status.configuredRepo || ''
  );
  const [newExe, setNewExe] = useState('');
  const [resettingChat, setResettingChat] = useState<string | null>(null);
  const [tokenDraft, setTokenDraft] = useState('');
  const [showAllLogs, setShowAllLogs] = useState(false);

  const handleExportBackup = async () => {
    try {
      const data = await apiRequest<Record<string, unknown>>('/api/system/export-backup');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `respaldo-shadyfc-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      showNotice('ok', 'Respaldo descargado (sin claves de API: esas se ingresan a mano).');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'No se pudo descargar el respaldo');
    }
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (
      !window.confirm(
        'Esto reemplaza TODAS las guías y ajustes actuales por los del respaldo (antes se guarda una copia automática). ¿Continuar?'
      )
    ) {
      e.target.value = '';
      return;
    }
    try {
      const text = await file.text();
      await apiRequest('/api/system/import-backup', { method: 'POST', body: text });
      await onRefreshAll(false);
      showNotice('ok', 'Guías, tono y ajustes restaurados.');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Archivo inválido');
    } finally {
      e.target.value = '';
    }
  };

  const handleAutoStart = async (enabled: boolean) => {
    try {
      await apiRequest('/api/windows/autostart', { method: 'PUT', body: JSON.stringify({ enabled }) });
      await onRefreshAll(false);
      showNotice('ok', enabled ? 'ShadyFC se va a abrir solo al encender la PC.' : 'Inicio automático desactivado.');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'No se pudo cambiar el inicio automático');
    }
  };

  const handleSaveToken = async (value: string) => {
    await onUpdateSettings({ updateAccessToken: value.trim() });
    setTokenDraft('');
    showNotice('ok', value.trim() ? 'Clave de actualizaciones guardada.' : 'Clave de actualizaciones quitada.');
  };
  const [apiDraft, setApiDraft] = useState({
    cloudProvider: settings.cloudProvider,
    anthropicApiKey: settings.anthropicApiKey,
    geminiApiKey: settings.geminiApiKey,
    openaiApiKey: settings.openaiApiKey,
    anthropicModel: settings.anthropicModel,
    geminiModel: settings.geminiModel,
    openaiModel: settings.openaiModel,
  });
  const selectedModelInfo = ai.local.availableModels.find((m) => m.name === ai.local.selectedModel);
  const modelField = MODEL_FIELD[apiDraft.cloudProvider];
  const problems = (health || []).filter((i) => i.status !== 'ok');

  const handleResetChat = async (chat: ChatSession) => {
    setResettingChat(chat.chatId);
    try {
      await apiRequest(`/api/sessions/${encodeURIComponent(chat.chatId)}/reset`, { method: 'POST' });
      await onRefreshAll(false);
      showNotice('ok', `El bot vuelve a atender a ${chat.customerName || '+' + chat.customerPhone}.`);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'No se pudo reactivar el chat');
    } finally {
      setResettingChat(null);
    }
  };

  const handleValidateConnections = async (target: 'both' | 'local' | 'cloud' = 'both') => {
    setValidating(true);
    try {
      const res = await apiRequest<{ ok: boolean; message: string }>('/api/ai/validate', {
        method: 'POST',
        body: JSON.stringify({ target }),
      });
      await onRefreshAll(false);
      showNotice(res.ok ? 'ok' : 'error', res.message);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Error validando motor');
    } finally {
      setValidating(false);
    }
  };

  const handleSaveApiConfig = async () => {
    await onUpdateSettings({
      cloudProvider: apiDraft.cloudProvider,
      anthropicApiKey: apiDraft.anthropicApiKey.trim(),
      geminiApiKey: apiDraft.geminiApiKey.trim(),
      openaiApiKey: apiDraft.openaiApiKey.trim(),
      anthropicModel: apiDraft.anthropicModel.trim() || MODEL_PLACEHOLDER.anthropic,
      geminiModel: apiDraft.geminiModel.trim() || MODEL_PLACEHOLDER.gemini,
      openaiModel: apiDraft.openaiModel.trim() || MODEL_PLACEHOLDER.openai,
    });
    await handleValidateConnections('cloud');
  };

  const addCustomGameExe = async () => {
    const clean = newExe.trim();
    if (!clean) return;
    const formatted = clean.toLowerCase().endsWith('.exe') ? clean : `${clean}.exe`;
    if (settings.customGameExecutables.includes(formatted)) {
      setNewExe('');
      return;
    }
    await onUpdateSettings({
      customGameExecutables: [...settings.customGameExecutables, formatted],
    });
    setNewExe('');
  };

  const removeCustomGameExe = async (exe: string) => {
    await onUpdateSettings({
      customGameExecutables: settings.customGameExecutables.filter((x) => x !== exe),
    });
  };

  const handleOnlineUpdate = async () => {
    if (!repoDraft.trim()) {
      showNotice('error', 'Falta configurar de dónde bajar las actualizaciones (Opciones técnicas).');
      return;
    }
    setUpdatingApp(true);
    try {
      // Verificar primero: reinstalar la misma version reinicia el servidor y corta WhatsApp sin motivo
      const check = await apiRequest<{ hasUpdate: boolean; remoteVersion: string | null; message: string }>(
        `/api/system/check-update?repo=${encodeURIComponent(repoDraft.trim())}`
      );
      if (!check.hasUpdate) {
        showNotice(check.remoteVersion ? 'ok' : 'error', check.message);
        setUpdatingApp(false);
        return;
      }
      const res = await apiRequest<{ message: string }>('/api/system/update-online', {
        method: 'POST',
        body: JSON.stringify({ repoUrl: repoDraft.trim() }),
      });
      showNotice('ok', res.message);
      setTimeout(() => window.location.reload(), 3800);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Error al actualizar');
      setUpdatingApp(false);
    }
  };

  const handleZipFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUpdatingApp(true);
    try {
      const base64Zip = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(String(reader.result || ''));
        reader.onerror = () => reject(new Error('No se pudo leer el archivo .zip'));
        reader.readAsDataURL(file);
      });
      const post = async (allowUnsigned: boolean) => {
        const r = await fetch('/api/system/update-zip', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ base64Zip, allowUnsigned }),
        });
        const data = (await r.json().catch(() => ({}))) as { message?: string; error?: string; needsConfirmation?: boolean };
        return { ok: r.ok, data };
      };
      let res = await post(false);
      if (
        !res.ok &&
        res.data.needsConfirmation &&
        window.confirm('Este paquete no trae la firma de Miguel. Instalalo solo si él te lo mandó directamente. ¿Instalar igual?')
      ) {
        res = await post(true);
      }
      if (!res.ok) throw new Error(res.data.error || 'Error aplicando .zip');
      showNotice('ok', res.data.message || 'Actualización instalada.');
      setTimeout(() => window.location.reload(), 3800);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Error aplicando .zip');
      setUpdatingApp(false);
    } finally {
      e.target.value = '';
    }
  };

  const renderDecisionTag = (d: ActivityLogItem['decision']) => {
    switch (d) {
      case 'replied':
        return <span className="tag tag-cobalt">Respondió</span>;
      case 'handoff_order':
        return <span className="tag tag-promo">Pedido · te avisó</span>;
      case 'handoff_unknown':
        return <span className="tag tag-warn">Duda · te la pasó</span>;
      case 'ignored_personal':
        return <span className="tag tag-ok">Personal · no contestó</span>;
      case 'ignored_ambiguous':
        return <span className="tag">Saludo · esperó más contexto</span>;
      case 'failed':
        return <span className="tag tag-warn">No pudo responder · te avisó</span>;
      case 'handoff_media':
        return <span className="tag tag-promo">Audio/foto · te lo pasó</span>;
      case 'ignored_media':
        return <span className="tag">Audio/foto · no contestó</span>;
      case 'practice':
        return <span className="tag tag-cobalt">Práctica · sugerencia</span>;
      default:
        return <span className="tag">Lo atendías vos</span>;
    }
  };

  const emptyBox = (text: React.ReactNode) => (
    <div className="empty-box">{text}</div>
  );

  // ---------------------------------------------------------------------------
  // INICIO: lo que se mira todos los días
  // ---------------------------------------------------------------------------
  if (section === 'home') {
    const today = todayStats || { replied: 0, passed: 0, total: 0 };
    const waitingCount = sessions.filter((s) => s.status === 'handoff_pending').length;
    const aiItem = (health || []).find((i) => i.id === 'ai');
    const aiReady = aiItem ? aiItem.status !== 'fail' : ai.local.healthy || ai.cloud.healthy;
    const sortedSessions = [...sessions].sort(
      (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status] || b.updatedAt.localeCompare(a.updatedAt)
    );

    type Hero = {
      tone: 'ok' | 'warn' | 'off' | 'info';
      title: string;
      text: string;
      action?: { label: string; onClick: () => void };
    };
    const hero: Hero = !settings.botEnabled
      ? {
          tone: 'off',
          title: 'El bot está apagado',
          text: 'No le contesta a nadie. Cuando quieras que vuelva a atender, encendelo.',
          action: { label: 'Encender el bot', onClick: () => void onUpdateSettings({ botEnabled: true }) },
        }
      : whatsapp.state !== 'connected'
      ? {
          tone: 'warn',
          title: 'Falta conectar WhatsApp',
          text: 'El bot no puede leer ni contestar mensajes hasta que conectes el celular de la tienda.',
          action: { label: 'Conectar WhatsApp', onClick: () => onNavigate('whatsapp') },
        }
      : ai.pausedByGame
      ? {
          tone: 'info',
          title: 'El bot está en pausa mientras jugás',
          text: `Detectamos ${ai.pausedByGame}. Vuelve a atender solo cuando cerrés el juego.`,
        }
      : !aiReady
      ? {
          tone: 'warn',
          title: 'El bot todavía no puede pensar respuestas',
          text: 'La inteligencia artificial no está lista. Si en un par de minutos sigue así, revisalo.',
          action: { label: 'Ver qué pasa', onClick: () => onNavigate('health') },
        }
      : settings.practiceMode
      ? {
          tone: 'info',
          title: 'Modo práctica: el bot no le escribe a los clientes',
          text: 'Te manda a tus alertas lo que respondería. Cuando estés conforme, apagá "Modo práctica" a la izquierda.',
        }
      : {
          tone: 'ok',
          title: 'El bot está atendiendo tu WhatsApp',
          text: `Conectado a +${whatsapp.connectedPhone}. Si algo no lo sabe o alguien quiere comprar, te avisa.`,
        };

    return (
      <>
        <div className={`home-hero tone-${hero.tone}`}>
          <div className="home-hero-main">
            <span className="home-hero-icon">
              {hero.tone === 'ok' ? <CheckCircle2 size={22} /> : hero.tone === 'off' ? <Power size={22} /> : <TriangleAlert size={22} />}
            </span>
            <div>
              <div className="home-hero-title">{hero.title}</div>
              <div className="home-hero-text">{hero.text}</div>
            </div>
          </div>
          <div className="home-hero-actions">
            {problems.length > 0 && (
              <button className="btn btn-sm" onClick={() => onNavigate('health')}>
                {problems.length === 1 ? '1 cosa para revisar' : `${problems.length} cosas para revisar`}
              </button>
            )}
            {hero.action && (
              <button className="btn btn-primary" onClick={hero.action.onClick}>
                {hero.action.label}
              </button>
            )}
          </div>
        </div>

        <div className="home-stats">
          <button className={`home-stat ${waitingCount > 0 ? 'attention' : ''}`} onClick={() => scrollToId('home-chats')}>
            <span className="home-stat-value">{waitingCount}</span>
            <span className="home-stat-label">{waitingCount === 1 ? 'chat espera tu respuesta' : 'chats esperan tu respuesta'}</span>
          </button>
          <button className="home-stat" onClick={() => scrollToId('home-activity')}>
            <span className="home-stat-value">{today.replied}</span>
            <span className="home-stat-label">respuestas del bot hoy</span>
          </button>
          <button className="home-stat" onClick={() => scrollToId('home-activity')}>
            <span className="home-stat-value">{today.passed}</span>
            <span className="home-stat-label">{today.passed === 1 ? 'chat te pasó hoy' : 'chats te pasó hoy'}</span>
          </button>
          <button className={`home-stat ${guidesSummary.active === 0 ? 'attention' : ''}`} onClick={() => onNavigate('guides')}>
            <span className="home-stat-value">{guidesSummary.active}</span>
            <span className="home-stat-label">
              {guidesSummary.active === 0 ? 'guías activas · cargá tus datos' : guidesSummary.active === 1 ? 'guía activa' : 'guías activas'}
            </span>
          </button>
        </div>

        <div className="card" id="home-chats">
          <div className="card-header">
            <div className="card-title">
              <MessagesSquare size={17} color="#219653" />
              Chats
            </div>
            <span className={`tag ${waitingCount > 0 ? 'tag-promo' : ''}`}>
              {waitingCount} esperando tu respuesta
            </span>
          </div>
          <p className="card-hint">
            Cuando el bot te pasa un chat, se queda callado en ese chat para que lo atendás vos.
            {settings.sessionResumeHours > 0
              ? ` Vuelve a atenderlo solo después de ${settings.sessionResumeHours} h sin mensajes, o antes si tocás "Devolver al bot".`
              : ' Vuelve a atenderlo cuando tocás "Devolver al bot".'}
          </p>
          {sortedSessions.length === 0 ? (
            emptyBox('Todavía no hay chats. Cuando un cliente escriba, lo vas a ver aquí.')
          ) : (
            <div style={{ overflowX: 'auto' }}>
              <table className="log-table">
                <thead>
                  <tr>
                    <th>Cliente</th>
                    <th>Estado</th>
                    <th>De qué se trata</th>
                    <th>Último mensaje</th>
                    <th></th>
                  </tr>
                </thead>
                <tbody>
                  {sortedSessions.map((chat) => {
                    const st = SESSION_STATUS_LABEL[chat.status] || SESSION_STATUS_LABEL.bot_active;
                    return (
                      <tr key={chat.chatId} className={chat.status === 'handoff_pending' ? 'row-attention' : ''}>
                        <td>
                          <strong>{chat.customerName || (chat.customerPhone ? `+${chat.customerPhone}` : 'Contacto')}</strong>
                          {chat.customerPhone && chat.customerName && (
                            <div style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>+{chat.customerPhone}</div>
                          )}
                        </td>
                        <td>
                          <span className={st.cls}>{st.label}</span>
                        </td>
                        <td style={{ color: 'var(--text-secondary)', maxWidth: 320 }}>{chat.lastSummary || '—'}</td>
                        <td style={{ whiteSpace: 'nowrap', fontSize: '0.78rem' }}>{formatDateTime(chat.updatedAt)}</td>
                        <td>
                          <div style={{ display: 'flex', gap: 6, justifyContent: 'flex-end', flexWrap: 'wrap' }}>
                            {chat.customerPhone && (
                              <a
                                className="btn btn-sm"
                                href={`https://wa.me/${chat.customerPhone}`}
                                target="_blank"
                                rel="noreferrer"
                                style={{ textDecoration: 'none' }}
                                title="Abre este chat en WhatsApp"
                              >
                                <ExternalLink size={13} />
                                Abrir chat
                              </a>
                            )}
                            {chat.status !== 'bot_active' && (
                              <button
                                className="btn btn-sm"
                                disabled={resettingChat === chat.chatId}
                                onClick={() => handleResetChat(chat)}
                                title="El bot vuelve a contestar en este chat desde el próximo mensaje"
                              >
                                {resettingChat === chat.chatId ? 'Devolviendo...' : 'Devolver al bot'}
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="card" id="home-activity">
          <div className="card-header">
            <div className="card-title">
              <Activity size={17} color="#3b7ff0" />
              Lo último que pasó
            </div>
            <button className="btn btn-sm" onClick={() => onNavigate('simulator')} title="Chateá con el bot como si fueras un cliente">
              <FlaskConical size={14} />
              Probar el bot
            </button>
          </div>

          {logs.length === 0 ? (
            emptyBox(
              <>
                Todavía no llegaron mensajes. Podés{' '}
                <span className="link-like" onClick={() => onNavigate('simulator')}>
                  probar el bot
                </span>{' '}
                escribiéndole como si fueras un cliente.
              </>
            )
          ) : (
            <>
              <div style={{ overflowX: 'auto' }}>
                <table className="log-table">
                  <thead>
                    <tr>
                      <th>Hora</th>
                      <th>Cliente</th>
                      <th>Escribió</th>
                      <th>Qué hizo el bot</th>
                      <th>Respuesta o motivo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {logs.slice(0, showAllLogs ? 60 : 12).map((item) => (
                      <tr key={item.id}>
                        <td style={{ whiteSpace: 'nowrap', fontSize: '0.78rem' }}>{formatDateTime(item.timestamp)}</td>
                        <td>
                          <strong>{item.customerLabel}</strong>
                        </td>
                        <td style={{ maxWidth: 280 }}>{item.incomingText}</td>
                        <td>{renderDecisionTag(item.decision)}</td>
                        <td style={{ color: 'var(--text-secondary)' }}>{item.outgoingText || item.reasonNote}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {logs.length > 12 && (
                <div style={{ display: 'flex', justifyContent: 'center', marginTop: 10 }}>
                  <button className="btn btn-sm" onClick={() => setShowAllLogs(!showAllLogs)}>
                    {showAllLogs ? 'Ver menos' : `Ver más (${logs.length - 12})`}
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </>
    );
  }

  // ---------------------------------------------------------------------------
  // AJUSTES: lo que se configura una vez
  // ---------------------------------------------------------------------------
  return (
    <>
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Power size={17} color="#219653" />
              Encendido y computadora
            </div>
          </div>

          {windows.autoStartSupported && (
            <div className="toggle-row">
              <span className="toggle-row-title">
                Abrir ShadyFC solo al prender la PC
                <span className="toggle-row-hint">Así, si Windows se reinicia por una actualización, el bot vuelve solo.</span>
              </span>
              <label className="switch switch-green">
                <input
                  type="checkbox"
                  checked={windows.autoStartEnabled}
                  onChange={(e) => handleAutoStart(e.target.checked)}
                />
                <span className="switch-track" />
              </label>
            </div>
          )}

          <div className="toggle-row">
            <span className="toggle-row-title">
              No dejar que la PC se duerma
              <span className="toggle-row-hint">Podés apagar la pantalla o bloquear con Win+L: el bot sigue atendiendo.</span>
            </span>
            <label className="switch switch-green">
              <input
                type="checkbox"
                checked={settings.preventSleepEnabled}
                onChange={(e) => onUpdateSettings({ preventSleepEnabled: e.target.checked })}
              />
              <span className="switch-track" />
            </label>
          </div>

          <div className="toggle-row">
            <span className="toggle-row-title">
              Pausar el bot cuando abrís un juego{windows.detectedGame ? ` (ahora: ${windows.detectedGame})` : ''}
              <span className="toggle-row-hint">Libera la tarjeta gráfica para que el juego vaya fluido. El bot vuelve solo al cerrarlo.</span>
            </span>
            <label className="switch switch-green">
              <input
                type="checkbox"
                checked={settings.gameDetectorEnabled}
                onChange={(e) => onUpdateSettings({ gameDetectorEnabled: e.target.checked })}
              />
              <span className="switch-track" />
            </label>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <DownloadCloud size={17} color="#3b7ff0" />
              Versión y respaldo
            </div>
            <span className="tag">v{status.appVersion || '1.1.0'}</span>
          </div>

          <div className="settings-row">
            <div>
              <div className="settings-row-title">Actualizaciones</div>
              <div className="settings-row-hint">
                {status.updatesSigned
                  ? 'Solo se instalan versiones firmadas por Miguel. Tus guías y ajustes no se tocan.'
                  : 'Tus guías y ajustes no se tocan al actualizar.'}
              </div>
            </div>
            <button className="btn btn-primary btn-sm" disabled={updatingApp} onClick={handleOnlineUpdate}>
              <DownloadCloud size={14} />
              {updatingApp ? 'Buscando...' : 'Buscar actualización'}
            </button>
          </div>

          <div className="settings-row">
            <div>
              <div className="settings-row-title">Respaldo</div>
              <div className="settings-row-hint">
                Guarda tus guías, tono y ajustes en un archivo. Las claves de API no se incluyen.
              </div>
            </div>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', justifyContent: 'flex-end' }}>
              <button className="btn btn-sm" onClick={handleExportBackup}>
                Descargar respaldo
              </button>
              <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
                Restaurar respaldo
                <input type="file" accept=".json" style={{ display: 'none' }} onChange={handleImportBackup} />
              </label>
            </div>
          </div>
        </div>
      </div>

      <details className="card advanced-panel">
        <summary>
          <span className="card-title" style={{ display: 'inline-flex' }}>
            <Wrench size={17} color="#cfa032" />
            Opciones técnicas
          </span>
          <span className="advanced-panel-hint">Normalmente no hace falta tocar nada de esto.</span>
        </summary>

        <div className="grid-2" style={{ marginTop: 16 }}>
          <div className="card card-inset">
            <div className="card-header">
              <div className="card-title">
                <Zap size={17} color="#3b7ff0" />
                Inteligencia artificial
              </div>
              <div className="segmented">
                <button
                  className={settings.aiMode === 'local' ? 'active' : ''}
                  onClick={() => onUpdateSettings({ aiMode: 'local' })}
                >
                  En esta PC
                </button>
                <button
                  className={settings.aiMode === 'cloud' ? 'active' : ''}
                  onClick={() => onUpdateSettings({ aiMode: 'cloud' })}
                >
                  En la nube (API)
                </button>
              </div>
            </div>

            <div className="info-box">
              <strong>{ai.local.detectedGpu}</strong>
              <br />
              {ai.local.availableModels.length > 0
                ? `Modelo: ${ai.local.selectedModel} (${selectedModelInfo?.sizeGb ?? '?'} GB)`
                : 'Falta el archivo del modelo (.gguf) en la carpeta models.'}
            </div>

            {ai.local.availableModels.length > 1 && (
              <div className="field">
                <label>Modelo de esta PC</label>
                <select
                  className="select"
                  value={ai.local.selectedModel}
                  onChange={(e) => onUpdateSettings({ localModelFile: e.target.value })}
                >
                  {ai.local.availableModels.map((m) => (
                    <option key={m.name} value={m.name}>
                      {m.name} ({m.sizeGb} GB)
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 14, marginTop: 4 }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: '0.84rem', fontWeight: 700, marginBottom: 10 }}>
                <KeyRound size={15} />
                Clave de API (opcional)
              </div>

              <div className="grid-2">
                <div className="field">
                  <label>Proveedor</label>
                  <select
                    className="select"
                    value={apiDraft.cloudProvider}
                    onChange={(e) => setApiDraft({ ...apiDraft, cloudProvider: e.target.value as CloudProvider })}
                  >
                    <option value="anthropic">Claude (Anthropic)</option>
                    <option value="gemini">Google Gemini</option>
                    <option value="openai">OpenAI (GPT)</option>
                  </select>
                </div>

                <div className="field">
                  <label>Clave</label>
                  {apiDraft.cloudProvider === 'anthropic' && (
                    <input
                      type="password"
                      className="input mono-input"
                      placeholder="sk-ant-..."
                      value={apiDraft.anthropicApiKey}
                      onChange={(e) => setApiDraft({ ...apiDraft, anthropicApiKey: e.target.value })}
                    />
                  )}
                  {apiDraft.cloudProvider === 'gemini' && (
                    <input
                      type="password"
                      className="input mono-input"
                      placeholder="AIzaSy..."
                      value={apiDraft.geminiApiKey}
                      onChange={(e) => setApiDraft({ ...apiDraft, geminiApiKey: e.target.value })}
                    />
                  )}
                  {apiDraft.cloudProvider === 'openai' && (
                    <input
                      type="password"
                      className="input mono-input"
                      placeholder="sk-proj-..."
                      value={apiDraft.openaiApiKey}
                      onChange={(e) => setApiDraft({ ...apiDraft, openaiApiKey: e.target.value })}
                    />
                  )}
                </div>
              </div>

              <div className="field">
                <label>Modelo del proveedor</label>
                <input
                  className="input mono-input"
                  placeholder={MODEL_PLACEHOLDER[apiDraft.cloudProvider]}
                  value={apiDraft[modelField]}
                  onChange={(e) => setApiDraft({ ...apiDraft, [modelField]: e.target.value })}
                />
                <div className="field-hint">Si el proveedor retira un modelo, cambiá el nombre aquí sin esperar una actualización.</div>
              </div>

              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginTop: 6, flexWrap: 'wrap' }}>
                <button className="btn btn-sm" disabled={validating} onClick={() => handleValidateConnections('both')}>
                  <RefreshCw size={14} />
                  {validating ? 'Probando...' : 'Probar conexión'}
                </button>
                <button className="btn btn-sm" onClick={handleSaveApiConfig} disabled={validating}>
                  <CheckCircle2 size={14} />
                  Guardar y probar clave
                </button>
              </div>
            </div>
          </div>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {settings.gameDetectorEnabled && (
              <div className="card card-inset">
                <div className="card-header">
                  <div className="card-title">
                    <Gamepad2 size={17} color="#cfa032" />
                    Juegos
                  </div>
                </div>
                <div className="field">
                  <label>Al abrir un juego</label>
                  <select
                    className="select"
                    value={settings.gameDetectorAction}
                    onChange={(e) =>
                      onUpdateSettings({ gameDetectorAction: e.target.value as AppSettings['gameDetectorAction'] })
                    }
                  >
                    <option value="pause_bot">Pausar el bot y liberar la tarjeta gráfica</option>
                    <option value="switch_to_cloud">Liberar la tarjeta gráfica y seguir con la clave de API</option>
                  </select>
                </div>
                <div className="field">
                  <label>Agregar un juego que no se detecta (.exe)</label>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <input
                      className="input mono-input"
                      placeholder="rocketleague.exe"
                      value={newExe}
                      onChange={(e) => setNewExe(e.target.value)}
                      onKeyDown={(e) => e.key === 'Enter' && addCustomGameExe()}
                    />
                    <button className="btn btn-sm" onClick={addCustomGameExe}>
                      Agregar
                    </button>
                  </div>
                  {settings.customGameExecutables.length > 0 && (
                    <div className="chips-wrap">
                      {settings.customGameExecutables.map((exe) => (
                        <span key={exe} className="chip-item">
                          <code>{exe}</code>
                          <button onClick={() => removeCustomGameExe(exe)} title="Quitar">
                            x
                          </button>
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="card card-inset">
              <div className="card-header">
                <div className="card-title">
                  <DownloadCloud size={17} color="#3b7ff0" />
                  Origen de las actualizaciones
                </div>
              </div>
              <div className="field">
                <label>Repositorio de GitHub</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    className="input mono-input"
                    placeholder="usuario/repositorio"
                    value={repoDraft}
                    onChange={(e) => setRepoDraft(e.target.value)}
                  />
                  <button
                    className="btn btn-sm"
                    disabled={updatingApp}
                    onClick={() =>
                      onUpdateSettings({ updateRepoUrl: repoDraft.trim() }).then(() => showNotice('ok', 'Repositorio guardado.'))
                    }
                  >
                    Guardar
                  </button>
                </div>
              </div>
              <div className="field">
                <label>Clave de acceso (solo si el repositorio es privado)</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  <input
                    type="password"
                    className="input mono-input"
                    placeholder={settings.updateAccessToken ? 'Guardada (escribí otra para cambiarla)' : 'github_pat_...'}
                    value={tokenDraft}
                    onChange={(e) => setTokenDraft(e.target.value)}
                  />
                  <button className="btn btn-sm" disabled={!tokenDraft.trim()} onClick={() => handleSaveToken(tokenDraft)}>
                    Guardar
                  </button>
                  {settings.updateAccessToken && (
                    <button className="btn btn-sm" onClick={() => handleSaveToken('')}>
                      Quitar
                    </button>
                  )}
                </div>
              </div>
              <label className="btn btn-sm" style={{ cursor: updatingApp ? 'not-allowed' : 'pointer', alignSelf: 'flex-start' }}>
                <FolderUp size={14} />
                {updatingApp ? 'Instalando...' : 'Instalar desde un archivo .zip'}
                <input type="file" accept=".zip" style={{ display: 'none' }} disabled={updatingApp} onChange={handleZipFileUpload} />
              </label>
            </div>
          </div>
        </div>
      </details>
    </>
  );
};
