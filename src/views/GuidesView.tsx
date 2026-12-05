import React, { useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Edit3,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  apiRequest,
  type GuideCard,
  type GuideCategory,
  type GuideConflict,
} from '../api';

interface Props {
  guides: GuideCard[];
  conflicts: GuideConflict[];
  maxActive: number;
  onChanged: (guides: GuideCard[], conflicts: GuideConflict[]) => void;
  showNotice: (type: 'ok' | 'error', text: string) => void;
}

const CATEGORY_LABELS: Record<GuideCategory, string> = {
  productos: 'Productos',
  precios: 'Precios',
  envios: 'Envios',
  pagos: 'Pagos',
  promos: 'Promo',
  otro: 'General',
};

function getLocalToday(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
    d.getDate()
  ).padStart(2, '0')}`;
}

function computeScheduleStatus(
  g: GuideCard,
  today: string
): 'active' | 'paused' | 'scheduled' | 'expired' {
  if (!g.enabled) return 'paused';
  if (g.scheduleStart && today < g.scheduleStart) return 'scheduled';
  if (g.scheduleEnd && today > g.scheduleEnd) return 'expired';
  return 'active';
}

export const GuidesView: React.FC<Props> = ({
  guides,
  conflicts,
  maxActive,
  onChanged,
  showNotice,
}) => {
  const [filter, setFilter] = useState<'all' | 'active' | 'paused' | 'scheduled'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [useDateRange, setUseDateRange] = useState(false);

  const [form, setForm] = useState({
    title: '',
    category: 'productos' as GuideCategory,
    whenCustomerAsks: '',
    replyKnowledge: '',
    isSeasonalPromo: false,
    scheduleStart: '',
    scheduleEnd: '',
    enabled: true,
  });

  const today = getLocalToday();
  const activeCount = guides.filter((g) => computeScheduleStatus(g, today) === 'active').length;
  const pct = Math.min(100, Math.round((activeCount / maxActive) * 100));

  const filteredGuides = guides.filter((g) => {
    const st = computeScheduleStatus(g, today);
    if (filter === 'active') return st === 'active';
    if (filter === 'paused') return st === 'paused' || st === 'expired';
    if (filter === 'scheduled') return Boolean(g.scheduleStart || g.scheduleEnd || g.isSeasonalPromo);
    return true;
  });

  const openCreateModal = () => {
    setEditingId(null);
    setUseDateRange(false);
    setForm({
      title: '',
      category: 'productos',
      whenCustomerAsks: '',
      replyKnowledge: '',
      isSeasonalPromo: false,
      scheduleStart: '',
      scheduleEnd: '',
      enabled: activeCount < maxActive,
    });
    setModalOpen(true);
  };

  const openEditModal = (g: GuideCard) => {
    setEditingId(g.id);
    setUseDateRange(Boolean(g.scheduleStart || g.scheduleEnd));
    setForm({
      title: g.title,
      category: g.category,
      whenCustomerAsks: g.whenCustomerAsks,
      replyKnowledge: g.replyKnowledge,
      isSeasonalPromo: g.isSeasonalPromo,
      scheduleStart: g.scheduleStart || '',
      scheduleEnd: g.scheduleEnd || '',
      enabled: g.enabled,
    });
    setModalOpen(true);
  };

  const handleSaveGuide = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.title.trim() || !form.whenCustomerAsks.trim() || !form.replyKnowledge.trim()) {
      showNotice('error', 'Completa el nombre y ambos cuadros de la guia.');
      return;
    }
    const payload = {
      ...form,
      scheduleStart: useDateRange ? form.scheduleStart : '',
      scheduleEnd: useDateRange ? form.scheduleEnd : '',
    };

    setSaving(true);
    try {
      if (editingId) {
        const res = await apiRequest<{ guides: GuideCard[]; conflicts: GuideConflict[] }>(
          `/api/guides/${editingId}`,
          {
            method: 'PUT',
            body: JSON.stringify(payload),
          }
        );
        onChanged(res.guides, res.conflicts);
        showNotice('ok', 'Guia actualizada.');
      } else {
        const res = await apiRequest<{ guides: GuideCard[]; conflicts: GuideConflict[] }>(
          '/api/guides',
          {
            method: 'POST',
            body: JSON.stringify(payload),
          }
        );
        onChanged(res.guides, res.conflicts);
        showNotice('ok', 'Guia creada.');
      }
      setModalOpen(false);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'No se pudo guardar la guia');
    } finally {
      setSaving(false);
    }
  };

  const handleToggleGuide = async (g: GuideCard) => {
    try {
      const res = await apiRequest<{ guides: GuideCard[]; conflicts: GuideConflict[] }>(
        `/api/guides/${g.id}`,
        {
          method: 'PUT',
          body: JSON.stringify({ enabled: !g.enabled }),
        }
      );
      onChanged(res.guides, res.conflicts);
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'No se pudo cambiar el estado');
    }
  };

  const handleDeleteGuide = async (g: GuideCard) => {
    if (!window.confirm(`Eliminar guia "${g.title}"?`)) return;
    try {
      const res = await apiRequest<{ guides: GuideCard[]; conflicts: GuideConflict[] }>(
        `/api/guides/${g.id}`,
        { method: 'DELETE' }
      );
      onChanged(res.guides, res.conflicts);
      showNotice('ok', 'Guia eliminada.');
    } catch (err) {
      showNotice('error', err instanceof Error ? err.message : 'Error eliminando guia');
    }
  };

  const handleDismissConflict = async (conflictId: string) => {
    const res = await apiRequest<{ conflicts: GuideConflict[] }>(
      `/api/conflicts/${conflictId}/dismiss`,
      { method: 'POST' }
    );
    onChanged(guides, res.conflicts);
  };

  const exampleGuides = guides.filter((g) => g.isExample);

  return (
    <>
      {exampleGuides.length > 0 && (
        <div
          className="notice-bar"
          style={{ marginBottom: 14, background: 'var(--warn-soft)', border: '1px solid var(--warn-border)', color: 'var(--warn-text)' }}
        >
          <span>
            Las guías marcadas como <strong>Ejemplo</strong> tienen precios y datos inventados
            {exampleGuides.some((g) => g.enabled) ? ' y hay alguna ACTIVA: el bot podría decírselos a un cliente.' : ' y están en pausa.'}{' '}
            Editalas con tus datos reales (al guardar dejan de ser ejemplo) y recién ahí activalas.
          </span>
        </div>
      )}
      <div className="capacity-bar-wrap">
        <div className="capacity-meter">
          <div className="capacity-meter-labels">
            <span>Guías activas hoy</span>
            <span style={{ fontFamily: 'var(--font-mono)', color: 'var(--cobalt-text)' }}>
              {activeCount} / {maxActive}
            </span>
          </div>
          <div className="capacity-meter-track">
            <div
              className={`capacity-meter-fill ${activeCount >= maxActive - 2 ? 'near-limit' : ''}`}
              style={{ width: `${pct}%` }}
            />
          </div>
        </div>

        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flexWrap: 'wrap' }}>
          <div className="segmented">
            <button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>
              Todas ({guides.length})
            </button>
            <button className={filter === 'active' ? 'active' : ''} onClick={() => setFilter('active')}>
              Activas ({activeCount})
            </button>
            <button className={filter === 'paused' ? 'active' : ''} onClick={() => setFilter('paused')}>
              En Pausa
            </button>
            <button
              className={filter === 'scheduled' ? 'active' : ''}
              onClick={() => setFilter('scheduled')}
            >
              Con Fechas / Promo
            </button>
          </div>

          <button className="btn btn-primary" onClick={openCreateModal}>
            <Plus size={15} />
            Nueva guía
          </button>
        </div>
      </div>

      {conflicts.length > 0 && (
        <div className="conflict-banner">
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontWeight: 700, color: 'var(--warn-text)' }}>
            <AlertTriangle size={18} />
            Hay guías que se contradicen ({conflicts.length})
          </div>

          {conflicts.map((c) => (
            <div key={c.id} className="conflict-item">
              <div>
                <div style={{ fontSize: '0.85rem', fontWeight: 700, marginBottom: 3 }}>
                  "{c.guideATitle}" vs "{c.guideBTitle}"
                </div>
                <p style={{ fontSize: '0.82rem', color: 'var(--text-secondary)' }}>{c.description}</p>
                <p style={{ fontSize: '0.79rem', color: 'var(--cobalt-text)', marginTop: 3 }}>
                  {c.suggestion}
                </p>
              </div>
              <button className="btn btn-sm" onClick={() => handleDismissConflict(c.id)}>
                Descartar
              </button>
            </div>
          ))}
        </div>
      )}

      <div className="guide-list">
        {filteredGuides.map((g) => {
          const st = computeScheduleStatus(g, today);
          return (
            <div
              key={g.id}
              className={`guide-card ${st === 'active' ? 'active-guide' : 'paused'} ${
                g.isSeasonalPromo || g.scheduleStart || g.scheduleEnd ? 'seasonal' : ''
              }`}
            >
              <div className="guide-top">
                <div className="guide-title-row">
                  <span className="guide-title">{g.title}</span>
                  {g.isExample && (
                    <span className="tag tag-warn" title="Datos inventados: editala con tus datos reales antes de activarla">
                      Ejemplo
                    </span>
                  )}
                  <span className="tag">{CATEGORY_LABELS[g.category] || g.category}</span>
                  {(g.scheduleStart || g.scheduleEnd) && (
                    <span className="tag tag-promo" style={{ display: 'inline-flex', alignItems: 'center', gap: 4 }}>
                      <Calendar size={11} />
                      {g.scheduleStart || 'Hoy'} a {g.scheduleEnd || 'Sin fin'}
                    </span>
                  )}
                  {st === 'scheduled' && <span className="tag tag-warn">Programada</span>}
                  {st === 'expired' && <span className="tag">Fecha vencida</span>}
                </div>

                <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                  <label className="switch switch-green" title={g.enabled ? 'El bot usa esta guía. Tocá para pausarla.' : 'El bot no usa esta guía. Tocá para activarla.'}>
                    <input
                      type="checkbox"
                      checked={g.enabled}
                      onChange={() => handleToggleGuide(g)}
                      aria-label={g.enabled ? 'Pausar guía' : 'Activar guía'}
                    />
                    <span className="switch-track" />
                  </label>
                  <span className="guide-switch-label">{g.enabled ? 'Activa' : 'En pausa'}</span>

                  <button className="btn btn-sm" onClick={() => openEditModal(g)} title="Editar guía" aria-label="Editar guía">
                    <Edit3 size={13} />
                    Editar
                  </button>
                  <button className="btn btn-sm btn-danger" onClick={() => handleDeleteGuide(g)} title="Borrar guía" aria-label="Borrar guía">
                    <Trash2 size={13} />
                  </button>
                </div>
              </div>

              <div className="guide-columns">
                <div className="guide-box">
                  <div className="guide-box-label">Si pregunta por</div>
                  <p>{g.whenCustomerAsks}</p>
                </div>
                <div className="guide-box">
                  <div className="guide-box-label" style={{ color: 'var(--cobalt-text)' }}>
                    Responder con
                  </div>
                  <p>{g.replyKnowledge}</p>
                </div>
              </div>
            </div>
          );
        })}
      </div>

      {modalOpen && (
        <div className="modal-backdrop" onClick={() => !saving && setModalOpen(false)}>
          <div className="modal-card" onClick={(e) => e.stopPropagation()}>
            <div className="card-header">
              <div className="card-title">
                {editingId ? 'Editar guía' : 'Nueva guía'}
              </div>
              <button className="btn btn-sm" onClick={() => setModalOpen(false)}>
                <X size={15} />
              </button>
            </div>

            <form onSubmit={handleSaveGuide}>
              <div className="grid-2">
                <div className="field">
                  <label>Nombre</label>
                  <input
                    className="input"
                    placeholder="Ej: Promo Quincena 2x L1,700"
                    value={form.title}
                    onChange={(e) => setForm({ ...form, title: e.target.value })}
                  />
                </div>
                <div className="field">
                  <label>Categoria</label>
                  <select
                    className="select"
                    value={form.category}
                    onChange={(e) => setForm({ ...form, category: e.target.value as GuideCategory })}
                  >
                    <option value="productos">Productos / Versiones</option>
                    <option value="precios">Precios</option>
                    <option value="envios">Envios</option>
                    <option value="pagos">Pagos y Apartados</option>
                    <option value="promos">Promocion</option>
                    <option value="otro">Otro</option>
                  </select>
                </div>
              </div>

              <div className="field" style={{ marginTop: 10 }}>
                <label>Si el cliente pregunta por</label>
                <textarea
                  className="textarea"
                  style={{ minHeight: 70 }}
                  placeholder="tipos de camisas, diferencia entre fan y jugador, tallas..."
                  value={form.whenCustomerAsks}
                  onChange={(e) => setForm({ ...form, whenCustomerAsks: e.target.value })}
                />
              </div>

              <div className="field">
                <label>Responder con base en</label>
                <textarea
                  className="textarea"
                  style={{ minHeight: 110 }}
                  placeholder="Tenemos 2 versiones: Fan a L 900 con escudos bordados y Jugador a L 1,050..."
                  value={form.replyKnowledge}
                  onChange={(e) => setForm({ ...form, replyKnowledge: e.target.value })}
                />
              </div>

              <div className="toggle-row" style={{ marginTop: 6 }}>
                <span className="toggle-row-title">Encender solo entre fechas especificas</span>
                <label className="switch">
                  <input
                    type="checkbox"
                    checked={useDateRange}
                    onChange={(e) => setUseDateRange(e.target.checked)}
                  />
                  <span className="switch-track" />
                </label>
              </div>

              {useDateRange && (
                <div className="grid-2" style={{ marginTop: 10, marginBottom: 6 }}>
                  <div className="field">
                    <label>Desde fecha</label>
                    <input
                      type="date"
                      className="input mono-input"
                      value={form.scheduleStart}
                      onChange={(e) => setForm({ ...form, scheduleStart: e.target.value })}
                    />
                  </div>
                  <div className="field">
                    <label>Hasta fecha</label>
                    <input
                      type="date"
                      className="input mono-input"
                      value={form.scheduleEnd}
                      onChange={(e) => setForm({ ...form, scheduleEnd: e.target.value })}
                    />
                  </div>
                </div>
              )}

              <div className="toggle-row">
                <span className="toggle-row-title">Guia habilitada</span>
                <label className="switch switch-green">
                  <input
                    type="checkbox"
                    checked={form.enabled}
                    onChange={(e) => setForm({ ...form, enabled: e.target.checked })}
                  />
                  <span className="switch-track" />
                </label>
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, marginTop: 18 }}>
                <button type="button" className="btn" onClick={() => setModalOpen(false)}>
                  Cancelar
                </button>
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  {saving ? 'Guardando...' : 'Guardar guía'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </>
  );
};
