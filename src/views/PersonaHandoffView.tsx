import React, { useState } from 'react';
import { Handshake, MessageSquareQuote, Save, UserCheck } from 'lucide-react';
import type { AppSettings } from '../api';

interface Props {
  settings: AppSettings;
  onUpdateSettings: (partial: Partial<AppSettings>) => Promise<void>;
  showNotice: (type: 'ok' | 'error', text: string) => void;
}

export const PersonaHandoffView: React.FC<Props> = ({
  settings,
  onUpdateSettings,
  showNotice,
}) => {
  const [draft, setDraft] = useState({
    transparencyMode: settings.transparencyMode,
    teamModePrompt:
      settings.teamModePrompt ||
      'Atende como miembro real del equipo de ShadyFC. Saluda relajado ("Que tal amigo", "Buenas bro"), ve directo a resolver su duda y nunca digas que sos un asistente automatizado.',
    aiIntroTemplate: settings.aiIntroTemplate,
    toneGuidance: settings.toneGuidance,
    signaturePhrases: settings.signaturePhrases,
    handoffSendBridgeMessage: settings.handoffSendBridgeMessage,
    handoffGuidance: settings.handoffGuidance,
  });
  const [newPhrase, setNewPhrase] = useState('');
  const [saving, setSaving] = useState(false);

  const addPhrase = () => {
    const clean = newPhrase.trim();
    if (!clean) return;
    if (!draft.signaturePhrases.includes(clean)) {
      setDraft({ ...draft, signaturePhrases: [...draft.signaturePhrases, clean] });
    }
    setNewPhrase('');
  };

  const removePhrase = (phrase: string) => {
    setDraft({
      ...draft,
      signaturePhrases: draft.signaturePhrases.filter((p) => p !== phrase),
    });
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onUpdateSettings(draft);
      showNotice('ok', 'Configuracion de tono y cierre guardada.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <>
      <div className="grid-2">
        {/* Paso 1: Conserva mini descripciones en las cajas + caja propia para AMBOS modos */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <UserCheck size={18} color="#3b7ff0" />
              1. Como preferis que se presente ante el cliente?
            </div>
          </div>

          <div className="choice-grid">
            <div
              className={`choice-card ${draft.transparencyMode === 'team_member' ? 'selected' : ''}`}
              onClick={() => setDraft({ ...draft, transparencyMode: 'team_member' })}
            >
              <div className="choice-card-top">
                <span className="choice-card-title">
                  Contestar como equipo de ShadyFC
                </span>
                <span className="tag tag-cobalt">Natural</span>
              </div>
              <p>
                Responde directo y humano a precios, versiones y envios como parte de la tienda, y al detectar compra te pasa el chat.
              </p>
            </div>

            <div
              className={`choice-card ${draft.transparencyMode === 'ai_assistant' ? 'selected' : ''}`}
              onClick={() => setDraft({ ...draft, transparencyMode: 'ai_assistant' })}
            >
              <div className="choice-card-top">
                <span className="choice-card-title">
                  Presentarse como Asistente IA al inicio
                </span>
                <span className="tag tag-promo">Dice que es IA</span>
              </div>
              <p>
                Avisa en el primer mensaje que es el asistente rapido de ShadyFC para dudas iniciales y que luego lo atiende alguien del equipo.
              </p>
            </div>
          </div>

          {draft.transparencyMode === 'team_member' ? (
            <div className="field" style={{ marginTop: 14 }}>
              <label>Tono y postura al contestar como equipo de ShadyFC</label>
              <textarea
                className="textarea"
                style={{ minHeight: 92 }}
                value={draft.teamModePrompt}
                onChange={(e) => setDraft({ ...draft, teamModePrompt: e.target.value })}
              />
            </div>
          ) : (
            <div className="field" style={{ marginTop: 14 }}>
              <label>Mensaje de presentación y tono como asistente</label>
              <textarea
                className="textarea"
                style={{ minHeight: 92 }}
                value={draft.aiIntroTemplate}
                onChange={(e) => setDraft({ ...draft, aiIntroTemplate: e.target.value })}
              />
            </div>
          )}
        </div>

        {/* Paso 2: Reglas Generales de Escritura y Frases */}
        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <MessageSquareQuote size={18} color="#3b7ff0" />
              2. Estilo de escritura y frases propias
            </div>
          </div>

          <div className="field">
            <label>Reglas generales de vocabulario</label>
            <textarea
              className="textarea"
              style={{ minHeight: 112 }}
              value={draft.toneGuidance}
              onChange={(e) => setDraft({ ...draft, toneGuidance: e.target.value })}
            />
          </div>

          <div className="field">
            <label>Frases habituales de ShadyFC</label>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                className="input"
                placeholder='Ej: "Te comento amigo...", "A la orden bro"'
                value={newPhrase}
                onChange={(e) => setNewPhrase(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), addPhrase())}
              />
              <button type="button" className="btn" onClick={addPhrase}>
                Agregar
              </button>
            </div>
            <div className="chips-wrap">
              {draft.signaturePhrases.map((p) => (
                <span key={p} className="chip-item">
                  "{p}"
                  <button onClick={() => removePhrase(p)}>x</button>
                </span>
              ))}
            </div>
          </div>
        </div>
      </div>

      {/* Paso 3: Cierre y Handoff */}
      <div className="card">
        <div className="card-header">
          <div className="card-title">
            <Handshake size={18} color="#cfa032" />
            3. Pase al equipo al detectar intención de compra
          </div>
          <button className="btn btn-primary" onClick={handleSave} disabled={saving}>
            <Save size={15} />
            {saving ? 'Guardando...' : 'Guardar cambios'}
          </button>
        </div>

        <div className="toggle-row">
          <span className="toggle-row-title">
            Enviar mensaje de cierre adaptado antes de pasarte al cliente
          </span>
          <label className="switch switch-green">
            <input
              type="checkbox"
              checked={draft.handoffSendBridgeMessage}
              onChange={(e) =>
                setDraft({ ...draft, handoffSendBridgeMessage: e.target.checked })
              }
            />
            <span className="switch-track" />
          </label>
        </div>

        {draft.handoffSendBridgeMessage && (
          <div className="field" style={{ marginTop: 12 }}>
            <label>Cómo avisa que alguien del equipo sigue la conversación</label>
            <textarea
              className="textarea"
              style={{ minHeight: 84 }}
              value={draft.handoffGuidance}
              onChange={(e) => setDraft({ ...draft, handoffGuidance: e.target.value })}
            />
          </div>
        )}
      </div>
    </>
  );
};
