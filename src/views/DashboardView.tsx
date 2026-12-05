import React, { useState } from 'react';
import {
  Activity,
  CheckCircle2,
  Cpu,
  DownloadCloud,
  FolderUp,
  Gamepad2,
  KeyRound,
  RefreshCw,
  ShieldCheck,
  Smartphone,
  Zap,
} from 'lucide-react';
import {
  apiRequest,
  type ActivityLogItem,
  type AppSettings,
  type CloudProvider,
  type UnifiedStatus,
} from '../api';

interface Props {
  status: UnifiedStatus;
  logs: ActivityLogItem[];
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  onRefreshAll: (validate?: boolean) => Promise<void>;
  onNavigate: (tab: 'dashboard' | 'guides' | 'persona' | 'whatsapp' | 'simulator') => void;
  showNotice: (type: 'ok' | 'error', text: string) => void;
}

export const DashboardView: React.FC<Props> = ({
  status,
  logs,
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
  const [apiDraft, setApiDraft] = useState({
    cloudProvider: settings.cloudProvider,
    anthropicApiKey: settings.anthropicApiKey,
    geminiApiKey: settings.geminiApiKey,
    openaiApiKey: settings.openaiApiKey,
  });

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
      anthropicApiKey: apiDraft.anthropicApiKey,
      geminiApiKey: apiDraft.geminiApiKey,
      openaiApiKey: apiDraft.openaiApiKey,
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
      showNotice('error', 'Ingresa primero el repositorio GitHub (ej: usuario/shadyfc-chatbot).');
      return;
    }
    setUpdatingApp(true);
    try {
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
      const res = await apiRequest<{ message: string }>('/api/system/update-zip', {
        method: 'POST',
        body: JSON.stringify({ base64Zip }),
      });
      showNotice('ok', res.message);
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
        return <span className="tag tag-cobalt">Respondio con Guia</span>;
      case 'handoff_order':
        return <span className="tag tag-promo">Orden - Aviso a Daniel</span>;
      case 'handoff_unknown':
        return <span className="tag tag-warn">Duda - Paso a Daniel</span>;
      case 'ignored_personal':
        return <span className="tag tag-ok">Escudo Personal</span>;
      case 'ignored_ambiguous':
        return <span className="tag">Silencio Saludo</span>;
      default:
        return <span className="tag">Control Manual</span>;
    }
  };

  return (
    <>
      <div className="grid-3">
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Cpu size={17} color="#3b7ff0" />
              Motor IA
            </div>
            <span className={`tag ${ai.local.healthy || ai.cloud.healthy ? 'tag-ok' : 'tag-warn'}`}>
              {ai.effectiveMode === 'paused_gaming'
                ? 'Modo Gaming'
                : ai.effectiveMode === 'local'
                ? 'GPU Local'
                : ai.effectiveMode === 'cloud'
                ? 'API Cloud'
                : 'Pendiente'}
            </span>
          </div>
          <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: 14 }}>
            <strong style={{ color: 'var(--text-main)' }}>{ai.local.detectedGpu}</strong>
            <br />
            {ai.local.selectedModel || 'Sin modelo cargado'}
          </p>
          <button
            className="btn btn-sm"
            disabled={validating}
            onClick={() => handleValidateConnections('both')}
          >
            <RefreshCw size={14} />
            {validating ? 'Verificando...' : 'Validar Conexiones'}
          </button>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Smartphone size={17} color="#219653" />
              Linea WhatsApp
            </div>
            <span className={`tag ${whatsapp.state === 'connected' ? 'tag-ok' : 'tag-warn'}`}>
              {whatsapp.state === 'connected'
                ? 'Vinculado'
                : whatsapp.state === 'qr_ready'
                ? 'QR Listo'
                : 'Sin Vincular'}
            </span>
          </div>
          <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: 14 }}>
            {whatsapp.state === 'connected'
              ? `+${whatsapp.connectedPhone} (${whatsapp.connectedName})`
              : settings.lineSharingMode === 'shared_personal'
              ? 'Modo Numero Compartido (Escudo Activo)'
              : 'Modo Linea Exclusiva Tienda'}
          </p>
          <button className="btn btn-sm btn-primary" onClick={() => onNavigate('whatsapp')}>
            Vincular o Configurar
          </button>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <ShieldCheck size={17} color="#cfa032" />
              Guias ShadyFC
            </div>
            <span className="tag tag-cobalt">
              {guidesSummary.active} / {guidesSummary.maxActive} Activas
            </span>
          </div>
          <p style={{ fontSize: '0.84rem', color: 'var(--text-secondary)', marginBottom: 14 }}>
            {guidesSummary.conflictsCount > 0
              ? `${guidesSummary.conflictsCount} conflicto(s) pendiente(s) de revision`
              : `${guidesSummary.total} guias totales guardadas`}
          </p>
          <button className="btn btn-sm" onClick={() => onNavigate('guides')}>
            Abrir Guias y Promos
          </button>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Zap size={17} color="#3b7ff0" />
              Fuente de Inteligencia Artificial
            </div>
            <div className="segmented">
              <button
                className={settings.aiMode === 'local' ? 'active' : ''}
                onClick={() => onUpdateSettings({ aiMode: 'local' })}
              >
                GPU Local
              </button>
              <button
                className={settings.aiMode === 'cloud' ? 'active' : ''}
                onClick={() => onUpdateSettings({ aiMode: 'cloud' })}
              >
                API Key
              </button>
            </div>
          </div>

          <div
            style={{
              background: 'var(--bg-input)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 5,
              padding: '10px 12px',
              marginBottom: 14,
              fontSize: '0.82rem',
              color: 'var(--text-secondary)',
            }}
          >
            {ai.local.availableModels.length > 0
              ? `Modelo local listo: ${ai.local.selectedModel} (${ai.local.availableModels[0].sizeGb} GB)`
              : 'Esperando archivo .gguf en /models'}
          </div>

          <div style={{ borderTop: '1px solid var(--border-subtle)', paddingTop: 14 }}>
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 7,
                fontSize: '0.84rem',
                fontWeight: 700,
                marginBottom: 10,
              }}
            >
              <KeyRound size={15} />
              Conector API Key Opcional
            </div>

            <div className="grid-2">
              <div className="field">
                <label>Proveedor</label>
                <select
                  className="select"
                  value={apiDraft.cloudProvider}
                  onChange={(e) =>
                    setApiDraft({ ...apiDraft, cloudProvider: e.target.value as CloudProvider })
                  }
                >
                  <option value="anthropic">Claude (Anthropic)</option>
                  <option value="gemini">Google Gemini</option>
                  <option value="openai">OpenAI (GPT)</option>
                </select>
              </div>

              <div className="field">
                <label>API Key</label>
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

            <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 6 }}>
              <button className="btn btn-sm" onClick={handleSaveApiConfig} disabled={validating}>
                <CheckCircle2 size={14} />
                Guardar y Probar Key
              </button>
            </div>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Gamepad2 size={17} color="#cfa032" />
              Modo Gaming y Energia Windows
            </div>
          </div>

          <div className="toggle-row">
            <span className="toggle-row-title">
              Evitar hibernacion con PC bloqueada (Win+L, monitor libre)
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
              Detector automatico de juegos{' '}
              {windows.detectedGame ? `(${windows.detectedGame})` : ''}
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

          {settings.gameDetectorEnabled && (
            <div style={{ marginTop: 12 }}>
              <div className="field">
                <label>Al abrir un juego</label>
                <select
                  className="select"
                  value={settings.gameDetectorAction}
                  onChange={(e) =>
                    onUpdateSettings({
                      gameDetectorAction: e.target.value as AppSettings['gameDetectorAction'],
                    })
                  }
                >
                  <option value="pause_bot">Pausar bot y liberar VRAM (0 MB GPU)</option>
                  <option value="switch_to_cloud">Liberar VRAM y cambiar a API Key</option>
                </select>
              </div>

              <div className="field">
                <label>Agregar ejecutable de juego (.exe)</label>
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
                        <button onClick={() => removeCustomGameExe(exe)}>x</button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <DownloadCloud size={17} color="#3b7ff0" />
            Actualizaciones desde GitHub y Respaldo (v{status.appVersion || '1.1.0'})
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              className="btn btn-sm"
              onClick={async () => {
                const data = await apiRequest<Record<string, unknown>>('/api/system/export-backup');
                const blob = new Blob([JSON.stringify(data, null, 2)], {
                  type: 'application/json',
                });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `respaldo-shadyfc-${new Date().toISOString().slice(0, 10)}.json`;
                a.click();
                URL.revokeObjectURL(url);
                showNotice('ok', 'Respaldo de guias y tono descargado.');
              }}
            >
              Exportar Respaldo
            </button>
            <label className="btn btn-sm" style={{ cursor: 'pointer' }}>
              Importar Respaldo
              <input
                type="file"
                accept=".json"
                style={{ display: 'none' }}
                onChange={async (e) => {
                  const file = e.target.files?.[0];
                  if (!file) return;
                  try {
                    const text = await file.text();
                    await apiRequest('/api/system/import-backup', {
                      method: 'POST',
                      body: text,
                    });
                    await onRefreshAll(false);
                    showNotice('ok', 'Guias, tono y ajustes restaurados.');
                  } catch (err) {
                    showNotice('error', err instanceof Error ? err.message : 'Archivo invalido');
                  } finally {
                    e.target.value = '';
                  }
                }}
              />
            </label>
            <label className="btn btn-sm" style={{ cursor: updatingApp ? 'not-allowed' : 'pointer' }}>
              <FolderUp size={14} />
              {updatingApp ? 'Instalando...' : 'Update Manual (.zip)'}
              <input
                type="file"
                accept=".zip"
                style={{ display: 'none' }}
                disabled={updatingApp}
                onChange={handleZipFileUpload}
              />
            </label>
          </div>
        </div>

        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <input
            className="input mono-input"
            style={{ flex: 1, minWidth: 260 }}
            placeholder="Repositorio GitHub (ej: tu-usuario/shadyfc-chatbot)"
            value={repoDraft}
            onChange={(e) => setRepoDraft(e.target.value)}
          />
          <button
            className="btn btn-sm"
            disabled={updatingApp}
            onClick={() =>
              onUpdateSettings({ updateRepoUrl: repoDraft.trim() }).then(() =>
                showNotice('ok', 'Repositorio guardado.')
              )
            }
          >
            Guardar Repo
          </button>
          <button
            className="btn btn-primary btn-sm"
            disabled={updatingApp}
            onClick={handleOnlineUpdate}
          >
            <DownloadCloud size={14} />
            {updatingApp ? 'Descargando...' : 'Verificar y Actualizar Ahora'}
          </button>
        </div>
      </div>

      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <Activity size={17} color="#3b7ff0" />
            Registro de Mensajes Recientes
          </div>
          <button className="btn btn-sm" onClick={() => onRefreshAll(false)}>
            <RefreshCw size={14} />
            Actualizar
          </button>
        </div>

        {logs.length === 0 ? (
          <div
            style={{
              padding: '18px 14px',
              textAlign: 'center',
              color: 'var(--text-muted)',
              background: 'var(--bg-input)',
              borderRadius: 5,
              border: '1px dashed var(--border-subtle)',
              fontSize: '0.85rem',
            }}
          >
            Sin actividad en WhatsApp todavia. Ir al{' '}
            <strong
              style={{ color: 'var(--cobalt-text)', cursor: 'pointer' }}
              onClick={() => onNavigate('simulator')}
            >
              Simulador
            </strong>{' '}
            para hacer pruebas.
          </div>
        ) : (
          <div style={{ overflowX: 'auto' }}>
            <table className="log-table">
              <thead>
                <tr>
                  <th>Hora</th>
                  <th>Contacto</th>
                  <th>Mensaje</th>
                  <th>Estado</th>
                  <th>Respuesta / Detalle</th>
                </tr>
              </thead>
              <tbody>
                {logs.slice(0, 15).map((item) => (
                  <tr key={item.id}>
                    <td style={{ fontFamily: 'var(--font-mono)', fontSize: '0.75rem', whiteSpace: 'nowrap' }}>
                      {new Date(item.timestamp).toLocaleTimeString('es-HN', {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </td>
                    <td>
                      <strong>{item.customerLabel}</strong>
                    </td>
                    <td style={{ maxWidth: 300 }}>{item.incomingText}</td>
                    <td>{renderDecisionTag(item.decision)}</td>
                    <td style={{ color: 'var(--text-secondary)' }}>
                      {item.outgoingText || item.reasonNote}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </>
  );
};
