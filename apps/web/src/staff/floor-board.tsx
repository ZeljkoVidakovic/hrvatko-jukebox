import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { api, staffApi } from '../api';
import { useI18n } from '../i18n';
import { Button } from '../ui/button';

type Piece = {
  key: string;
  group: 'table' | 'item';
  kind: string;
  label: string;
  seats: number;
  x: number;
  y: number;
  w: number;
  h: number;
  rotation: number;
  id?: number;
  state?: string;
};

type Plan = { id: number; name: string; area?: string; width: number; height: number; layout_rev: number };

const OBJECTS = [
  ['table-round', 'staff.objRound'],
  ['table-square', 'staff.objSquare'],
  ['table-rect', 'staff.objRect'],
  ['bar', 'staff.objBar'],
  ['stage', 'staff.objStage'],
  ['dj', 'staff.objDj'],
  ['wall', 'staff.objWall'],
  ['door', 'staff.objDoor'],
  ['window', 'staff.objWindow'],
  ['plant', 'staff.objPlant'],
  ['umbrella', 'staff.objUmbrella'],
  ['sofa', 'staff.objSofa'],
  ['wc', 'staff.objWc'],
  ['kitchen', 'staff.objKitchen'],
] as const;

function snap(n: number): number {
  return Math.round(n / 20) * 20;
}

function color(kind: string, state?: string): string {
  if (state === 'new_orders') return '#65a30d';
  if (state === 'occupied') return '#d97706';
  if (state === 'bill' || state === 'attention') return '#b91c1c';
  if (kind === 'wall') return '#44403c';
  if (kind === 'bar' || kind === 'kitchen') return '#92400e';
  if (kind === 'stage' || kind === 'dj') return '#7c2d12';
  if (kind.startsWith('table')) return '#1c1917';
  return '#365314';
}

