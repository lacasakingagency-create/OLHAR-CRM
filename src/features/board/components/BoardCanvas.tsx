import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Grid3X3,
  Maximize2,
  Map as MapIcon,
  Minus,
  Plus,
} from 'lucide-react';
import type {
  AnchorSide,
  BoardComment,
  BoardConnector,
  BoardElement,
  BoardPresenceUser,
  BoardToolId,
  BoardViewport,
  KanbanCardItem,
} from '../types/board';
import { BoardElementCard } from './BoardElementCard';

interface BoardCanvasProps {
  elements: BoardElement[];
  connectors: BoardConnector[];
  comments: BoardComment[];
  viewport: BoardViewport;
  tool: BoardToolId;
  selectedIds: string[];
  connectingFromId: string | null;
  remoteUsers: BoardPresenceUser[];
  snapToGrid: boolean;
  currencySymbol: string;
  onViewportChange: (next: BoardViewport) => void;
  onSelectIds: (ids: string[]) => void;
  onCanvasCreateAt: (x: number, y: number) => void;
  onUpdateElement: (id: string, patch: Partial<BoardElement>, commitHistory?: boolean) => void;
  onMoveElementsEnd: (updates: { id: string; x: number; y: number }[]) => void;
  onAddMindmapChild: (parent: BoardElement) => void;
  onStartConnect: (elId: string, side: AnchorSide) => void;
  onCompleteConnect: (elId: string, side: AnchorSide) => void;
  onCancelConnect: () => void;
  onDeleteConnector: (connId: string) => void;
  onOpenComments: (elId: string) => void;
  onOpenConvertCrm: (el: BoardElement, kanbanCard?: KanbanCardItem) => void;
  onToggleSnapGrid: () => void;
  onPointerWorldMove?: (x: number, y: number) => void;
}

const GRID_STEP = 20;

function getAnchorPoint(el: BoardElement, side?: AnchorSide): { x: number; y: number } {
  switch (side) {
    case 'top':
      return { x: el.x + el.width / 2, y: el.y };
    case 'right':
      return { x: el.x + el.width, y: el.y + el.height / 2 };
    case 'bottom':
      return { x: el.x + el.width / 2, y: el.y + el.height };
    case 'left':
      return { x: el.x, y: el.y + el.height / 2 };
    default:
      return { x: el.x + el.width / 2, y: el.y + el.height / 2 };
  }
}

function resolveBestSides(from: BoardElement, to: BoardElement): { fromSide: AnchorSide; toSide: AnchorSide } {
  const dx = to.x + to.width / 2 - (from.x + from.width / 2);
  const dy = to.y + to.height / 2 - (from.y + from.height / 2);
  if (Math.abs(dx) >= Math.abs(dy)) {
    return dx >= 0
      ? { fromSide: 'right', toSide: 'left' }
      : { fromSide: 'left', toSide: 'right' };
  }
  return dy >= 0
    ? { fromSide: 'bottom', toSide: 'top' }
    : { fromSide: 'top', toSide: 'bottom' };
}

function buildConnectorPath(
  p1: { x: number; y: number },
  p2: { x: number; y: number },
  style: BoardConnector['style'] = 'bezier',
): string {
  if (style === 'straight') {
    return `M ${p1.x} ${p1.y} L ${p2.x} ${p2.y}`;
  }
  if (style === 'orthogonal') {
    const my = (p1.y + p2.y) / 2;
    return `M ${p1.x} ${p1.y} L ${p1.x} ${my} L ${p2.x} ${my} L ${p2.x} ${p2.y}`;
  }
  const dx = Math.abs(p2.x - p1.x);
  const offset = Math.max(40, Math.min(160, dx * 0.45));
  return `M ${p1.x} ${p1.y} C ${p1.x + offset} ${p1.y}, ${p2.x - offset} ${p2.y}, ${p2.x} ${p2.y}`;
}

