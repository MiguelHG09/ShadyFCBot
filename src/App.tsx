import React, { useCallback, useEffect, useState } from 'react';
import {
  BookOpenCheck,
  DownloadCloud,
  FlaskConical,
  LayoutDashboard,
  MessageSquareHeart,
  Moon,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import {
  apiRequest,
  type ActivityLogItem,
  type AppSettings,
  type GuideCard,
  type GuideConflict,
  type ProtectedContact,
  type UnifiedStatus,
} from './api';
import { DashboardView } from './views/DashboardView';
import { GuidesView } from './views/GuidesView';
import { PersonaHandoffView } from './views/PersonaHandoffView';
import { WhatsAppPrivacyView } from './views/WhatsAppPrivacyView';
import { SimulatorView } from './views/SimulatorView';

type TabKey = 'dashboard' | 'guides' | 'persona' | 'whatsapp' | 'simulator';

const TAB_TITLES: Record<TabKey, string> = {
  dashboard: 'Centro de Mando',
  guides: 'Guias y Promos',
  persona: 'Tono, Transparencia y Cierre',
  whatsapp: 'WhatsApp, Escudo Personal y Alertas',
  simulator: 'Simulador en Vivo',
};

export const App: React.FC = () => {
  const [activeTab, setActiveTab] = useState<TabKey>('dashboard');
  const [status, setStatus] = useState<UnifiedStatus | null>(null);
  const [guides, setGuides] = useState<GuideCard[]>([]);
  const [conflicts, setConflicts] = useState<GuideConflict[]>([]);
  const [protectedContacts, setProtectedContacts] = useState<ProtectedContact[]>([]);
  const [logs, setLogs] = useState<ActivityLogItem[]>([]);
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
    const a = await apiRequest<{ logs: ActivityLogItem[] }>('/api/activity');
    setLogs(a.logs);
  }, []);

  const refreshAll = useCallback(
    async (validate = false) => {
      await Promise.all([
        fetchStatus(validate),
        fetchGuides(),
        fetchProtectedContacts(),
        fetchActivity(),
      ]);
    },
    [fetchStatus, fetchGuides, fetchProtectedContacts, fetchActivity]
  );

  useEffect(() => {
    void refreshAll(true);
    // Verificar silenciosamente al abrir si hay update nuevo en GitHub
    apiRequest<{ hasUpdate: boolean; remoteVersion: string | null }>('/api/system/check-update')
      .then((u) => {
        if (u.hasUpdate && u.remoteVersion) {
          setUpdateAvailableVer(u.remoteVersion);
        }
      })
      .catch(() => {});

    const interval = setInterval(() => {
      void fetchStatus(false);
      void fetchActivity();
    }, 5000);
    return () => clearInterval(interval);
  }, [refreshAll, fetchStatus, fetchActivity]);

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
      showNotice('ok', `${res.message} Tus guias, tono y modelo siguen intactos.`);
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
          Cargando ShadyFC...
        </div>
      </div>
    );
  }

  const { settings, ai, whatsapp, guidesSummary } = status;

  const aiTopbarLabel = (() => {
    if (ai.effectiveMode === 'paused_gaming') return 'Modo Juego';
    if (ai.activeMode === 'local') {
      if (!ai.local.binaryInstalled) return 'Falta runtime/llm';
      if (ai.local.availableModels.length === 0) return 'Falta Qwen en /models';
      if (ai.local.serverRunning) return 'GPU Local Activa';
      return 'Iniciando GPU...';
    }
    if (ai.effectiveMode === 'cloud') {
      return ai.cloud.hasKey ? 'API Cloud' : 'Falta API Key';
    }
    return 'Sin Motor IA';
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
              Centro de Mando
            </span>
          </button>

          <button
            className={`nav-btn ${activeTab === 'guides' ? 'active' : ''}`}
            onClick={() => setActiveTab('guides')}
          >
            <span className="nav-btn-left">
              <BookOpenCheck size={17} />
              Guias y Promos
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
              Tono y Cierre
            </span>
          </button>

          <button
            className={`nav-btn ${activeTab === 'whatsapp' ? 'active' : ''}`}
            onClick={() => setActiveTab('whatsapp')}
          >
            <span className="nav-btn-left">
              <ShieldCheck size={17} />
              WhatsApp y Escudo
            </span>
            <span className="nav-badge">
              {whatsapp.state === 'connected' ? 'ON' : 'QR'}
            </span>
          </button>

          <button
            className={`nav-btn ${activeTab === 'simulator' ? 'active' : ''}`}
            onClick={() => setActiveTab('simulator')}
          >
            <span className="nav-btn-left">
              <FlaskConical size={17} />
              Simulador
            </span>
          </button>
        </nav>

        <div className="sidebar-footer">
          <div className="master-power-card">
            <div>
              <div className="master-power-title">
                {settings.botEnabled ? 'Bot Encendido' : 'Bot en Pausa'}
              </div>
              <div className="master-power-sub">
                {settings.botEnabled
                  ? ai.pausedByGame
                    ? `Juego: ${ai.pausedByGame}`
                    : 'Activo'
                  : 'Apagado'}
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
              IA: {aiTopbarLabel}
            </span>

            <span className="status-chip">
              <span
                className={`status-dot ${whatsapp.state === 'connected' ? 'ok' : 'warn'}`}
              />
              WhatsApp: {whatsapp.state === 'connected' ? `+${whatsapp.connectedPhone}` : 'Sin Vincular'}
            </span>

            <button
              className={`btn btn-sm ${updateAvailableVer ? 'btn-gold' : ''}`}
              onClick={handleOneClickUpdate}
              disabled={checkingUpdate}
              title="Verificar y descargar actualizaciones desde GitHub sin perder tus guias ni ajustes"
            >
              <DownloadCloud size={14} />
              {checkingUpdate
                ? 'Actualizando...'
                : updateAvailableVer
                ? `Actualizar a v${updateAvailableVer}`
                : 'Actualizar'}
            </button>

            <button className="btn btn-sm" onClick={toggleTheme} title="Cambiar tema visual">
              {theme === 'dark' ? <Sun size={14} /> : <Moon size={14} />}
              {theme === 'dark' ? 'Modo Claro' : 'Modo Oscuro'}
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

          {activeTab === 'dashboard' && (
            <DashboardView
              status={status}
              logs={logs}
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
        </div>
      </main>
    </div>
  );
};

export default App;
