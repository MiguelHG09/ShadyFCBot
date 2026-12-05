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
  Shield,
  Trash2,
  UserPlus,
} from 'lucide-react';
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
    showNotice('ok', 'Enlace wa.me guardado.');
  };

  const handleCopyLink = async () => {
    if (!waPreview.url) return;
    await navigator.clipboard.writeText(waPreview.url);
    showNotice('ok', 'Enlace copiado al portapapeles.');
  };

  const handleConnectQr = async () => {
    await apiRequest('/api/whatsapp/connect', { method: 'POST' });
    await onRefreshStatus();
  };

  const handleDisconnect = async () => {
    await apiRequest('/api/whatsapp/disconnect', { method: 'POST' });
    await onRefreshStatus();
  };

  const handleUnlinkSwitchNumber = async () => {
    if (
      !window.confirm(
        'Desvincular el telefono actual para conectar otro numero o WhatsApp Business? Tus guias no se borraran.'
      )
    ) {
      return;
    }
    await apiRequest('/api/whatsapp/unlink', { method: 'POST' });
    await onRefreshStatus();
    showNotice('ok', 'Numero desvinculado.');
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
        ntfyOk: boolean;
        ntfyError: string;
        whatsappGroupSent: boolean;
      }>('/api/notifications/test', { method: 'POST' });

      const parts: string[] = [];
      if (res.directWhatsappSent) parts.push('WhatsApp Personal');
      if (res.whatsappGroupSent) parts.push('Grupo de WhatsApp');
      if (res.ntfyOk) parts.push('ntfy');

      if (parts.length > 0) {
        showNotice('ok', `Alerta de prueba enviada por: ${parts.join(' + ')}.`);
      } else {
        showNotice(
          'error',
          'Vincula primero el WhatsApp Business (o activa ntfy) para enviar la alerta de prueba.'
        );
      }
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

  const handleRemoveProtectedContact = async (id: string) => {
    await apiRequest(`/api/protected-contacts/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    await onRefreshContacts();
  };

  return (
    <>
      <div className="grid-2">
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <QrCode size={18} color="#219653" />
              Conexion WhatsApp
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
              Linea activa: +{whatsapp.connectedPhone} ({whatsapp.connectedName})
            </div>
          ) : whatsapp.state === 'qr_ready' && whatsapp.qrDataUrl ? (
            <div style={{ textAlign: 'center', margin: '8px 0 14px' }}>
              <div className="qr-frame">
                <img src={whatsapp.qrDataUrl} alt="QR WhatsApp" width={220} height={220} />
                <span style={{ fontSize: '0.76rem', fontWeight: 700 }}>
                  WhatsApp - Dispositivos vinculados - Vincular
                </span>
              </div>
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
              Sin sesion activa. Presiona Generar QR cuando quieras vincular el celular.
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
                Generar QR
              </button>
            ) : (
              <button className="btn" onClick={handleDisconnect}>
                Pausar Conexion
              </button>
            )}

            <button className="btn btn-danger" onClick={handleUnlinkSwitchNumber}>
              <LogOut size={15} />
              Desvincular / Cambiar Numero
            </button>
          </div>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <Link2 size={18} color="#3b7ff0" />
              Enlace wa.me para @shadyfc.hn
            </div>
          </div>

          <div className="field">
            <label>Numero de tienda (con codigo de pais)</label>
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
              Copiar Link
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
                Descargar QR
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
              Escudo de Privacidad ({settings.ownerName})
            </div>
          </div>

          <div className="field">
            <label>Modo de linea</label>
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
                Numero Compartido (Personal + Tienda ShadyFC)
              </option>
              <option value="dedicated_store">
                Numero Exclusivo de Tienda
              </option>
            </select>
          </div>

          <div className="toggle-row">
            <span className="toggle-row-title">Ignorar contactos guardados en agenda</span>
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
            <span className="toggle-row-title">Silencio ante un "Hola" seco sin contexto</span>
            <label className="switch switch-green">
              <input
                type="checkbox"
                checked={settings.silenceOnBareGreeting}
                onChange={(e) => onUpdateSettings({ silenceOnBareGreeting: e.target.checked })}
              />
              <span className="switch-track" />
            </label>
          </div>

          <form onSubmit={handleAddProtectedContact} style={{ marginTop: 12 }}>
            <label style={{ fontSize: '0.81rem', fontWeight: 600, color: 'var(--text-secondary)', display: 'block', marginBottom: 6 }}>
              Contactos personales excluidos ({protectedContacts.length})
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

          {protectedContacts.length > 0 && (
            <div
              style={{
                maxHeight: 145,
                overflowY: 'auto',
                marginTop: 10,
                border: '1px solid var(--border-subtle)',
                borderRadius: 5,
                padding: '6px 10px',
                background: 'var(--bg-input)',
              }}
            >
              {protectedContacts.slice(0, 30).map((c) => (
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
              Alertas de Orden al Celular
            </div>
            <button
              className="btn btn-sm btn-gold"
              onClick={handleTestNotification}
              disabled={testingAlert}
            >
              <BellRing size={14} />
              {testingAlert ? 'Enviando...' : 'Probar Alerta'}
            </button>
          </div>

          <div className="toggle-row">
            <span className="toggle-row-title">
              Enviar resumen al WhatsApp Personal de Daniel (desde WhatsApp Business)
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
              <label>Numero de WhatsApp Personal donde recibe alertas</label>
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
                    }).then(() => showNotice('ok', 'Numero personal de alertas guardado.'))
                  }
                >
                  Guardar
                </button>
              </div>
            </div>
          )}

          <div className="field" style={{ marginTop: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
              <label>Grupo privado en WhatsApp (opcional)</label>
              <button
                className="btn btn-sm"
                onClick={handleLoadGroups}
                disabled={loadingGroups || whatsapp.state !== 'connected'}
              >
                <RefreshCw size={13} />
                {loadingGroups ? 'Cargando...' : 'Cargar grupos'}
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

          <div className="toggle-row" style={{ marginTop: 6 }}>
            <span className="toggle-row-title">Usar tambien app ntfy (opcional para despues)</span>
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
            </div>
          )}

          <div className="toggle-row" style={{ marginTop: 6 }}>
            <span className="toggle-row-title">Marcar chat como No leido al transferir</span>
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
