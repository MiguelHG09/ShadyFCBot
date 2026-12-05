import React, { useState } from 'react';
import { Eraser, FlaskConical, Send, ShieldAlert } from 'lucide-react';
import { apiRequest } from '../api';

interface SimTurn {
  role: 'customer' | 'bot' | 'system';
  text: string;
}

interface LastEvalInspection {
  decision: string;
  matchedGuideTitles: string[];
  orderSummary: string;
  reasonNote: string;
  engineUsed: string;
}

const PRESET_SCENARIOS = [
  {
    label: 'Fan vs Jugador',
    text: 'Hola ShadyFC! Que diferencia tienen entre la camisa version fan y la version jugador?',
    personal: false,
  },
  {
    label: 'Precios + Promo Dupla',
    text: 'Buenas bro, en cuanto salen las camisas y tenes promo si llevo dos?',
    personal: false,
  },
  {
    label: 'Envío a SPS',
    text: 'Hacen envios a San Pedro Sula y que metodos de pago aceptan?',
    personal: false,
  },
  {
    label: 'Intento de Orden',
    text: 'Quiero pedir la del Barca de Pedri en talla M version jugador, pasame cuenta de BAC para apartarla',
    personal: false,
  },
  {
    label: 'Saludo seco',
    text: 'Hola',
    personal: false,
  },
  {
    label: 'Mensaje Personal',
    text: 'Mae Daniel vas a conectarte a jugar hoy en la noche o seguis con chamba?',
    personal: false,
  },
];

