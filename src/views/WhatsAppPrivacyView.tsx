import React, { useEffect, useState } from 'react';
import {
  BellRing,
  Copy,
  Download,
  ExternalLink,
  Link2,
  LogOut,
  QrCode,
  RefreshCw,
  Search,
  Shield,
  Trash2,
  TriangleAlert,
  UserPlus,
} from 'lucide-react';

const newPrivateNtfyTopic = () =>
  `shadyfc-alertas-${crypto.randomUUID().replace(/-/g, '').slice(0, 16)}`;
import {
  apiRequest,
  type AppSettings,
  type ProtectedContact,
  type UnifiedStatus,
} from '../api';

interface Props {
  status: UnifiedStatus;
  protectedContacts: ProtectedContact[];
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  onRefreshContacts: () => Promise<void>;
  onRefreshStatus: () => Promise<void>;
  showNotice: (type: 'ok' | 'error', text: string) => void;
}

export const WhatsAppPrivacyView: React.FC<Props> = ({
  status,
  protectedContacts,
  onUpdateSettings,
  onRefreshContacts,
  onRefreshStatus,
  showNotice,
}) => {
  const { settings, whatsapp } = status;

  const [waPhone, setWaPhone] = useState(settings.storePhone);
  const [waText, setWaText] = useState(settings.waMePrefillText);
  const [waPreview, setWaPreview] = useState<{ url: string; qrDataUrl: string }>({
    url: '',
    qrDataUrl: '',
  });

  const [ownerPersonalDraft, setOwnerPersonalDraft] = useState(
    settings.ownerPersonalWhatsapp || '50499051844'
  );
  const [ntfyTopicDraft, setNtfyTopicDraft] = useState(settings.ntfyTopic);
  const [groups, setGroups] = useState<{ id: string; subject: string; size: number }[]>([]);
  const [loadingGroups, setLoadingGroups] = useState(false);
  const [testingAlert, setTestingAlert] = useState(false);

  const [newContactPhone, setNewContactPhone] = useState('');
  const [newContactLabel, setNewContactLabel] = useState('');
  const [contactFilter, setContactFilter] = useState('');
  const [behaviorDraft, setBehaviorDraft] = useState({
    debounceSeconds: settings.debounceSeconds,
    maxAutoRepliesPerChat: settings.maxAutoRepliesPerChat,
    sessionResumeHours: settings.sessionResumeHours,
  });

  const filteredContacts = contactFilter.trim()
    ? protectedContacts.filter((c) =>
        `${c.label} ${c.jidOrPhone}`.toLowerCase().includes(contactFilter.trim().toLowerCase())
      )
    : protectedContacts;

  const runSafely = async (fn: () => Promise<void>, fallback: string) => {
    try {
      await fn();
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : fallback);
    }
  };

  const handleSaveBehavior = () =>
    runSafely(async () => {
      await onUpdateSettings({
        debounceSeconds: Number(behaviorDraft.debounceSeconds),
        maxAutoRepliesPerChat: Number(behaviorDraft.maxAutoRepliesPerChat),
        sessionResumeHours: Number(behaviorDraft.sessionResumeHours),
      });
      showNotice('ok', 'Comportamiento del bot guardado.');
    }, 'No se pudo guardar');

  const handleSaveNtfyTopic = () =>
    runSafely(async () => {
      const clean = ntfyTopicDraft.trim();
      if (!/^[-_A-Za-z0-9]{6,64}$/.test(clean)) {
        showNotice('error', 'El canal ntfy solo admite letras, números, guiones y guión bajo (6 a 64).');
        return;
      }
      await onUpdateSettings({ ntfyTopic: clean });
      showNotice('ok', 'Canal ntfy guardado. Suscribite a este mismo canal en la app ntfy del celular.');
    }, 'No se pudo guardar el canal');

  useEffect(() => {
    const timer = setTimeout(async () => {
      try {
        const res = await apiRequest<{ url: string; qrDataUrl: string }>(
          `/api/wame-preview?phone=${encodeURIComponent(waPhone)}&text=${encodeURIComponent(waText)}`
        );
        setWaPreview(res);
      } catch {
        // ignore
      }
    }, 200);
    return () => clearTimeout(timer);
  }, [waPhone, waText]);

  const handleSaveWaMe = async () => {
    await onUpdateSettings({
      storePhone: waPhone.replace(/[^\d]/g, ''),
      waMePrefillText: waText,
    });
    showNotice('ok', 'Link guardado.');
  };

  const handleCopyLink = async () => {
    if (!waPreview.url) return;
    await navigator.clipboard.writeText(waPreview.url);
    showNotice('ok', 'Enlace copiado al portapapeles.');
  };

  const handleConnectQr = () =>
    runSafely(async () => {
      await apiRequest('/api/whatsapp/connect', { method: 'POST' });
      await onRefreshStatus();
    }, 'No se pudo generar el QR');

  const handleDisconnect = () =>
    runSafely(async () => {
      await apiRequest('/api/whatsapp/disconnect', { method: 'POST' });
      await onRefreshStatus();
    }, 'No se pudo pausar la conexión');

  const handleUnlinkSwitchNumber = async () => {
    if (
      !window.confirm(
        '¿Desconectar este celular para conectar otro número? Tus guías y ajustes no se borran.'
      )
    ) {
      return;
    }
    await runSafely(async () => {
      await apiRequest('/api/whatsapp/unlink', { method: 'POST' });
      await onRefreshStatus();
      showNotice('ok', 'Celular desconectado. Ya podés conectar otro número.');
    }, 'No se pudo desvincular');
  };

  const handleLoadGroups = async () => {
    setLoadingGroups(true);
    try {
      const res = await apiRequest<{ groups: { id: string; subject: string; size: number }[] }>(
        '/api/whatsapp/groups'
      );
      setGroups(res.groups);
      if (res.groups.length === 0) {
        showNotice('error', 'No se encontraron grupos o WhatsApp no esta conectado.');
      }
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'No se pudieron cargar los grupos');
    } finally {
      setLoadingGroups(false);
    }
  };

  const handleTestNotification = async () => {
    setTestingAlert(true);
    try {
      await onUpdateSettings({
        ownerPersonalWhatsapp: ownerPersonalDraft.replace(/[^\d]/g, ''),
        ntfyTopic: ntfyTopicDraft.trim(),
      });
      const res = await apiRequest<{
        directWhatsappSent: boolean;
        directWhatsappNote: string;
        ntfyOk: boolean;
        ntfyError: string;
        whatsappGroupSent: boolean;
        whatsappGroupNote: string;
      }>('/api/notifications/test', { method: 'POST' });

      const parts: string[] = [];
      if (res.directWhatsappSent) parts.push('WhatsApp Personal');
      if (res.whatsappGroupSent) parts.push('Grupo de WhatsApp');
      if (res.ntfyOk) parts.push('ntfy');
      const notes = [res.directWhatsappNote, res.whatsappGroupNote, res.ntfyOk ? '' : res.ntfyError]
        .filter(Boolean)
        .join(' ');

      if (parts.length > 0) {
        showNotice('ok', `Alerta de prueba enviada por: ${parts.join(' + ')}. ${notes}`.trim());
      } else {
        showNotice('error', `No salió ninguna alerta. ${notes}`.trim());
      }
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'No se pudo enviar la prueba');
    } finally {
      setTestingAlert(false);
    }
  };

  const handleAddProtectedContact = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newContactPhone.trim()) return;
    try {
      await apiRequest('/api/protected-contacts', {
        method: 'POST',
        body: JSON.stringify({
          jidOrPhone: newContactPhone.trim(),
          label: newContactLabel.trim() || 'Contacto Personal',
        }),
      });
      setNewContactPhone('');
      setNewContactLabel('');
      await onRefreshContacts();
      showNotice('ok', 'Contacto protegido agregado.');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Error agregando contacto');
    }
  };

  const handleRemoveProtectedContact = (id: string) =>
    runSafely(async () => {
      await apiRequest(`/api/protected-contacts/${encodeURIComponent(id)}`, {
        method: 'DELETE',
      });
      await onRefreshContacts();
    }, 'No se pudo quitar el contacto');

  return (
    <>
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <QrCode size={18} color="#219653" />
              Conexión con WhatsApp
            </div>
            <span className={`tag ${whatsapp.state === 'connected' ? 'tag-ok' : 'tag-warn'}`}>
              {whatsapp.state === 'connected'
                ? 'Conectado'
                : whatsapp.state === 'qr_ready'
                ? 'QR Listo'
                : whatsapp.state === 'connecting'
                ? 'Conectando...'
                : 'Desconectado'}
            </span>
          </div>

          {whatsapp.state === 'connected' ? (
            <div
              style={{
                background: 'var(--ok-soft)',
                border: '1px solid var(--ok-border)',
                borderRadius: 5,
                padding: 14,
                marginBottom: 14,
                color: 'var(--ok-text)',
                fontWeight: 600,
                fontSize: '0.88rem',
              }}
            >
              Conectado a +{whatsapp.connectedPhone} ({whatsapp.connectedName}). El bot ya puede leer y contestar.
            </div>
          ) : whatsapp.state === 'qr_ready' && whatsapp.qrDataUrl ? (
            <div style={{ textAlign: 'center', margin: '8px 0 14px' }}>
              <div className="qr-frame">
                <img src={whatsapp.qrDataUrl} alt="QR WhatsApp" width={220} height={220} />
              </div>
              <ol className="steps-list">
                <li>Abrí WhatsApp en el celular de la tienda.</li>
                <li>Tocá los tres puntos (o Configuración) → <strong>Dispositivos vinculados</strong>.</li>
                <li>Tocá <strong>Vincular un dispositivo</strong> y apuntá la cámara a este código.</li>
              </ol>
            </div>
          ) : (
            <div
              style={{
                background: 'var(--bg-input)',
                border: '1px dashed var(--border-strong)',
                borderRadius: 5,
                padding: 16,
                marginBottom: 14,
                fontSize: '0.84rem',
                color: 'var(--text-secondary)',
              }}
            >
              WhatsApp no está conectado. Tocá "Conectar WhatsApp" y te va a salir un código para escanear con el celular de la tienda.
              {whatsapp.lastError && (
                <div style={{ color: 'var(--danger-text)', marginTop: 6 }}>
                  {whatsapp.lastError}
                </div>
              )}
            </div>
          )}

          <div style={{ display: 'flex', gap: 9, flexWrap: 'wrap' }}>
            {whatsapp.state !== 'connected' ? (
              <button className="btn btn-primary" onClick={handleConnectQr}>
                <QrCode size={15} />
                Conectar WhatsApp
              </button>
            ) : (
              <button className="btn" onClick={handleDisconnect}>
                Pausar conexión
              </button>
            )}

            <button className="btn btn-danger" onClick={handleUnlinkSwitchNumber}>
              <LogOut size={15} />
              Desconectar / cambiar de número
            </button>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Link2 size={18} color="#3b7ff0" />
              Link de WhatsApp para tu Instagram
            </div>
          </div>

          <div className="field">
            <label>Número de la tienda (con 504 adelante)</label>
            <input
              className="input mono-input"
              value={waPhone}
              onChange={(e) => setWaPhone(e.target.value)}
              placeholder="50499051844"
            />
          </div>

          <div className="field">
            <label>Mensaje inicial del cliente</label>
            <textarea
              className="textarea"
              style={{ minHeight: 62 }}
              value={waText}
              onChange={(e) => setWaText(e.target.value)}
            />
          </div>

          <div
            style={{
              background: 'var(--bg-input)',
              border: '1px solid var(--border-subtle)',
              borderRadius: 5,
              padding: '8px 10px',
              fontFamily: 'var(--font-mono)',
              fontSize: '0.74rem',
              wordBreak: 'break-all',
              marginBottom: 12,
              color: 'var(--cobalt-text)',
            }}
          >
            {waPreview.url || 'Ingresa un numero...'}
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <button className="btn btn-primary btn-sm" onClick={handleCopyLink}>
              <Copy size={14} />
              Copiar link
            </button>
            <button className="btn btn-sm" onClick={handleSaveWaMe}>
              Guardar
            </button>
            {waPreview.qrDataUrl && (
              <a
                className="btn btn-sm btn-gold"
                href={waPreview.qrDataUrl}
                download="QR-ShadyFC-WhatsApp.png"
                style={{ textDecoration: 'none' }}
              >
                <Download size={14} />
                Descargar código QR
              </a>
            )}
          </div>
        </div>
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Shield size={18} color="#3b7ff0" />
              Chats personales (el bot no los toca)
            </div>
          </div>

          <div className="field">
            <label>Cómo se usa este número</label>
            <select
              className="select"
              value={settings.lineSharingMode}
              onChange={(e) =>
                onUpdateSettings({
                  lineSharingMode: e.target.value as AppSettings['lineSharingMode'],
                })
              }
            >
              <option value="shared_personal">
                Es mi número personal y también el de la tienda
              </option>
              <option value="dedicated_store">
                Es un número solo para la tienda
              </option>
            </select>
          </div>

          <div className="toggle-row">
            <span className="toggle-row-title">
              No contestarle a los contactos guardados en tu agenda
              <span className="toggle-row-hint">Familia, amigos y conocidos los atendés vos.</span>
            </span>
            <label className="switch switch-green">
              <input
                type="checkbox"
                checked={settings.ignoreSavedContacts}
                onChange={(e) => onUpdateSettings({ ignoreSavedContacts: e.target.checked })}
              />
              <span className="switch-track" />
            </label>
          </div>

          <div className="toggle-row">
            <span className="toggle-row-title">
              No contestar en chats que ya tenías antes de conectar
              <span className="toggle-row-hint">El bot solo atiende conversaciones nuevas.</span>
            </span>
            <label className="switch switch-green">
              <input
                type="checkbox"
                checked={settings.ignorePreexistingChats}
                onChange={(e) => onUpdateSettings({ ignorePreexistingChats: e.target.checked })}
              />
              <span className="switch-track" />
            </label>
          </div>

          <div className="toggle-row">
            <span className="toggle-row-title">
              Esperar si solo dicen "Hola"
              <span className="toggle-row-hint">El bot espera a que digan qué buscan antes de contestar (útil si el número también es personal).</span>
            </span>
            <label className="switch switch-green">
              <input
                type="checkbox"
                checked={settings.silenceOnBareGreeting}
                onChange={(e) => onUpdateSettings({ silenceOnBareGreeting: e.target.checked })}
              />
              <span className="switch-track" />
            </label>
          </div>

          <details className="fold">
            <summary>
              Ajustes finos del bot<span className="fold-hint">(ya vienen bien configurados)</span>
            </summary>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, marginTop: 10 }}>
              <div className="field">
                <label title="Espera para juntar mensajes cortados antes de responder">Segundos que espera antes de contestar</label>
                <input
                  type="number"
                  min={2}
                  max={20}
                  className="input mono-input"
                  value={behaviorDraft.debounceSeconds}
                  onChange={(e) => setBehaviorDraft({ ...behaviorDraft, debounceSeconds: Number(e.target.value) })}
                />
              </div>
              <div className="field">
                <label title="Después de esta cantidad de respuestas, el chat pasa a vos">Respuestas del bot antes de pasarte el chat</label>
                <input
                  type="number"
                  min={1}
                  max={20}
                  className="input mono-input"
                  value={behaviorDraft.maxAutoRepliesPerChat}
                  onChange={(e) =>
                    setBehaviorDraft({ ...behaviorDraft, maxAutoRepliesPerChat: Number(e.target.value) })
                  }
                />
              </div>
              <div className="field">
                <label title="Un chat que pasó a vos vuelve al bot tras estas horas sin actividad (0 = nunca)">
                  Horas sin mensajes para que el bot vuelva (0 = nunca)
                </label>
                <input
                  type="number"
                  min={0}
                  max={720}
                  className="input mono-input"
                  value={behaviorDraft.sessionResumeHours}
                  onChange={(e) =>
                    setBehaviorDraft({ ...behaviorDraft, sessionResumeHours: Number(e.target.value) })
                  }
                />
              </div>
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button className="btn btn-sm" onClick={handleSaveBehavior}>
                Guardar
              </button>
            </div>
          </details>

          <form onSubmit={handleAddProtectedContact} style={{ marginTop: 12 }}>
            <label style={{ fontSize: '0.81rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: 6 }}>
              Números que el bot nunca contesta ({protectedContacts.length})
            </label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="input mono-input"
                placeholder="50499887766"
                value={newContactPhone}
                onChange={(e) => setNewContactPhone(e.target.value)}
              />
              <input
                className="input"
                placeholder="Nombre (Ej: Mama, Trabajo)"
                value={newContactLabel}
                onChange={(e) => setNewContactLabel(e.target.value)}
              />
              <button type="submit" className="btn btn-sm">
                <UserPlus size={14} />
                Agregar
              </button>
            </div>
          </form>

          {protectedContacts.length > 8 && (
            <div style={{ position: 'relative', marginTop: 10 }}>
              <Search
                size={13}
                style={{ position: 'absolute', left: 9, top: '50%', transform: 'translateY(-50%)', color: 'var(--text-muted)' }}
              />
              <input
                className="input"
                style={{ paddingLeft: 28 }}
                placeholder="Buscar por nombre o número"
                value={contactFilter}
                onChange={(e) => setContactFilter(e.target.value)}
              />
            </div>
          )}
          {filteredContacts.length > 0 && (
            <div
              style={{
                maxHeight: 220,
                overflowY: 'auto',
                marginTop: 10,
                border: '1px solid var(--border-subtle)',
                borderRadius: 5,
                padding: '6px 10px',
                background: 'var(--bg-input)',
              }}
            >
              {filteredContacts.map((c) => (
                <div
                  key={c.jidOrPhone}
                  style={{
                    display: 'flex',
                    justifyContent: 'space-between',
                    alignItems: 'center',
                    fontSize: '0.79rem',
                    padding: '4px 0',
                    borderBottom: '1px solid var(--border-subtle)',
                  }}
                >
                  <span>
                    <strong>{c.label}</strong>{' '}
                    <code style={{ color: 'var(--text-muted)' }}>({c.jidOrPhone})</code>
                  </span>
                  <button
                    className="btn btn-sm"
                    style={{ padding: '2px 6px' }}
                    onClick={() => handleRemoveProtectedContact(c.jidOrPhone)}
                  >
                    <Trash2 size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <BellRing size={18} color="#cfa032" />
              Avisos a tu celular
            </div>
            <button
              className="btn btn-sm btn-gold"
              onClick={handleTestNotification}
              disabled={testingAlert}
            >
              <BellRing size={14} />
              {testingAlert ? 'Enviando...' : 'Mandar aviso de prueba'}
            </button>
          </div>

          <div
            style={{
              background: status.alerts.anyEffective ? 'var(--ok-soft)' : 'var(--danger-soft)',
              border: `1px solid ${status.alerts.anyEffective ? 'var(--ok-border)' : 'var(--danger-border)'}`,
              color: status.alerts.anyEffective ? 'var(--ok-text)' : 'var(--danger-text)',
              borderRadius: 5,
              padding: '10px 12px',
              marginBottom: 12,
              fontSize: '0.8rem',
            }}
          >
            {status.alerts.anyEffective ? (
              <div style={{ fontWeight: 700 }}>
                Cuando el bot te pase un chat, te avisa
                {status.alerts.whatsappGroup.active && settings.whatsappAlertGroupName
                  ? ` en el grupo "${settings.whatsappAlertGroupName}"`
                  : status.alerts.directWhatsapp.active
                  ? ' en tu WhatsApp personal'
                  : ''}
                .
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 6, fontWeight: 700 }}>
                <TriangleAlert size={15} style={{ flexShrink: 0 }} />
                {status.alerts.warning}
              </div>
            )}
            {status.alerts.notice && (
              <div style={{ marginTop: 6, fontWeight: 700, color: 'var(--warn-text)' }}>{status.alerts.notice}</div>
            )}
            <details style={{ marginTop: 6 }}>
              <summary style={{ cursor: 'pointer', fontSize: '0.76rem', opacity: 0.85 }}>Ver detalle</summary>
              <div style={{ marginTop: 4 }}>WhatsApp personal: {status.alerts.directWhatsapp.note}</div>
              <div>Grupo: {status.alerts.whatsappGroup.note}</div>
              {settings.ntfyEnabled && <div>App ntfy: {status.alerts.ntfy.note}</div>}
            </details>
          </div>

          <div className="toggle-row">
            <span className="toggle-row-title">
              Avisarme también a mi WhatsApp personal
            </span>
            <label className="switch switch-green">
              <input
                type="checkbox"
                checked={settings.directWhatsappAlertEnabled}
                onChange={(e) =>
                  onUpdateSettings({ directWhatsappAlertEnabled: e.target.checked })
                }
              />
              <span className="switch-track" />
            </label>
          </div>

          {settings.directWhatsappAlertEnabled && (
            <div className="field" style={{ marginTop: 10 }}>
              <label>Tu número personal (donde te llegan las alertas)</label>
              <div style={{ display: 'flex', gap: 8 }}>
                <input
                  className="input mono-input"
                  value={ownerPersonalDraft}
                  onChange={(e) => setOwnerPersonalDraft(e.target.value)}
                  placeholder="50499051844"
                />
                <button
                  className="btn btn-sm"
                  onClick={() =>
                    onUpdateSettings({
                      ownerPersonalWhatsapp: ownerPersonalDraft.replace(/[^\d]/g, ''),
                    }).then(() => showNotice('ok', 'Número personal guardado.'))
                  }
                >
                  Guardar
                </button>
              </div>
            </div>
          )}

          <div className="field" style={{ marginTop: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label>Grupo de WhatsApp donde llegan los avisos</label>
              <button
                className="btn btn-sm"
                onClick={handleLoadGroups}
                disabled={loadingGroups || whatsapp.state !== 'connected'}
              >
                <RefreshCw size={13} />
                {loadingGroups ? 'Buscando...' : 'Buscar mis grupos'}
              </button>
            </div>

            {groups.length > 0 ? (
              <select
                className="select"
                value={settings.whatsappAlertGroupId}
                onChange={(e) => {
                  const found = groups.find((g) => g.id === e.target.value);
                  onUpdateSettings({
                    whatsappAlertGroupId: e.target.value,
                    whatsappAlertGroupName: found?.subject || '',
                  });
                }}
              >
                <option value="">-- Ninguno --</option>
                {groups.map((g) => (
                  <option key={g.id} value={g.id}>
                    {g.subject} ({g.size})
                  </option>
                ))}
              </select>
            ) : (
              <input
                className="input"
                readOnly
                value={
                  settings.whatsappAlertGroupName
                    ? `Activo: ${settings.whatsappAlertGroupName}`
                    : 'Sin grupo seleccionado'
                }
              />
            )}
          </div>

          <details className="fold" open={settings.ntfyEnabled}>
            <summary>
              Otra forma de recibir avisos<span className="fold-hint">(opcional)</span>
            </summary>
          <div className="toggle-row" style={{ marginTop: 6 }}>
            <span className="toggle-row-title">Usar también la app ntfy</span>
            <label className="switch switch-green">
              <input
                type="checkbox"
                checked={settings.ntfyEnabled}
                onChange={(e) => onUpdateSettings({ ntfyEnabled: e.target.checked })}
              />
              <span className="switch-track" />
            </label>
          </div>

          {settings.ntfyEnabled && (
            <div className="field" style={{ marginTop: 8 }}>
              <label>Canal ntfy</label>
              <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                <input
                  className="input mono-input"
                  value={ntfyTopicDraft}
                  onChange={(e) => setNtfyTopicDraft(e.target.value)}
                />
                <button className="btn btn-sm" onClick={handleSaveNtfyTopic}>
                  Guardar
                </button>
                <a
                  href={`https://ntfy.sh/${encodeURIComponent(ntfyTopicDraft.trim())}`}
                  target="_blank"
                  rel="noreferrer"
                  className="btn btn-sm"
                  style={{ textDecoration: 'none' }}
                >
                  Web <ExternalLink size={12} />
                </a>
              </div>
              <div className="field-hint" style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'center' }}>
                <span>
                  {status.ntfyTopicIsPublic
                    ? 'Este canal de ejemplo es público: cualquiera que lo conozca puede leer tus alertas.'
                    : 'Quien conozca este nombre puede leer las alertas: no lo compartas.'}
                </span>
                <button className="btn btn-sm" onClick={() => setNtfyTopicDraft(newPrivateNtfyTopic())}>
                  Generar canal privado
                </button>
              </div>
            </div>
          )}
          </details>

          <div className="toggle-row" style={{ marginTop: 6 }}>
            <span className="toggle-row-title">
              Marcar el chat como "no leído" cuando te lo pasa
              <span className="toggle-row-hint">Así lo ves resaltado en tu WhatsApp.</span>
            </span>
            <label className="switch switch-green">
              <input
                type="checkbox"
                checked={settings.markChatUnreadOnHandoff}
                onChange={(e) => onUpdateSettings({ markChatUnreadOnHandoff: e.target.checked })}
              />
              <span className="switch-track" />
            </label>
          </div>
        </div>
      </div>
    </>
  );
};
