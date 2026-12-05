import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpenCheck,
  DownloadCloud,
  Power,
  RotateCcw,
  FlaskConical,
  LayoutDashboard,
  ListChecks,
  MessageSquareHeart,
  Moon,
  Settings,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import {
  apiRequest,
  type ActivityLogItem,
  type AppSettings,
  type ChatSession,
  type GuideCard,
  type GuideConflict,
  type ProtectedContact,
  type SelfTestItem,
  type UnifiedStatus,
} from './api';
import { DashboardView, type NavTab } from './views/DashboardView';
import { GuidesView } from './views/GuidesView';
import { PersonaHandoffView } from './views/PersonaHandoffView';
import { WhatsAppPrivacyView } from './views/WhatsAppPrivacyView';
import { SimulatorView } from './views/SimulatorView';
import { HealthView } from './views/HealthView';

type TabKey = NavTab;

const TAB_TITLES: Record<TabKey, string> = {
  dashboard: 'Inicio',
  guides: 'Guías y Promos',
  persona: 'Cómo responde el bot',
  whatsapp: 'WhatsApp y Alertas',
  simulator: 'Probar el bot',
  health: 'Revisión',
  settings: 'Ajustes',
};

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabKey>('dashboard');
  const [status, setStatus] = useState<UnifiedStatus | null>(null);
  const [guides, setGuides] = useState<GuideCard[]>([]);
  const [conflicts, setConflicts] = useState<GuideConflict[]>([]);
  const [protectedContacts, setProtectedContacts] = useState<ProtectedContact[]>([]);
  const [logs, setLogs] = useState<ActivityLogItem[]>([]);
  const [sessions, setSessions] = useState<ChatSession[]>([]);
  const [todayStats, setTodayStats] = useState<{ replied: number; passed: number; total: number } | undefined>();
  const [loadError, setLoadError] = useState<string | null>(null);
  const [health, setHealth] = useState<SelfTestItem[] | null>(null);
  const [powerState, setPowerState] = useState<'on' | 'restarting' | 'off'>('on');

  const handleRestart = async () => {
    if (!window.confirm('¿Reiniciar ShadyFC? El bot vuelve en unos segundos.')) return;
    setPowerState('restarting');
    try {
      await apiRequest('/api/system/restart', { method: 'POST' });
    } catch {
      // el servidor ya se estaba cerrando
    }
    // Esperar a que vuelva y recargar el panel
    const started = Date.now();
    await new Promise((r) => setTimeout(r, 3000));
    while (Date.now() - started < 90_000) {
      try {
        const r = await fetch('/api/status', { cache: 'no-store' });
        if (r.ok) {
          window.location.reload();
          return;
        }
      } catch {
        // todavia reiniciando
      }
      await new Promise((r) => setTimeout(r, 2000));
    }
    setPowerState('on');
    showNotice('error', 'ShadyFC no volvió solo. Abrilo con "Abrir ShadyFC".');
  };

  const handleShutdown = async () => {
    if (
      !window.confirm(
        '¿Apagar ShadyFC por completo? El bot deja de contestar hasta que lo vuelvas a abrir con "Abrir ShadyFC".'
      )
    )
      return;
    try {
      await apiRequest('/api/system/shutdown', { method: 'POST' });
    } catch {
      // ignore
    }
    setPowerState('off');
    setTimeout(() => window.close(), 1500);
  };
  const [notice, setNotice] = useState<{ type: 'ok' | 'error'; text: string } | null>(null);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateAvailableVer, setUpdateAvailableVer] = useState<string | null>(null);
  const [theme, setTheme] = useState<'dark' | 'light'>(
    () => (localStorage.getItem('shadyfc_theme') as 'dark' | 'light') || 'dark'
  );

  useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    localStorage.setItem('shadyfc_theme', theme);
  }, [theme]);

  const showNotice = useCallback((type: 'ok' | 'error', text: string) => {
    setNotice({ type, text });
    setTimeout(() => {
      setNotice((curr) => (curr?.text === text ? null : curr));
    }, 5500);
  }, []);

  const fetchStatus = useCallback(async (validate = false) => {
    const s = await apiRequest<UnifiedStatus>(`/api/status${validate ? '?validate=1' : ''}`);
    setStatus(s);
  }, []);

  const fetchGuides = useCallback(async () => {
    const g = await apiRequest<{ guides: GuideCard[]; conflicts: GuideConflict[] }>('/api/guides');
    setGuides(g.guides);
    setConflicts(g.conflicts);
  }, []);

  const fetchProtectedContacts = useCallback(async () => {
    const c = await apiRequest<{ contacts: ProtectedContact[] }>('/api/protected-contacts');
    setProtectedContacts(c.contacts);
  }, []);

  const fetchActivity = useCallback(async () => {
    const a = await apiRequest<{
      logs: ActivityLogItem[];
      sessions: ChatSession[];
      today?: { replied: number; passed: number; total: number };
    }>('/api/activity');
    setLogs(a.logs);
    setSessions(a.sessions || []);
    setTodayStats(a.today);
  }, []);

  const fetchHealth = useCallback(async () => {
    const h = await apiRequest<{ items: SelfTestItem[] }>('/api/system/health');
    setHealth(h.items);
  }, []);

  const refreshAll = useCallback(
    async (validate = false) => {
      await Promise.all([
        fetchStatus(validate),
        fetchGuides(),
        fetchProtectedContacts(),
        fetchActivity(),
        fetchHealth().catch(() => {}),
      ]);
    },
    [fetchStatus, fetchGuides, fetchProtectedContacts, fetchActivity, fetchHealth]
  );

  const initialLoad = useCallback(() => {
    setLoadError(null);
    refreshAll(true).catch((err) => {
      setLoadError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor de ShadyFC.');
    });
  }, [refreshAll]);

  useEffect(() => {
    initialLoad();
    // Verificar silenciosamente al abrir si hay update nuevo en GitHub
    apiRequest<{ hasUpdate: boolean; remoteVersion: string | null }>('/api/system/check-update')
      .then((u) => {
        if (u.hasUpdate && u.remoteVersion) {
          setUpdateAvailableVer(u.remoteVersion);
        }
      })
      .catch(() => {});

    const interval = setInterval(() => {
      if (document.hidden) return; // no consultar mientras la ventana está minimizada
      fetchStatus(false).catch(() => {});
      fetchActivity().catch(() => {});
    }, 5000);
    const healthInterval = setInterval(() => {
      if (document.hidden) return;
      fetchHealth().catch(() => {});
    }, 20000);
    return () => {
      clearInterval(interval);
      clearInterval(healthInterval);
    };
  }, [initialLoad, fetchStatus, fetchActivity, fetchHealth]);

  const healthProblems = health ? health.filter((i) => i.status !== 'ok').length : 0;

  const handleOneClickUpdate = async () => {
    setCheckingUpdate(true);
    try {
      const check = await apiRequest<{
        configured: boolean;
        hasUpdate: boolean;
        remoteVersion: string | null;
        message: string;
      }>('/api/system/check-update');

      if (!check.configured) {
        setActiveTab('dashboard');
        showNotice('error', 'Ingresa una sola vez el nombre de tu repo GitHub abajo en Actualizaciones.');
        return;
      }

      if (!check.hasUpdate && check.remoteVersion) {
        setUpdateAvailableVer(null);
        showNotice('ok', check.message);
        return;
      }

      const res = await apiRequest<{ message: string }>('/api/system/update-online', {
        method: 'POST',
        body: JSON.stringify({}),
      });
      setUpdateAvailableVer(null);
      showNotice('ok', `${res.message} Tus guías, tono y ajustes siguen intactos.`);
      setTimeout(() => window.location.reload(), 3600);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Error verificando actualizacion');
    } finally {
      setCheckingUpdate(false);
    }
  };

  const handleUpdateSettings = async (partial: Partial<AppSettings>) => {
    try {
      const res = await apiRequest<{ settings: AppSettings; notice?: string }>('/api/settings', {
        method: 'PUT',
        body: JSON.stringify(partial),
      });
      await fetchStatus(false);
      if (res.notice) {
        showNotice('ok', res.notice);
      }
    } catch (err) {
      await fetchStatus(false);
      showNotice('error', err instanceof Error ? err.message : 'No se pudo actualizar');
    }
  };

  const toggleTheme = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    setTheme(next);
    void handleUpdateSettings({ uiTheme: next });
  };

  if (powerState !== 'on') {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#07090d',
          color: '#f2eee4',
          flexDirection: 'column',
          gap: 12,
          textAlign: 'center',
          padding: 20,
        }}
      >
        <img src="/shadyfc-logo.png" alt="ShadyFC" style={{ width: 72, height: 72, borderRadius: '50%' }} />
        <div style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem', fontWeight: 700 }}>
          {powerState === 'restarting' ? 'Reiniciando ShadyFC...' : 'ShadyFC está apagado'}
        </div>
        <div style={{ fontSize: '0.9rem', opacity: 0.8, maxWidth: 420 }}>
          {powerState === 'restarting'
            ? 'El panel se recarga solo cuando el bot vuelva (unos segundos).'
            : 'El bot ya no contesta mensajes. Para volver a encenderlo, hacé doble clic en "Abrir ShadyFC". Ya podés cerrar esta ventana.'}
        </div>
      </div>
    );
  }

  if (!status) {
    return (
      <div
        style={{
          minHeight: '100vh',
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          background: '#07090d',
          color: '#f2eee4',
          flexDirection: 'column',
          gap: 14,
        }}
      >
        <img
          src="/shadyfc-logo.png"
          alt="ShadyFC"
          style={{ width: 72, height: 72, borderRadius: '50%' }}
        />
        <div style={{ fontFamily: 'var(--font-display)', fontSize: '1.2rem', fontWeight: 700 }}>
          {loadError ? 'No se pudo abrir el panel' : 'Cargando ShadyFC...'}
        </div>
        {loadError && (
          <>
            <div style={{ fontSize: '0.85rem', opacity: 0.8, maxWidth: 420, textAlign: 'center' }}>
              {loadError}. Si el problema sigue, cerrá con "Detener ShadyFC" y volvé a abrir.
            </div>
            <button className="btn btn-sm" onClick={initialLoad}>
              Reintentar
            </button>
          </>
        )}
      </div>
    );
  }

  const { settings, ai, whatsapp, guidesSummary } = status;

  const aiTopbarLabel = (() => {
    if (ai.effectiveMode === 'paused_gaming') return 'en pausa (juego)';
    if (ai.activeMode === 'local') {
      if (!ai.local.binaryInstalled || ai.local.availableModels.length === 0) return 'falta instalar';
      if (ai.local.serverRunning) return 'lista';
      return 'preparándose...';
    }
    if (ai.effectiveMode === 'cloud') {
      return ai.cloud.hasKey ? 'lista (nube)' : 'falta la clave';
    }
    return 'no disponible';
  })();

  return (
    <div className="app-shell">
      <aside className="club-sidebar">
        <div className="crest-header">
          <img src="/shadyfc-logo.png" alt="Logo ShadyFC" className="crest-logo" />
          <div className="crest-titles">
            <h1>
              SHADY <span>FC</span>
            </h1>
            <span className="crest-est">
              EST. 2026 • v{status.appVersion || '1.1.0'}
            </span>
          </div>
        </div>

        <nav className="nav-list">
          <button
            className={`nav-btn ${activeTab === 'dashboard' ? 'active' : ''}`}
            onClick={() => setActiveTab('dashboard')}
          >
            <span className="nav-btn-left">
              <LayoutDashboard size={17} />
              Inicio
            </span>
          </button>

          <button
            className={`nav-btn ${activeTab === 'guides' ? 'active' : ''}`}
            onClick={() => setActiveTab('guides')}
          >
            <span className="nav-btn-left">
              <BookOpenCheck size={17} />
              Guías y Promos
            </span>
            <span className={`nav-badge ${conflicts.length > 0 ? 'warn' : ''}`}>
              {conflicts.length > 0
                ? `! ${conflicts.length}`
                : `${guidesSummary.active}/${guidesSummary.maxActive}`}
            </span>
          </button>

          <button
            className={`nav-btn ${activeTab === 'persona' ? 'active' : ''}`}
            onClick={() => setActiveTab('persona')}
          >
            <span className="nav-btn-left">
              <MessageSquareHeart size={17} />
              Cómo responde
            </span>
          </button>

          <button
            className={`nav-btn ${activeTab === 'whatsapp' ? 'active' : ''}`}
            onClick={() => setActiveTab('whatsapp')}
          >
            <span className="nav-btn-left">
              <ShieldCheck size={17} />
              WhatsApp y Alertas
            </span>
            <span className={`nav-badge ${whatsapp.state === 'connected' ? '' : 'warn'}`}>
              {whatsapp.state === 'connected' ? 'OK' : '!'}
            </span>
          </button>

          <button
            className={`nav-btn ${activeTab === 'simulator' ? 'active' : ''}`}
            onClick={() => setActiveTab('simulator')}
          >
            <span className="nav-btn-left">
              <FlaskConical size={17} />
              Probar el bot
            </span>
          </button>

          <button
            className={`nav-btn ${activeTab === 'health' ? 'active' : ''}`}
            onClick={() => setActiveTab('health')}
          >
            <span className="nav-btn-left">
              <ListChecks size={17} />
              Revisión
            </span>
            <span className={`nav-badge ${healthProblems > 0 ? 'warn' : ''}`}>
              {health ? (healthProblems > 0 ? `! ${healthProblems}` : 'OK') : '...'}
            </span>
          </button>

          <button
            className={`nav-btn ${activeTab === 'settings' ? 'active' : ''}`}
            onClick={() => setActiveTab('settings')}
          >
            <span className="nav-btn-left">
              <Settings size={17} />
              Ajustes
            </span>
          </button>
        </nav>

        <div className="sidebar-footer">
          <div className="master-power-card">
            <div>
              <div className="master-power-title">
                {settings.botEnabled ? 'Bot encendido' : 'Bot apagado'}
              </div>
              <div className="master-power-sub">
                {settings.botEnabled
                  ? ai.pausedByGame
                    ? `En pausa: ${ai.pausedByGame}`
                    : whatsapp.state !== 'connected'
                      ? 'Esperando WhatsApp'
                      : settings.practiceMode
                        ? 'En práctica: no envía'
                        : 'Contestando'
                  : 'No contesta a nadie'}
              </div>
            </div>
            <label className="switch switch-green">
              <input
                type="checkbox"
                checked={settings.botEnabled}
                onChange={(e) => handleUpdateSettings({ botEnabled: e.target.checked })}
              />
              <span className="switch-track" />
            </label>
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 8 }}>
            <button className="btn btn-sm" style={{ flex: 1, justifyContent: 'center' }} onClick={handleRestart} title="Reinicia el programa (por ejemplo después de copiar una versión nueva)">
              <RotateCcw size={13} />
              Reiniciar
            </button>
            <button className="btn btn-sm btn-danger" style={{ flex: 1, justifyContent: 'center' }} onClick={handleShutdown} title="Apaga ShadyFC por completo (igual que Detener ShadyFC)">
              <Power size={13} />
              Apagar
            </button>
          </div>
          <div className="master-power-card" style={{ marginTop: 8 }} title="El bot no le contesta a los clientes: te manda a tus alertas lo que respondería">
            <div>
              <div className="master-power-title">Modo práctica</div>
              <div className="master-power-sub">{settings.practiceMode ? 'Sugiere, no envía' : 'Apagado'}</div>
            </div>
            <label className="switch switch-green">
              <input
                type="checkbox"
                checked={settings.practiceMode}
                onChange={(e) => handleUpdateSettings({ practiceMode: e.target.checked })}
              />
              <span className="switch-track" />
            </label>
          </div>
        </div>
      </aside>

      <main className="workspace-main">
        <header className="topbar">
          <h2>{TAB_TITLES[activeTab]}</h2>

          <div className="topbar-pills">
            <span className="status-chip">
              <span
                className={`status-dot ${
                  ai.effectiveMode === 'paused_gaming'
                    ? 'warn'
                    : (ai.activeMode === 'local' && ai.local.serverRunning) ||
                      (ai.activeMode === 'cloud' && ai.cloud.healthy)
                    ? 'ok'
                    : ai.local.availableModels.length === 0 && ai.activeMode === 'local'
                    ? 'off'
                    : 'warn'
                }`}
              />
              Asistente: {aiTopbarLabel}
            </span>

            <button
              className="status-chip status-chip-btn"
              onClick={() => setActiveTab('whatsapp')}
              title="Ver la conexión de WhatsApp"
            >
              <span
                className={`status-dot ${whatsapp.state === 'connected' ? 'ok' : 'warn'}`}
              />
              WhatsApp: {whatsapp.state === 'connected' ? 'conectado' : 'no conectado'}
            </button>

            {updateAvailableVer && (
              <button
                className="btn btn-sm btn-gold"
                onClick={handleOneClickUpdate}
                disabled={checkingUpdate}
                title="Instala la versión nueva sin perder tus guías ni ajustes"
              >
                <DownloadCloud size={14} />
                {checkingUpdate ? 'Instalando...' : `Instalar versión nueva (v${updateAvailableVer})`}
              </button>
            )}

            <button
              className="btn btn-sm"
              onClick={toggleTheme}
              title={theme === 'dark' ? 'Cambiar a fondo claro' : 'Cambiar a fondo oscuro'}
              aria-label={theme === 'dark' ? 'Cambiar a fondo claro' : 'Cambiar a fondo oscuro'}
            >
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
            </button>
          </div>
        </header>

        <div className="workspace-content">
          {notice && (
            <div className={`notice-bar ${notice.type}`}>
              <span>{notice.text}</span>
              <button
                className="btn btn-sm"
                style={{ padding: '2px 8px' }}
                onClick={() => setNotice(null)}
              >
                Cerrar
              </button>
            </div>
          )}

          {(activeTab === 'dashboard' || activeTab === 'settings') && (
            <DashboardView
              key={activeTab}
              section={activeTab === 'dashboard' ? 'home' : 'settings'}
              todayStats={todayStats}
              status={status}
              logs={logs}
              sessions={sessions}
              health={health}
              onUpdateSettings={handleUpdateSettings}
              onRefreshAll={refreshAll}
              onNavigate={setActiveTab}
              showNotice={showNotice}
            />
          )}

          {activeTab === 'guides' && (
            <GuidesView
              guides={guides}
              conflicts={conflicts}
              maxActive={guidesSummary.maxActive}
              onChanged={(nextGuides, nextConflicts) => {
                setGuides(nextGuides);
                setConflicts(nextConflicts);
                void fetchStatus(false);
              }}
              showNotice={showNotice}
            />
          )}

          {activeTab === 'persona' && (
            <PersonaHandoffView
              settings={settings}
              onUpdateSettings={handleUpdateSettings}
              showNotice={showNotice}
            />
          )}

          {activeTab === 'whatsapp' && (
            <WhatsAppPrivacyView
              status={status}
              protectedContacts={protectedContacts}
              onUpdateSettings={handleUpdateSettings}
              onRefreshContacts={fetchProtectedContacts}
              onRefreshStatus={() => fetchStatus(false)}
              showNotice={showNotice}
            />
          )}

          {activeTab === 'simulator' && <SimulatorView />}

          {activeTab === 'health' && (
            <HealthView
              health={health}
              onRefreshHealth={fetchHealth}
              onRefreshAll={refreshAll}
              onNavigate={setActiveTab}
              showNotice={showNotice}
            />
          )}
        </div>
      </main>
    </div>
  );
};

export default App;