export const SimulatorView: React.FC = () => {
  const [turns, setTurns] = useState<SimTurn[]>([
    {
      role: 'system',
      text: 'Escribí como si fueras un cliente, o tocá un ejemplo de arriba. Nada de esto se manda por WhatsApp.',
    },
  ]);
  const [input, setInput] = useState('');
  const [simulatePersonalSaved, setSimulatePersonalSaved] = useState(false);
  const [loading, setLoading] = useState(false);
  const [inspection, setInspection] = useState<LastEvalInspection | null>(null);

  const sendMessage = async (overrideText?: string, forcePersonalFlag?: boolean) => {
    const msgText = (overrideText ?? input).trim();
    if (!msgText || loading) return;

    const personalFlag = forcePersonalFlag ?? simulatePersonalSaved;
    if (!overrideText) setInput('');

    const historyForApi = turns
      .filter((t) => t.role === 'customer' || t.role === 'bot')
      .map((t) => ({
        role: t.role === 'customer' ? ('user' as const) : ('assistant' as const),
        content: t.text,
      }));

    const isFirstBotReply = !turns.some((t) => t.role === 'bot');

    setTurns((prev) => [...prev, { role: 'customer', text: msgText }]);
    setLoading(true);

    try {
      const res = await apiRequest<{
        decision: string;
        replyText: string;
        matchedGuideTitles: string[];
        orderSummary: string;
        reasonNote: string;
        engineUsed: string;
      }>('/api/simulator/chat', {
        method: 'POST',
        body: JSON.stringify({
          message: msgText,
          history: historyForApi,
          isFirstReply: isFirstBotReply,
          simulatePersonalContact: personalFlag,
        }),
      });

      setInspection({
        decision: res.decision,
        matchedGuideTitles: res.matchedGuideTitles || [],
        orderSummary: res.orderSummary || '',
        reasonNote: res.reasonNote || '',
        engineUsed: res.engineUsed || 'local',
      });

      const nextTurns: SimTurn[] = [];
      if (res.replyText) {
        nextTurns.push({ role: 'bot', text: res.replyText });
      }
      if (res.decision === 'ignored_personal' || res.decision === 'ignored_ambiguous') {
        nextTurns.push({
          role: 'system',
          text: `Silencio en WhatsApp: ${res.reasonNote}`,
        });
      } else if (res.decision === 'handoff_order' || res.decision === 'handoff_unknown') {
        nextTurns.push({
          role: 'system',
          text: `En WhatsApp real: te llegaría la alerta y el bot se calla en ese chat hasta que lo atiendas. Resumen: "${res.orderSummary}"`,
        });
      }

      setTurns((prev) => [...prev, ...nextTurns]);
    } catch (err) {
      setTurns((prev) => [
        ...prev,
        {
          role: 'system',
          text: `${err instanceof Error ? err.message : 'Error consultando el motor IA'}`,
        },
      ]);
    } finally {
      setLoading(false);
    }
  };

  const resetChat = () => {
    setTurns([
      {
        role: 'system',
        text: 'Chat reiniciado.',
      },
    ]);
    setInspection(null);
  };

  return (
    <>
      <div className="card" style={{ padding: '12px 16px' }}>
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
            flexWrap: 'wrap',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 7, flexWrap: 'wrap' }}>
            <span style={{ fontSize: '0.8rem', fontWeight: 700, color: 'var(--text-secondary)' }}>
              <FlaskConical size={14} style={{ verticalAlign: 'middle', marginRight: 5 }} />
              Ejemplos:
            </span>
            {PRESET_SCENARIOS.map((sc) => (
              <button
                key={sc.label}
                className="btn btn-sm"
                disabled={loading}
                onClick={() => sendMessage(sc.text, sc.personal)}
              >
                {sc.label}
              </button>
            ))}
          </div>

          <button className="btn btn-sm" onClick={resetChat}>
            <Eraser size={14} />
            Limpiar
          </button>
        </div>
      </div>

      <div className="simulator-layout">
        <div className="chat-window">
          <div className="chat-window-header">
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <img
                src="/shadyfc-logo.png"
                alt="ShadyFC"
                style={{ width: 30, height: 30, borderRadius: '50%' }}
              />
              <div>
                <div style={{ fontSize: '0.88rem', fontWeight: 700 }}>
                  Prueba del bot (no se envía nada)
                </div>
                <div style={{ fontSize: '0.72rem', color: '#8f9bb3' }}>
                  {loading ? 'Escribiendo...' : 'Listo'}
                </div>
              </div>
            </div>

            <label
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 6,
                fontSize: '0.75rem',
                cursor: 'pointer',
                color: '#d8dfed',
              }}
            >
              <input
                type="checkbox"
                checked={simulatePersonalSaved}
                onChange={(e) => setSimulatePersonalSaved(e.target.checked)}
              />
              Como si fuera un contacto de tu agenda
            </label>
          </div>

          <div className="chat-messages">
            {turns.map((t, idx) => (
              <div
                key={idx}
                className={`bubble ${
                  t.role === 'customer'
                    ? 'customer'
                    : t.role === 'bot'
                    ? 'bot'
                    : 'system-note'
                }`}
              >
                {t.text}
              </div>
            ))}
          </div>

          <form
            className="chat-input-bar"
            onSubmit={(e) => {
              e.preventDefault();
              void sendMessage();
            }}
          >
            <input
              className="input"
              placeholder="Escribí como si fueras un cliente..."
              value={input}
              onChange={(e) => setInput(e.target.value)}
              disabled={loading}
            />
            <button type="submit" className="btn btn-primary" disabled={loading || !input.trim()}>
              <Send size={15} />
              Enviar
            </button>
          </form>
        </div>

        <div className="card">
          <div className="card-header">
            <div className="card-title">
              <ShieldAlert size={17} color="#3b7ff0" />
              Por qué respondió así
            </div>
          </div>

          {!inspection ? (
            <p style={{ fontSize: '0.84rem', color: 'var(--text-muted)' }}>
              Mandá un mensaje y aquí vas a ver qué guía usó y por qué decidió responder (o pasarte el chat).
            </p>
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12, fontSize: '0.84rem' }}>
              <div>
                <div className="guide-box-label">Accion</div>
                <span className="tag tag-cobalt">{inspection.decision}</span>
                <span className="tag" style={{ marginLeft: 7 }}>
                  Motor: {inspection.engineUsed}
                </span>
              </div>

              <div className="guide-box">
                <div className="guide-box-label">Motivo</div>
                <p>{inspection.reasonNote}</p>
              </div>

              <div>
                <div className="guide-box-label">Guías que usó</div>
                {inspection.matchedGuideTitles.length === 0 ? (
                  <p style={{ color: 'var(--text-muted)' }}>Ninguna</p>
                ) : (
                  <div className="chips-wrap">
                    {inspection.matchedGuideTitles.map((title) => (
                      <span key={title} className="tag tag-ok">
                        {title}
                      </span>
                    ))}
                  </div>
                )}
              </div>

              {inspection.orderSummary && (
                <div
                  style={{
                    background: 'var(--gold-soft)',
                    border: '1px solid var(--gold-border)',
                    borderRadius: 5,
                    padding: 11,
                  }}
                >
                  <div className="guide-box-label" style={{ color: 'var(--gold-text)' }}>
                    Resumen que te llegaría al celular
                  </div>
                  <p style={{ fontWeight: 600, color: 'var(--text-main)' }}>
                    {inspection.orderSummary}
                  </p>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </>
  );
};