export function BoardCanvas({
  elements,
  connectors,
  comments,
  viewport,
  tool,
  selectedIds,
  connectingFromId,
  remoteUsers,
  snapToGrid,
  currencySymbol,
  onViewportChange,
  onSelectIds,
  onCanvasCreateAt,
  onUpdateElement,
  onMoveElementsEnd,
  onAddMindmapChild,
  onStartConnect,
  onCompleteConnect,
  onCancelConnect,
  onDeleteConnector,
  onOpenComments,
  onOpenConvertCrm,
  onToggleSnapGrid,
  onPointerWorldMove,
}: BoardCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [spacePressed, setSpacePressed] = useState(false);
  const [showMinimap, setShowMinimap] = useState(true);
  const [pointerWorld, setPointerWorld] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [marquee, setMarquee] = useState<{ x1: number; y1: number; x2: number; y2: number } | null>(null);

  const interactionRef = useRef<{
    kind: 'pan' | 'move' | 'resize' | 'marquee' | null;
    startClientX: number;
    startClientY: number;
    startViewport: BoardViewport;
    movingStart: { id: string; x: number; y: number }[];
    resizingEl?: { id: string; width: number; height: number };
    marqueeStart?: { x: number; y: number };
    lastMoveUpdates?: { id: string; x: number; y: number }[];
  }>({
    kind: null,
    startClientX: 0,
    startClientY: 0,
    startViewport: viewport,
    movingStart: [],
  });

  const screenToWorld = useCallback(
    (clientX: number, clientY: number) => {
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return {
        x: (clientX - rect.left - viewport.x) / viewport.zoom,
        y: (clientY - rect.top - viewport.y) / viewport.zoom,
      };
    },
    [viewport],
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Space' && !['INPUT', 'TEXTAREA'].includes((e.target as HTMLElement)?.tagName || '')) {
        setSpacePressed(true);
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') setSpacePressed(false);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    return () => {
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
    };
  }, []);

  const handleWheel = (e: React.WheelEvent) => {
    if (e.ctrlKey || e.metaKey || Math.abs(e.deltaY) > 0) {
      e.preventDefault();
      const rect = containerRef.current?.getBoundingClientRect();
      if (!rect) return;
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;
      const deltaFactor = e.deltaY < 0 ? 1.09 : 0.92;
      const nextZoom = Math.max(0.2, Math.min(2.4, Number((viewport.zoom * deltaFactor).toFixed(3))));
      const worldX = (mouseX - viewport.x) / viewport.zoom;
      const worldY = (mouseY - viewport.y) / viewport.zoom;
      onViewportChange({
        x: mouseX - worldX * nextZoom,
        y: mouseY - worldY * nextZoom,
        zoom: nextZoom,
      });
    }
  };

  const handleCanvasPointerDown = (e: React.PointerEvent) => {
    if (e.button === 1 || tool === 'pan' || spacePressed) {
      interactionRef.current = {
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startViewport: { ...viewport },
        movingStart: [],
      };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
      return;
    }

    if (connectingFromId) {
      onCancelConnect();
      return;
    }

    if (tool !== 'select' && tool !== 'connect') {
      const world = screenToWorld(e.clientX, e.clientY);
      const sx = snapToGrid ? Math.round(world.x / GRID_STEP) * GRID_STEP : world.x;
      const sy = snapToGrid ? Math.round(world.y / GRID_STEP) * GRID_STEP : world.y;
      onCanvasCreateAt(sx, sy);
      return;
    }

    // Start marquee selection
    const world = screenToWorld(e.clientX, e.clientY);
    if (!e.shiftKey) onSelectIds([]);
    interactionRef.current = {
      kind: 'marquee',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startViewport: { ...viewport },
      movingStart: [],
      marqueeStart: world,
    };
    setMarquee({ x1: world.x, y1: world.y, x2: world.x, y2: world.y });
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handleElementPointerDownMove = (e: React.PointerEvent, el: BoardElement) => {
    e.stopPropagation();
    if (tool === 'pan' || spacePressed || e.button === 1) {
      interactionRef.current = {
        kind: 'pan',
        startClientX: e.clientX,
        startClientY: e.clientY,
        startViewport: { ...viewport },
        movingStart: [],
      };
      containerRef.current?.setPointerCapture(e.pointerId);
      return;
    }

    if (tool === 'connect') {
      onStartConnect(el.id, 'right');
      return;
    }

    // Group + multi selection resolution
    let nextSelected = selectedIds;
    if (e.shiftKey) {
      nextSelected = selectedIds.includes(el.id)
        ? selectedIds.filter((id) => id !== el.id)
        : [...selectedIds, el.id];
    } else if (!selectedIds.includes(el.id)) {
      nextSelected = el.groupId
        ? elements.filter((item) => item.groupId === el.groupId).map((item) => item.id)
        : [el.id];
    }
    onSelectIds(nextSelected);

    if (el.locked) return;

    const movingIds = new Set(nextSelected);
    const movingStart = elements
      .filter((item) => movingIds.has(item.id) && !item.locked)
      .map((item) => ({ id: item.id, x: item.x, y: item.y }));

    interactionRef.current = {
      kind: 'move',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startViewport: { ...viewport },
      movingStart,
      lastMoveUpdates: movingStart,
    };
    containerRef.current?.setPointerCapture(e.pointerId);
  };

  const handleElementPointerDownResize = (e: React.PointerEvent, el: BoardElement) => {
    e.stopPropagation();
    if (el.locked) return;
    interactionRef.current = {
      kind: 'resize',
      startClientX: e.clientX,
      startClientY: e.clientY,
      startViewport: { ...viewport },
      movingStart: [],
      resizingEl: { id: el.id, width: el.width, height: el.height },
    };
    containerRef.current?.setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    const world = screenToWorld(e.clientX, e.clientY);
    setPointerWorld(world);
    onPointerWorldMove?.(world.x, world.y);

    const state = interactionRef.current;
    if (!state.kind) return;

    if (state.kind === 'pan') {
      onViewportChange({
        ...state.startViewport,
        x: state.startViewport.x + (e.clientX - state.startClientX),
        y: state.startViewport.y + (e.clientY - state.startClientY),
      });
      return;
    }

    if (state.kind === 'move') {
      const dx = (e.clientX - state.startClientX) / viewport.zoom;
      const dy = (e.clientY - state.startClientY) / viewport.zoom;
      const updates = state.movingStart.map((m) => {
        const rawX = m.x + dx;
        const rawY = m.y + dy;
        return {
          id: m.id,
          x: snapToGrid ? Math.round(rawX / GRID_STEP) * GRID_STEP : Math.round(rawX),
          y: snapToGrid ? Math.round(rawY / GRID_STEP) * GRID_STEP : Math.round(rawY),
        };
      });
      state.lastMoveUpdates = updates;
      for (const u of updates) {
        onUpdateElement(u.id, { x: u.x, y: u.y }, false);
      }
      return;
    }

    if (state.kind === 'resize' && state.resizingEl) {
      const dx = (e.clientX - state.startClientX) / viewport.zoom;
      const dy = (e.clientY - state.startClientY) / viewport.zoom;
      const nw = Math.max(120, Math.round(state.resizingEl.width + dx));
      const nh = Math.max(68, Math.round(state.resizingEl.height + dy));
      onUpdateElement(state.resizingEl.id, { width: nw, height: nh }, false);
      return;
    }

    if (state.kind === 'marquee' && state.marqueeStart) {
      setMarquee({
        x1: state.marqueeStart.x,
        y1: state.marqueeStart.y,
        x2: world.x,
        y2: world.y,
      });
    }
  };

  const handlePointerUp = () => {
    const state = interactionRef.current;
    if (state.kind === 'move' && state.lastMoveUpdates && state.lastMoveUpdates.length > 0) {
      onMoveElementsEnd(state.lastMoveUpdates);
    } else if (state.kind === 'marquee' && marquee) {
      const minX = Math.min(marquee.x1, marquee.x2);
      const maxX = Math.max(marquee.x1, marquee.x2);
      const minY = Math.min(marquee.y1, marquee.y2);
      const maxY = Math.max(marquee.y1, marquee.y2);
      if (maxX - minX > 8 || maxY - minY > 8) {
        const hits = elements
          .filter(
            (el) =>
              el.x + el.width >= minX &&
              el.x <= maxX &&
              el.y + el.height >= minY &&
              el.y <= maxY,
          )
          .map((el) => el.id);
        onSelectIds(hits);
      }
      setMarquee(null);
    }
    interactionRef.current.kind = null;
  };

  const handleZoomToFit = () => {
    const rect = containerRef.current?.getBoundingClientRect();
    if (!rect || elements.length === 0) {
      onViewportChange({ x: 80, y: 80, zoom: 0.9 });
      return;
    }
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const el of elements) {
      minX = Math.min(minX, el.x);
      minY = Math.min(minY, el.y);
      maxX = Math.max(maxX, el.x + el.width);
      maxY = Math.max(maxY, el.y + el.height);
    }
    const contentW = Math.max(200, maxX - minX);
    const contentH = Math.max(200, maxY - minY);
    const pad = 90;
    const zoom = Math.max(
      0.25,
      Math.min(1.25, Math.min((rect.width - pad * 2) / contentW, (rect.height - pad * 2) / contentH)),
    );
    onViewportChange({
      x: (rect.width - contentW * zoom) / 2 - minX * zoom,
      y: (rect.height - contentH * zoom) / 2 - minY * zoom,
      zoom: Number(zoom.toFixed(2)),
    });
  };

  const commentCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const c of comments) {
      if (!c.resolved) {
        map.set(c.elementId, (map.get(c.elementId) || 0) + 1);
      }
    }
    return map;
  }, [comments]);

  const connectingFromEl = connectingFromId
    ? elements.find((e) => e.id === connectingFromId)
    : undefined;

  // Minimap bounds
  const miniBounds = useMemo(() => {
    if (elements.length === 0) return { minX: 0, minY: 0, w: 1200, h: 720 };
    let minX = 0;
    let minY = 0;
    let maxX = 1200;
    let maxY = 720;
    for (const el of elements) {
      minX = Math.min(minX, el.x - 100);
      minY = Math.min(minY, el.y - 100);
      maxX = Math.max(maxX, el.x + el.width + 100);
      maxY = Math.max(maxY, el.y + el.height + 100);
    }
    return { minX, minY, w: maxX - minX, h: maxY - minY };
  }, [elements]);

  const cursorClass =
    tool === 'pan' || spacePressed
      ? 'cursor-grab active:cursor-grabbing'
      : tool === 'connect' || connectingFromId
        ? 'cursor-crosshair'
        : tool !== 'select'
          ? 'cursor-crosshair'
          : 'cursor-default';

  const gridSizePx = Math.max(12, 28 * viewport.zoom);

  return (
    <div
      ref={containerRef}
      onWheel={handleWheel}
      onPointerDown={handleCanvasPointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
      style={{
        backgroundImage: 'radial-gradient(circle, rgba(106,56,31,0.22) 1.15px, transparent 1.15px)',
        backgroundSize: `${gridSizePx}px ${gridSizePx}px`,
        backgroundPosition: `${viewport.x}px ${viewport.y}px`,
      }}
      className={`relative h-full w-full touch-none overflow-hidden bg-[#FCFBF6] ${cursorClass}`}
    >
      {/* Transformed World Layer */}
      <div
        style={{
          transform: `translate(${viewport.x}px, ${viewport.y}px) scale(${viewport.zoom})`,
          transformOrigin: '0 0',
        }}
        className="absolute inset-0 will-change-transform"
      >
        {/* SVG Connectors Layer */}
        <svg
          className="pointer-events-none absolute top-0 left-0 h-full w-full overflow-visible"
          style={{ zIndex: 1 }}
        >
          <defs>
            <marker
              id="abizmar-arrow"
              markerWidth="10"
              markerHeight="8"
              refX="8"
              refY="4"
              orient="auto"
            >
              <polygon points="0 0, 10 4, 0 8" fill="#6A381F" />
            </marker>
          </defs>
          {connectors.map((conn) => {
            const from = elements.find((e) => e.id === conn.fromId);
            const to = elements.find((e) => e.id === conn.toId);
            if (!from || !to) return null;
            const autoSides = resolveBestSides(from, to);
            const p1 = getAnchorPoint(from, conn.fromSide || autoSides.fromSide);
            const p2 = getAnchorPoint(to, conn.toSide || autoSides.toSide);
            const d = buildConnectorPath(p1, p2, conn.style);
            const lx = (p1.x + p2.x) / 2;
            const ly = (p1.y + p2.y) / 2;

            return (
              <g key={conn.id} className="pointer-events-auto cursor-pointer" onClick={(e) => { e.stopPropagation(); onDeleteConnector(conn.id); }}>
                <path d={d} fill="none" stroke="transparent" strokeWidth={14} />
                <path
                  d={d}
                  fill="none"
                  stroke={conn.color || '#6A381F'}
                  strokeWidth={2.2}
                  strokeDasharray={conn.dashed ? '6 5' : undefined}
                  markerEnd={conn.arrowEnd === false ? undefined : 'url(#abizmar-arrow)'}
                />
                {conn.label && (
                  <g transform={`translate(${lx}, ${ly})`}>
                    <rect x={-30} y={-10} width={60} height={20} rx={6} fill="#FFFFFF" stroke="rgba(106,56,31,0.3)" />
                    <text textAnchor="middle" y={4} fontSize={10.5} fontWeight={700} fill="#6A381F">
                      {conn.label}
                    </text>
                  </g>
                )}
              </g>
            );
          })}

          {/* Active rubber-band connection line */}
          {connectingFromEl && (
            <line
              x1={connectingFromEl.x + connectingFromEl.width / 2}
              y1={connectingFromEl.y + connectingFromEl.height / 2}
              x2={pointerWorld.x}
              y2={pointerWorld.y}
              stroke="#6A381F"
              strokeWidth={2}
              strokeDasharray="6 4"
            />
          )}
        </svg>

        {/* Elements Layer */}
        {elements.map((el) => (
          <BoardElementCard
            key={el.id}
            element={el}
            selected={selectedIds.includes(el.id)}
            commentCount={commentCounts.get(el.id) || 0}
            connectingFromId={connectingFromId}
            currencySymbol={currencySymbol}
            onPointerDownMove={handleElementPointerDownMove}
            onPointerDownResize={handleElementPointerDownResize}
            onUpdate={(id, patch) => onUpdateElement(id, patch, true)}
            onAddMindmapChild={onAddMindmapChild}
            onStartConnect={onStartConnect}
            onCompleteConnect={onCompleteConnect}
            onOpenComments={onOpenComments}
            onOpenConvertCrm={onOpenConvertCrm}
          />
        ))}

        {/* Marquee Selection Box */}
        {marquee && (
          <div
            style={{
              left: Math.min(marquee.x1, marquee.x2),
              top: Math.min(marquee.y1, marquee.y2),
              width: Math.abs(marquee.x2 - marquee.x1),
              height: Math.abs(marquee.y2 - marquee.y1),
              zIndex: 1200,
            }}
            className="pointer-events-none absolute border border-[#6A381F] bg-[#6A381F]/10"
          />
        )}

        {/* Live Remote Collaborator Cursors */}
        {remoteUsers.map((u) => (
          <div
            key={u.userId}
            style={{
              transform: `translate(${u.cursorX}px, ${u.cursorY}px)`,
              zIndex: 1300,
            }}
            className="pointer-events-none absolute top-0 left-0 flex items-center gap-1"
          >
            <svg width="16" height="16" viewBox="0 0 16 16" fill={u.color}>
              <path d="M1 1l12 6-5 1.5L6.5 14 1 1z" />
            </svg>
            <span
              className="rounded px-1.5 py-0.5 text-[10px] font-bold text-white shadow-sm whitespace-nowrap"
              style={{ backgroundColor: u.color }}
            >
              {u.name}
            </span>
          </div>
        ))}
      </div>

      {/* Empty Canvas Hint */}
      {elements.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
          <div className="max-w-sm rounded-2xl border border-[#6A381F]/20 bg-white/92 p-5 text-center shadow-sm">
            <p className="font-display text-sm font-extrabold text-[#6A381F]">
              Quadro pronto para criar
            </p>
            <p className="mt-1 text-xs text-[#6A381F]/75">
              Escolha uma ferramenta na barra à esquerda, aplique um modelo empresarial ou peça ao <strong>ABIZMAR BRAIN</strong> para desenhar a estrutura automaticamente.
            </p>
          </div>
        </div>
      )}

      {/* Bottom-Left Zoom Controls */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute bottom-3 left-3 z-20 flex items-center gap-1 rounded-xl border border-[#6A381F]/20 bg-white/95 p-1 shadow-md backdrop-blur-xs"
      >
        <button
          type="button"
          title="Reduzir zoom"
          onClick={() =>
            onViewportChange({
              ...viewport,
              zoom: Math.max(0.2, Number((viewport.zoom - 0.12).toFixed(2))),
            })
          }
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#6A381F] hover:bg-[#F5EFE6]"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <span className="min-w-[44px] text-center font-mono-num text-[11px] font-bold text-[#6A381F]">
          {Math.round(viewport.zoom * 100)}%
        </span>
        <button
          type="button"
          title="Aumentar zoom"
          onClick={() =>
            onViewportChange({
              ...viewport,
              zoom: Math.min(2.4, Number((viewport.zoom + 0.12).toFixed(2))),
            })
          }
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#6A381F] hover:bg-[#F5EFE6]"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <div className="mx-0.5 h-5 w-px bg-[#6A381F]/15" />
        <button
          type="button"
          title="Ajustar ao ecrã"
          onClick={handleZoomToFit}
          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#6A381F] hover:bg-[#F5EFE6]"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title="Alinhar à grelha"
          onClick={onToggleSnapGrid}
          className={`flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg ${
            snapToGrid ? 'bg-[#6A381F] text-[#FFFFB3]' : 'text-[#6A381F] hover:bg-[#F5EFE6]'
          }`}
        >
          <Grid3X3 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Bottom-Right Minimap */}
      <div
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute right-3 bottom-3 z-20 flex flex-col items-end gap-1.5"
      >
        {showMinimap && elements.length > 0 && (
          <div className="hidden h-28 w-44 overflow-hidden rounded-xl border border-[#6A381F]/25 bg-white/95 p-1 shadow-md sm:block">
            <svg
              className="h-full w-full"
              viewBox={`${miniBounds.minX} ${miniBounds.minY} ${miniBounds.w} ${miniBounds.h}`}
              preserveAspectRatio="xMidYMid meet"
            >
              {elements.map((el) => (
                <rect
                  key={el.id}
                  x={el.x}
                  y={el.y}
                  width={Math.max(30, el.width)}
                  height={Math.max(24, el.height)}
                  rx={6}
                  fill={el.color || '#FFFFB3'}
                  stroke="#6A381F"
                  strokeOpacity={0.35}
                  strokeWidth={12}
                />
              ))}
            </svg>
          </div>
        )}
        <button
          type="button"
          title={showMinimap ? 'Ocultar minimapa' : 'Mostrar minimapa'}
          onClick={() => setShowMinimap((v) => !v)}
          className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-lg border border-[#6A381F]/20 bg-white/95 px-2.5 text-[11px] font-bold text-[#6A381F] shadow-sm hover:bg-[#F5EFE6]"
        >
          <MapIcon className="h-3.5 w-3.5" />
          <span className="hidden sm:inline">Mapa</span>
        </button>
      </div>
    </div>
  );
}