export function FloorBoard({ mode }: { mode: 'edit' | 'live' | 'pick' }) {
  const { t } = useI18n();
  const editing = mode === 'edit';
  const plans = useQuery({
    queryKey: ['floor-plans', mode],
    queryFn: () =>
      mode === 'pick'
        ? api<{ plans: (Plan & { rev: number; items: Piece[]; tables: Piece[] })[] }>('/api/floor/view')
        : staffApi<{ plans: Plan[] }>('/api/floor/plans'),
  });
  const list = (plans.data?.plans ?? []) as Plan[];
  const [area, setArea] = useState<'indoor' | 'outdoor'>('indoor');
  const plan = list.find((item) => item.area === area) ?? list[area === 'indoor' ? 0 : 1] ?? list[0];
  const live = useQuery({
    queryKey: ['floor-live', plan?.id, mode],
    enabled: Boolean(plan) && mode !== 'pick',
    queryFn: () =>
      staffApi<{ layout_rev?: number; plan: Plan; items: Piece[]; tables: (Piece & { state?: string; rotation?: number })[] }>(
        `/api/floor/plans/${plan!.id}/live`,
      ),
  });
  const [pieces, setPieces] = useState<Piece[] | null>(null);
  const [past, setPast] = useState<Piece[][]>([]);
  const [future, setFuture] = useState<Piece[][]>([]);
  const [zoom, setZoom] = useState(1);
  const [selected, setSelected] = useState<string | null>(null);
  const drag = useRef<{ key: string; dx: number; dy: number; resize: boolean } | null>(null);
  const tableList = useQuery({
    queryKey: ['floor-table-labels'],
    queryFn: () => staffApi<{ tables: { id: number; label: string; qrToken?: string }[]; nextLabel: string }>('/api/tables'),
  });
  const loadedKey = mode === 'pick' ? `pick-${plan?.id}` : `live-${plan?.id}-${live.data?.plan?.layout_rev}`;
  const [seen, setSeen] = useState('');
  if (plan && loadedKey !== seen && (mode === 'pick' || live.data)) {
    const source = (mode === 'pick' ? plan : live.data) as {
      tables?: {
        id?: number;
        label?: string;
        seats?: number;
        shape?: string;
        x?: number;
        y?: number;
        w?: number;
        h?: number;
        rotation?: number;
        state?: string;
      }[];
      items?: { id?: number; kind?: string; label?: string; x: number; y: number; w: number; h: number; rotation?: number }[];
    };
    const next: Piece[] = [
      ...(source.tables ?? []).map((table, index) => ({
        key: `t-${table.id ?? index}`,
        group: 'table' as const,
        kind: table.shape === 'round' ? 'table-round' : table.w === table.h ? 'table-square' : 'table-rect',
        label: table.label ?? '',
        seats: table.seats ?? 4,
        x: table.x ?? 40,
        y: table.y ?? 40,
        w: table.w ?? 80,
        h: table.h ?? 80,
        rotation: table.rotation ?? 0,
        id: table.id,
        state: table.state,
      })),
      ...(source.items ?? []).map((item, index) => ({
        key: `i-${item.id ?? index}`,
        group: 'item' as const,
        kind: String(item.kind),
        label: item.label ?? '',
        seats: 0,
        x: item.x,
        y: item.y,
        w: item.w,
        h: item.h,
        rotation: item.rotation ?? 0,
        id: item.id,
      })),
    ];
    setPieces(next);
    setSeen(loadedKey);
  }
  const view = pieces ?? [];
  const width = plan?.width ?? 1200;
  const height = plan?.height ?? 800;

  function commit(next: Piece[]) {
    setPast((rows) => [...rows.slice(-30), view]);
    setFuture([]);
    setPieces(next);
  }

  function add(kind: string) {
    const table = kind.startsWith('table');
    const taken = new Set(view.filter((item) => item.group === 'table').map((item) => item.label));
    let next = Number(tableList.data?.nextLabel ?? 1);
    if (!Number.isFinite(next) || next < 1) next = 1;
    while (taken.has(String(next))) next += 1;
    const key = `${kind}-${Date.now()}`;
    setSelected(key);
    commit([
      ...view,
      {
        key,
        group: table ? 'table' : 'item',
        kind,
        label: table ? String(next) : '',
        seats: 4,
        x: 40,
        y: 40,
        w: kind === 'wall' || kind === 'window' ? 160 : kind === 'table-rect' || kind === 'bar' || kind === 'sofa' ? 140 : 80,
        h: kind === 'wall' || kind === 'window' ? 20 : 80,
        rotation: 0,
      },
    ]);
  }

  function save() {
    if (!plan) return;
    const tables = view
      .filter((item) => item.group === 'table')
      .map((item) => ({
        id: item.id,
        label: item.label || '?',
        seats: item.seats || 4,
        shape: item.kind === 'table-round' ? 'round' : item.kind === 'table-square' ? 'square' : 'rect',
        x: item.x,
        y: item.y,
        w: item.w,
        h: item.h,
        rotation: item.rotation,
      }));
    const items = view
      .filter((item) => item.group === 'item')
      .map((item) => ({
        kind: item.kind,
        label: item.label,
        x: item.x,
        y: item.y,
        w: item.w,
        h: item.h,
        rotation: item.rotation,
      }));
    void staffApi<{ rev: number }>(`/api/floor/plans/${plan.id}`, {
      method: 'PUT',
      body: JSON.stringify({ baseRev: live.data?.plan?.layout_rev ?? plan.layout_rev, tables, zones: [], items }),
    })
      .then(async () => {
        toast.success(t('staff.savePlan'));
        await Promise.all([plans.refetch(), live.refetch(), tableList.refetch()]);
        setSeen('');
      })
      .catch((error: unknown) => toast.error(error instanceof Error ? error.message : t('staff.floor')));
  }

  return (
    <section className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Button type="button" tone={area === 'indoor' ? 'accent' : 'quiet'} onClick={() => { setArea('indoor'); setSeen(''); }}>
          {t('staff.indoor')}
        </Button>
        <Button type="button" tone={area === 'outdoor' ? 'accent' : 'quiet'} onClick={() => { setArea('outdoor'); setSeen(''); }}>
          {t('staff.outdoor')}
        </Button>
      </div>
      {editing ? (
        <div className="hidden flex-wrap gap-2 sm:flex">
          {OBJECTS.map(([kind, key]) => (
            <Button key={kind} type="button" tone="quiet" onClick={() => add(kind)}>
              {t(key)}
            </Button>
          ))}
          <Button type="button" tone="quiet" onClick={() => setZoom((value) => Math.min(2, value + 0.1))}>
            +
          </Button>
          <Button type="button" tone="quiet" onClick={() => setZoom((value) => Math.max(0.4, value - 0.1))}>
            −
          </Button>
          <Button
            type="button"
            tone="quiet"
            onClick={() => {
              const prev = past[past.length - 1];
              if (!prev) return;
              setFuture((rows) => [view, ...rows]);
              setPast((rows) => rows.slice(0, -1));
              setPieces(prev);
            }}
          >
            {t('staff.undo')}
          </Button>
          <Button
            type="button"
            tone="quiet"
            onClick={() => {
              const next = future[0];
              if (!next) return;
              setPast((rows) => [...rows, view]);
              setFuture((rows) => rows.slice(1));
              setPieces(next);
            }}
          >
            {t('staff.redo')}
          </Button>
          <Button type="button" onClick={save}>
            {t('staff.savePlan')}
          </Button>
        </div>
      ) : null}
      {editing ? <p className="text-sm text-stone-400 sm:hidden">{t('staff.editDesktop')}</p> : null}
      <div className="overflow-auto rounded-xl bg-stone-950">
        <svg
          width={width * zoom}
          height={height * zoom}
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={plan?.name ?? t('staff.floor')}
          onPointerMove={(event) => {
            if (!editing || !drag.current) return;
            const svg = event.currentTarget;
            const box = svg.getBoundingClientRect();
            const x = ((event.clientX - box.left) / box.width) * width;
            const y = ((event.clientY - box.top) / box.height) * height;
            const current = drag.current;
            setPieces(
              view.map((item) => {
                if (item.key !== current.key) return item;
                if (current.resize) return { ...item, w: Math.max(40, snap(x - item.x)), h: Math.max(20, snap(y - item.y)) };
                return { ...item, x: snap(x - current.dx), y: snap(y - current.dy) };
              }),
            );
          }}
          onPointerUp={() => {
            drag.current = null;
          }}
        >
          <rect width={width} height={height} fill="#1c1917" />
          {Array.from({ length: width / 20 }, (_, index) => (
            <line key={`v${index}`} x1={index * 20} y1={0} x2={index * 20} y2={height} stroke="#292524" />
          ))}
          {view.map((item) => (
            <g
              key={item.key}
              transform={`translate(${item.x} ${item.y}) rotate(${item.rotation} ${item.w / 2} ${item.h / 2})`}
              onPointerDown={(event) => {
                if (!editing) {
                  if (mode === 'pick' && item.group === 'table' && item.id) {
                    void api('/api/tables/open', { method: 'POST', body: JSON.stringify({ tableId: item.id }) }).then(() => toast.success(item.label));
                  }
                  return;
                }
                const svg = (event.currentTarget.ownerSVGElement ?? event.currentTarget) as SVGSVGElement;
                const box = svg.getBoundingClientRect();
                const x = ((event.clientX - box.left) / box.width) * width;
                const y = ((event.clientY - box.top) / box.height) * height;
                drag.current = { key: item.key, dx: x - item.x, dy: y - item.y, resize: false };
                setSelected(item.key);
              }}
            >
              {item.kind === 'table-round' ? (
                <ellipse cx={item.w / 2} cy={item.h / 2} rx={item.w / 2} ry={item.h / 2} fill={color(item.kind, item.state)} stroke="#f5b942" />
              ) : (
                <rect width={item.w} height={item.h} rx={8} fill={color(item.kind, item.state)} stroke="#f5b942" />
              )}
              <text x={item.w / 2} y={item.h / 2} textAnchor="middle" dominantBaseline="middle" fill="#fafaf9" fontSize="14">
                {item.label || item.kind} {item.state ? `· ${item.state}` : ''}
              </text>
              {editing && selected === item.key ? (
                <rect
                  x={item.w - 16}
                  y={item.h - 16}
                  width={16}
                  height={16}
                  fill="#f5b942"
                  onPointerDown={(event) => {
                    event.stopPropagation();
                    drag.current = { key: item.key, dx: 0, dy: 0, resize: true };
                  }}
                />
              ) : null}
            </g>
          ))}
        </svg>
      </div>
      {editing && selected ? (
        <div className="hidden flex-wrap items-center gap-2 sm:flex">
          {view
            .filter((item) => item.key === selected && item.group === 'table')
            .map((item) => (
              <span key={item.key} className="flex flex-wrap items-center gap-2">
                <label className="flex items-center gap-2 text-sm">
                  {t('staff.tableLabel')}
                  <input
                    className="min-h-12 w-24 rounded-xl bg-stone-900 px-3"
                    aria-label={t('staff.tableLabel')}
                    value={item.label}
                    onChange={(event) =>
                      commit(view.map((row) => (row.key === item.key ? { ...row, label: event.target.value } : row)))
                    }
                  />
                </label>
                <label className="flex items-center gap-2 text-sm">
                  {t('staff.seats')}
                  <input
                    className="min-h-12 w-16 rounded-xl bg-stone-900 px-3"
                    inputMode="numeric"
                    aria-label={t('staff.seats')}
                    value={item.seats}
                    onChange={(event) =>
                      commit(view.map((row) => (row.key === item.key ? { ...row, seats: Number(event.target.value) || 0 } : row)))
                    }
                  />
                </label>
                {item.id ? (
                  <Button
                    type="button"
                    tone="quiet"
                    onClick={() => {
                      void staffApi(`/api/floor/qr.pdf?tableId=${item.id}`, { method: 'GET' }).catch(() => {
                        window.open(`/api/floor/qr.pdf?tableId=${item.id}`, '_blank');
                      });
                      const token = tableList.data?.tables.find((table) => table.id === item.id)?.qrToken;
                      if (token) {
                        void navigator.clipboard.writeText(`${window.location.origin}/?table=${token}`);
                        toast.success(t('staff.tableQr'));
                      }
                    }}
                  >
                    {t('staff.tableQr')}
                  </Button>
                ) : null}
              </span>
            ))}
          <Button
            type="button"
            tone="quiet"
            onClick={() => commit(view.map((item) => (item.key === selected ? { ...item, rotation: (item.rotation + 15) % 360 } : item)))}
          >
            ↻
          </Button>
          <Button type="button" tone="quiet" onClick={() => commit(view.filter((item) => item.key !== selected))}>
            {t('jukebox.remove')}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
