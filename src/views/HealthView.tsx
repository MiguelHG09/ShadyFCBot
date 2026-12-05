import React, { useState } from 'react';
import { CheckCircle2, CircleX, FlaskConical, RefreshCw, TriangleAlert } from 'lucide-react';
import { apiRequest, type SelfTestItem } from '../api';

type TabKey = 'dashboard' | 'guides' | 'persona' | 'whatsapp' | 'simulator' | 'health';

interface Props {
  health: SelfTestItem[] | null;
  onRefreshHealth: () => Promise<void>;
  onRefreshAll: (validate?: boolean) => Promise<void>;
  onNavigate: (tab: TabKey) => void;
  showNotice: (type: 'ok' | 'error', text: string) => void;
}

const GROUP_LABEL: Record<SelfTestItem['group'], string> = {
  conexion: 'Conexión',
  respuestas: 'Respuestas',
  avisos: 'Avisos',
  sistema: 'Sistema',
};

const TONE: Record<SelfTestItem['status'], { color: string; bg: string; border: string }> = {
  ok: { color: 'var(--ok-text)', bg: 'var(--ok-soft)', border: 'var(--ok-border)' },
  warn: { color: 'var(--warn-text)', bg: 'var(--warn-soft)', border: 'var(--warn-border)' },
  fail: { color: 'var(--danger-text)', bg: 'var(--danger-soft)', border: 'var(--danger-border)' },
};

const FULL_RESULT_TTL_MS = 10 * 60_000;

export const HealthView: React.FC<Props> = ({ health, onRefreshHealth, onRefreshAll, onNavigate, showNotice }) => {
  const [full, setFull] = useState<{ items: SelfTestItem[]; at: number } | null>(null);
  const [running, setRunning] = useState(false);
  const [fixing, setFixing] = useState<string | null>(null);

  const showingFull = full !== null && Date.now() - full.at < FULL_RESULT_TTL_MS;
  const items = showingFull ? full.items : health;

  const runFullTest = async () => {
    setRunning(true);
    try {
      const r = await apiRequest<{ items: SelfTestItem[] }>('/api/system/self-test', { method: 'POST' });
      setFull({ items: r.items, at: Date.now() });
      await onRefreshAll(false);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'No se pudo completar la prueba');
    } finally {
      setRunning(false);
    }
  };

  const applyFix = async (item: SelfTestItem) => {
    const fix = item.fix;
    if (!fix) return;
    if (fix.type === 'navigate') {
      onNavigate(fix.tab);
      return;
    }
    setFixing(item.id);
    try {
      await apiRequest(fix.url, { method: fix.method, body: fix.body ? JSON.stringify(fix.body) : undefined });
      setFull(null);
      await Promise.all([onRefreshHealth(), onRefreshAll(false)]);
      showNotice('ok', 'Listo, ya quedó.');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'No se pudo aplicar el arreglo');
    } finally {
      setFixing(null);
    }
  };

  if (!items) {
    return (
      <div className="card">
        <p style={{ color: 'var(--text-secondary)' }}>Revisando el estado de ShadyFC...</p>
      </div>
    );
  }

  const problems = items
    .filter((i) => i.status !== 'ok')
    .sort((a, b) => (a.status === b.status ? 0 : a.status === 'fail' ? -1 : 1));
  const okItems = items.filter((i) => i.status === 'ok');
  const hasFail = problems.some((p) => p.status === 'fail');
  const headline =
    problems.length === 0
      ? 'Todo listo para atender'
      : problems.length === 1
      ? 'Hay 1 cosa para revisar'
      : `Hay ${problems.length} cosas para revisar`;
  const headTone = problems.length === 0 ? TONE.ok : hasFail ? TONE.fail : TONE.warn;
  const HeadIcon = problems.length === 0 ? CheckCircle2 : hasFail ? CircleX : TriangleAlert;

  return (
    <>
      <div className="card" style={{ borderLeft: `4px solid ${headTone.color}` }}>
        <div className="card-header" style={{ marginBottom: 6 }}>
          <div className="card-title" style={{ fontSize: '1.05rem', color: headTone.color }}>
            <HeadIcon size={20} />
            {headline}
          </div>
          <button className="btn btn-primary btn-sm" onClick={runFullTest} disabled={running}>
            <FlaskConical size={14} />
            {running ? 'Probando... (hasta 1 minuto)' : 'Prueba completa'}
          </button>
        </div>
        <p style={{ fontSize: '0.83rem', color: 'var(--text-secondary)', margin: 0 }}>
          {showingFull
            ? 'Resultado de la prueba completa: se probó una respuesta real de la IA y se mandó una alerta de prueba a tu celular.'
            : 'Esto se revisa solo, a cada rato. "Prueba completa" además le hace una pregunta real a la IA y te manda una alerta de prueba al celular.'}
          {showingFull && (
            <button
              className="btn btn-sm"
              style={{ marginLeft: 8, padding: '1px 8px' }}
              onClick={() => {
                setFull(null);
                void onRefreshHealth();
              }}
            >
              <RefreshCw size={12} /> Ver estado en vivo
            </button>
          )}
        </p>
      </div>

      {problems.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 16 }}>
          {problems.map((item) => {
            const tone = TONE[item.status];
            const Icon = item.status === 'fail' ? CircleX : TriangleAlert;
            return (
              <div
                key={item.id}
                className="card"
                style={{ marginBottom: 0, borderLeft: `4px solid ${tone.color}`, display: 'flex', gap: 12, alignItems: 'center' }}
              >
                <Icon size={20} color={tone.color} style={{ flexShrink: 0 }} />
                <div style={{ flex: 1 }}>
                  <div style={{ display: 'flex', gap: 8, alignItems: 'baseline', flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: '0.92rem' }}>{item.label}</strong>
                    <span style={{ fontSize: '0.72rem', color: 'var(--text-muted)' }}>{GROUP_LABEL[item.group]}</span>
                  </div>
                  <div style={{ fontSize: '0.85rem', color: 'var(--text-secondary)', marginTop: 3 }}>{item.detail}</div>
                </div>
                {item.fix && (
                  <button className="btn btn-sm" disabled={fixing !== null || running} onClick={() => applyFix(item)}>
                    {fixing === item.id ? 'Aplicando...' : item.fix.label}
                  </button>
                )}
              </div>
            );
          })}
        </div>
      )}

      {okItems.length > 0 && (
        <div className="card">
          <div className="card-header" style={{ marginBottom: 10 }}>
            <div className="card-title" style={{ color: 'var(--ok-text)' }}>
              <CheckCircle2 size={17} />
              Funciona bien ({okItems.length})
            </div>
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 10 }}>
            {okItems.map((item) => (
              <div
                key={item.id}
                style={{ padding: '8px 10px', borderRadius: 5, background: 'var(--bg-input)', border: '1px solid var(--border-subtle)' }}
              >
                <div style={{ fontSize: '0.82rem', fontWeight: 700, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <CheckCircle2 size={13} color="var(--ok-text)" />
                  {item.label}
                </div>
                <div style={{ fontSize: '0.77rem', color: 'var(--text-secondary)', marginTop: 2 }}>{item.detail}</div>
              </div>
            ))}
          </div>
        </div>
      )}
    </>
  );
};
