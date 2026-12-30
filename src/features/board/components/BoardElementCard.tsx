import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  GitBranch,
  Lock,
  MessageSquare,
  Plus,
  Target,
  Trash2,
  User,
} from 'lucide-react';
import type {
  AnchorSide,
  BoardElement,
  KanbanCardItem,
} from '../types/board';

interface BoardElementCardProps {
  element: BoardElement;
  selected: boolean;
  commentCount: number;
  connectingFromId: string | null;
  currencySymbol: string;
  onPointerDownMove: (e: React.PointerEvent, el: BoardElement) => void;
  onPointerDownResize: (e: React.PointerEvent, el: BoardElement) => void;
  onUpdate: (elId: string, patch: Partial<BoardElement>) => void;
  onAddMindmapChild: (parent: BoardElement) => void;
  onStartConnect: (elId: string, side: AnchorSide) => void;
  onCompleteConnect: (elId: string, side: AnchorSide) => void;
  onOpenComments: (elId: string) => void;
  onOpenConvertCrm: (el: BoardElement, kanbanCard?: KanbanCardItem) => void;
}

const ANCHOR_SIDES: AnchorSide[] = ['top', 'right', 'bottom', 'left'];

function anchorPositionClass(side: AnchorSide): string {
  switch (side) {
    case 'top':
      return 'left-1/2 -top-2 -translate-x-1/2';
    case 'right':
      return '-right-2 top-1/2 -translate-y-1/2';
    case 'bottom':
      return 'left-1/2 -bottom-2 -translate-x-1/2';
    case 'left':
      return '-left-2 top-1/2 -translate-y-1/2';
  }
}

export function BoardElementCard({
  element,
  selected,
  commentCount,
  connectingFromId,
  currencySymbol,
  onPointerDownMove,
  onPointerDownResize,
  onUpdate,
  onAddMindmapChild,
  onStartConnect,
  onCompleteConnect,
  onOpenComments,
  onOpenConvertCrm,
}: BoardElementCardProps) {
  const [editing, setEditing] = useState(false);

  const isDarkBg = element.color.toUpperCase() === '#6A381F';
  const fg = element.textColor || (isDarkBg ? '#FFFFB3' : '#2D1A0E');
  const shape = element.meta?.shape || 'rounded';

  const handleStopAndEdit = (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!element.locked) setEditing(true);
  };

  const handlePatchMeta = (metaPatch: Record<string, unknown>) => {
    onUpdate(element.id, {
      meta: { ...(element.meta || {}), ...metaPatch },
      updatedAt: Date.now(),
    });
  };

  const handleConnectorDotClick = (e: React.MouseEvent, side: AnchorSide) => {
    e.stopPropagation();
    if (connectingFromId && connectingFromId !== element.id) {
      onCompleteConnect(element.id, side);
    } else {
      onStartConnect(element.id, side);
    }
  };

  const radiusClass =
    element.type === 'flowchart' && shape === 'pill'
      ? 'rounded-full'
      : element.type === 'flowchart' && shape === 'rect'
        ? 'rounded-md'
        : element.type === 'mindmap'
          ? 'rounded-2xl'
          : 'rounded-xl';

  const frameStyle = element.type === 'frame';
  const diamondStyle = element.type === 'flowchart' && shape === 'diamond';
  const parallelogramStyle = element.type === 'flowchart' && shape === 'parallelogram';

  return (
    <div
      data-board-element-id={element.id}
      style={{
        left: element.x,
        top: element.y,
        width: element.width,
        height: element.height,
        zIndex: selected ? 999 : element.zIndex,
        backgroundColor: diamondStyle ? 'transparent' : element.color,
        color: fg,
        borderColor: selected
          ? '#6A381F'
          : element.borderColor || (frameStyle ? 'rgba(106,56,31,0.35)' : 'rgba(106,56,31,0.22)'),
        transform: parallelogramStyle ? 'skewX(-10deg)' : undefined,
      }}
      onPointerDown={(e) => {
        if (connectingFromId && connectingFromId !== element.id) {
          e.stopPropagation();
          onCompleteConnect(element.id, 'left');
          return;
        }
        onPointerDownMove(e, element);
      }}
      onDoubleClick={handleStopAndEdit}
      className={`group absolute select-none transition-shadow ${radiusClass} ${
        frameStyle
          ? 'border-2 border-dashed'
          : diamondStyle
            ? ''
            : 'border shadow-[0_6px_20px_rgba(45,26,14,0.10)]'
      } ${selected ? 'ring-2 ring-[#6A381F] ring-offset-2 ring-offset-[#FCFBF6] dark:ring-[#FFFFB3]' : ''} ${
        element.locked ? 'cursor-default' : 'cursor-grab active:cursor-grabbing'
      }`}
    >
      {/* Diamond SVG backdrop */}
      {diamondStyle && (
        <svg
          className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          aria-hidden="true"
        >
          <polygon
            points="50,2 98,50 50,98 2,50"
            fill={element.color}
            stroke={selected ? '#6A381F' : 'rgba(106,56,31,0.35)'}
            strokeWidth={selected ? 2.5 : 1.6}
          />
        </svg>
      )}

      {/* Content Container */}
      <div
        className={`relative flex h-full w-full flex-col overflow-hidden ${
          diamondStyle ? 'items-center justify-center p-6 text-center' : 'p-3'
        }`}
        style={{ transform: parallelogramStyle ? 'skewX(10deg)' : undefined }}
      >
        {/* Top indicator strip */}
        {(element.locked || element.meta?.crmEntityType || element.meta?.tag || commentCount > 0) && (
          <div className="mb-1 flex flex-wrap items-center justify-between gap-1 text-[10px] font-semibold opacity-80">
            <div className="flex min-w-0 items-center gap-1.5">
              {element.locked && <Lock className="h-3 w-3 shrink-0" />}
              {element.meta?.tag && <span className="truncate">{element.meta.tag}</span>}
              {element.meta?.crmEntityType && (
                <span className="inline-flex items-center gap-0.5 text-[#15803D]">
                  <CheckCircle2 className="h-3 w-3" />
                  <span>CRM</span>
                </span>
              )}
            </div>
            {commentCount > 0 && (
              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenComments(element.id);
                }}
                className="inline-flex cursor-pointer items-center gap-0.5 rounded bg-black/10 px-1.5 py-0.5 hover:bg-black/20"
              >
                <MessageSquare className="h-2.5 w-2.5" />
                <span>{commentCount}</span>
              </button>
            )}
          </div>
        )}

        {/* Editable Header */}
        {editing && element.type !== 'kanban' && element.type !== 'table' && element.type !== 'timeline' ? (
          <input
            type="text"
            autoFocus
            value={element.title}
            onPointerDown={(e) => e.stopPropagation()}
            onChange={(e) => onUpdate(element.id, { title: e.target.value, updatedAt: Date.now() })}
            onBlur={() => setEditing(false)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') setEditing(false);
            }}
            className="w-full rounded bg-black/5 px-1.5 py-0.5 text-sm font-extrabold outline-none"
          />
        ) : (
          <div
            className={`font-display font-extrabold leading-snug ${
              element.type === 'text' ? 'text-base' : element.type === 'frame' ? 'text-xs uppercase tracking-wider opacity-75' : 'text-sm'
            }`}
          >
            {element.title}
          </div>
        )}

        {/* SPECIALIZED RENDERERS */}
        {element.type === 'orgnode' && (
          <div className="mt-1.5 flex flex-1 flex-col justify-between text-[11px]">
            <p className="opacity-80">{element.meta?.role || element.content}</p>
            <div className="mt-2 flex items-center gap-1.5 border-t border-current/15 pt-1.5 font-semibold">
              <User className="h-3 w-3 shrink-0 opacity-70" />
              <input
                type="text"
                value={element.meta?.person || ''}
                placeholder="Responsável..."
                onPointerDown={(e) => e.stopPropagation()}
                onChange={(e) => handlePatchMeta({ person: e.target.value })}
                className="w-full bg-transparent text-[11px] font-semibold outline-none placeholder:opacity-50"
              />
            </div>
          </div>
        )}

        {element.type === 'goal' && (
          <div className="mt-1.5 flex flex-1 flex-col justify-between text-[11px]">
            <p className="line-clamp-2 opacity-80">{element.content}</p>
            <div className="mt-2 flex items-center gap-1.5 rounded-lg bg-black/5 px-2 py-1.5">
              <Target className="h-3.5 w-3.5 shrink-0" />
              <span className="text-[10px] font-semibold opacity-75">
                {element.meta?.currencyCode || currencySymbol}
              </span>
              <input
                type="number"
                min={0}
                value={element.meta?.targetAmount ?? 0}
                onPointerDown={(e) => e.stopPropagation()}
                onChange={(e) => handlePatchMeta({ targetAmount: Number(e.target.value) || 0 })}
                className="w-full bg-transparent font-mono-num text-xs font-extrabold outline-none"
                aria-label="Valor da meta"
              />
            </div>
            <button
              type="button"
              onPointerDown={(e) => e.stopPropagation()}
              onClick={(e) => {
                e.stopPropagation();
                onOpenConvertCrm(element);
              }}
              className="mt-1.5 cursor-pointer self-start text-[10px] font-bold underline underline-offset-2 opacity-85 hover:opacity-100"
            >
              Converter em meta real
            </button>
          </div>
        )}

        {element.type === 'kanban' && (
          <div
            className="mt-2 flex flex-1 gap-2.5 overflow-x-auto overflow-y-hidden pb-1"
            onPointerDown={(e) => e.stopPropagation()}
          >
            {(element.meta?.columns || []).map((col, colIdx, allCols) => (
              <div
                key={col.id}
                className="flex min-w-[210px] flex-1 flex-col rounded-lg border border-[#6A381F]/15 bg-[#FCFBF6] p-2"
              >
                <div
                  className="mb-2 flex items-center justify-between rounded-md px-2 py-1 text-[11px] font-extrabold text-[#2D1A0E]"
                  style={{ backgroundColor: col.color || '#F5EFE6' }}
                >
                  <span className="truncate">{col.title}</span>
                  <span className="font-mono-num text-[10px] opacity-70">{col.cards.length}</span>
                </div>
                <div className="flex-1 space-y-1.5 overflow-y-auto pr-0.5">
                  {col.cards.map((card) => (
                    <div
                      key={card.id}
                      className="rounded-md border border-[#6A381F]/15 bg-white p-2 text-[11px] text-[#2D1A0E] shadow-xs"
                    >
                      <input
                        type="text"
                        value={card.title}
                        onChange={(e) => {
                          const nextCols = allCols.map((c) =>
                            c.id !== col.id
                              ? c
                              : {
                                  ...c,
                                  cards: c.cards.map((it) =>
                                    it.id === card.id ? { ...it, title: e.target.value } : it,
                                  ),
                                },
                          );
                          handlePatchMeta({ columns: nextCols });
                        }}
                        className="w-full bg-transparent text-[11px] font-semibold outline-none"
                      />
                      <div className="mt-1.5 flex items-center justify-between gap-1 text-[10px]">
                        <div className="flex items-center gap-0.5">
                          <button
                            type="button"
                            disabled={colIdx === 0}
                            title="Mover para coluna anterior"
                            onClick={() => {
                              const prevCol = allCols[colIdx - 1];
                              if (!prevCol) return;
                              const nextCols = allCols.map((c) => {
                                if (c.id === col.id) return { ...c, cards: c.cards.filter((it) => it.id !== card.id) };
                                if (c.id === prevCol.id) return { ...c, cards: [...c.cards, card] };
                                return c;
                              });
                              handlePatchMeta({ columns: nextCols });
                            }}
                            className="cursor-pointer rounded p-0.5 hover:bg-[#F5EFE6] disabled:opacity-25"
                          >
                            <ArrowLeft className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            disabled={colIdx === allCols.length - 1}
                            title="Mover para próxima coluna"
                            onClick={() => {
                              const nextCol = allCols[colIdx + 1];
                              if (!nextCol) return;
                              const nextCols = allCols.map((c) => {
                                if (c.id === col.id) return { ...c, cards: c.cards.filter((it) => it.id !== card.id) };
                                if (c.id === nextCol.id) return { ...c, cards: [...c.cards, card] };
                                return c;
                              });
                              handlePatchMeta({ columns: nextCols });
                            }}
                            className="cursor-pointer rounded p-0.5 hover:bg-[#F5EFE6] disabled:opacity-25"
                          >
                            <ArrowRight className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            title="Converter cartão em Lead/Tarefa no CRM"
                            onClick={() => onOpenConvertCrm(element, card)}
                            className="ml-1 cursor-pointer font-bold text-[#6A381F] underline underline-offset-2"
                          >
                            CRM
                          </button>
                        </div>
                        <button
                          type="button"
                          title="Remover cartão"
                          onClick={() => {
                            const nextCols = allCols.map((c) =>
                              c.id === col.id
                                ? { ...c, cards: c.cards.filter((it) => it.id !== card.id) }
                                : c,
                            );
                            handlePatchMeta({ columns: nextCols });
                          }}
                          className="cursor-pointer rounded p-0.5 text-red-700/70 hover:bg-red-50"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
                <button
                  type="button"
                  onClick={() => {
                    const newCard: KanbanCardItem = {
                      id: `kc-${Date.now().toString(36)}`,
                      title: 'Novo cartão',
                    };
                    const nextCols = allCols.map((c) =>
                      c.id === col.id ? { ...c, cards: [...c.cards, newCard] } : c,
                    );
                    handlePatchMeta({ columns: nextCols });
                  }}
                  className="mt-1.5 inline-flex cursor-pointer items-center justify-center gap-1 rounded-md border border-dashed border-[#6A381F]/30 py-1 text-[10px] font-bold text-[#6A381F] hover:bg-[#F5EFE6]"
                >
                  <Plus className="h-3 w-3" />
                  <span>Cartão</span>
                </button>
              </div>
            ))}
          </div>
        )}

        {element.type === 'table' && (
          <div
            className="mt-2 flex flex-1 flex-col overflow-hidden"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="flex-1 overflow-auto rounded-lg border border-[#6A381F]/20">
              <table className="w-full border-collapse text-[11px]">
                <thead>
                  <tr className="bg-[#6A381F] text-[#FFFFB3]">
                    {(element.meta?.headers || []).map((h, ci) => (
                      <th key={ci} className="border-r border-[#FFFFB3]/20 px-2 py-1.5 text-left font-bold last:border-r-0">
                        <input
                          type="text"
                          value={h}
                          onChange={(e) => {
                            const headers = [...(element.meta?.headers || [])];
                            headers[ci] = e.target.value;
                            handlePatchMeta({ headers });
                          }}
                          className="w-full bg-transparent outline-none"
                        />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {(element.meta?.rows || []).map((row, ri) => (
                    <tr key={ri} className={ri % 2 === 0 ? 'bg-white' : 'bg-[#FCFBF6]'}>
                      {row.map((cell, ci) => (
                        <td key={ci} className="border-t border-r border-[#6A381F]/12 px-2 py-1 last:border-r-0">
                          <input
                            type="text"
                            value={cell}
                            onChange={(e) => {
                              const rows = (element.meta?.rows || []).map((r) => [...r]);
                              rows[ri][ci] = e.target.value;
                              handlePatchMeta({ rows });
                            }}
                            className="w-full bg-transparent text-[#2D1A0E] outline-none"
                          />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-1.5 flex items-center gap-2 text-[10px] font-bold">
              <button
                type="button"
                onClick={() => {
                  const cols = element.meta?.headers?.length || 3;
                  const rows = [...(element.meta?.rows || []), Array(cols).fill('')];
                  handlePatchMeta({ rows });
                }}
                className="cursor-pointer rounded bg-[#F5EFE6] px-2 py-1 text-[#6A381F] hover:bg-[#EAE0D2]"
              >
                + Linha
              </button>
              <button
                type="button"
                onClick={() => {
                  const headers = [...(element.meta?.headers || []), 'Coluna'];
                  const rows = (element.meta?.rows || []).map((r) => [...r, '']);
                  handlePatchMeta({ headers, rows });
                }}
                className="cursor-pointer rounded bg-[#F5EFE6] px-2 py-1 text-[#6A381F] hover:bg-[#EAE0D2]"
              >
                + Coluna
              </button>
            </div>
          </div>
        )}

        {element.type === 'timeline' && (
          <div
            className="mt-2 flex flex-1 flex-col overflow-hidden"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <div className="mb-1.5 flex items-center justify-between text-[10px] font-semibold opacity-70">
              <span>{element.meta?.periodLabel || 'Cronograma'}</span>
              <span>Semana 1 · Semana 2 · Semana 3 · Semana 4</span>
            </div>
            <div className="flex-1 space-y-2 overflow-y-auto pr-1">
              {(element.meta?.milestones || []).map((ms, idx) => (
                <div key={ms.id} className="grid grid-cols-[170px_1fr_44px] items-center gap-2 text-[11px]">
                  <input
                    type="text"
                    value={ms.title}
                    onChange={(e) => {
                      const next = [...(element.meta?.milestones || [])];
                      next[idx] = { ...ms, title: e.target.value };
                      handlePatchMeta({ milestones: next });
                    }}
                    className="truncate rounded bg-[#F5EFE6]/70 px-1.5 py-0.5 font-semibold text-[#2D1A0E] outline-none"
                  />
                  <div className="relative h-6 rounded bg-[#EDE7DF]">
                    <div
                      className="absolute top-0 bottom-0 flex items-center rounded px-1.5 text-[10px] font-bold text-white"
                      style={{
                        left: `${ms.startPct}%`,
                        width: `${Math.max(12, Math.min(100 - ms.startPct, ms.durationPct))}%`,
                        backgroundColor: ms.color || '#6A381F',
                      }}
                    >
                      <span className="truncate">{ms.owner || ''}</span>
                    </div>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={100}
                    value={ms.progress}
                    onChange={(e) => {
                      const next = [...(element.meta?.milestones || [])];
                      next[idx] = { ...ms, progress: Math.max(0, Math.min(100, Number(e.target.value) || 0)) };
                      handlePatchMeta({ milestones: next });
                    }}
                    aria-label={`Progresso de ${ms.title}`}
                    className="rounded bg-[#F5EFE6]/70 px-1 py-0.5 text-right font-mono-num text-[10px] font-bold outline-none"
                  />
                </div>
              ))}
            </div>
            <button
              type="button"
              onClick={() => {
                const next = [
                  ...(element.meta?.milestones || []),
                  {
                    id: `ms-${Date.now().toString(36)}`,
                    title: 'Nova fase',
                    owner: 'Equipa',
                    startPct: 10,
                    durationPct: 30,
                    progress: 0,
                    color: '#0284C7',
                  },
                ];
                handlePatchMeta({ milestones: next });
              }}
              className="mt-1.5 cursor-pointer self-start rounded bg-[#F5EFE6] px-2 py-1 text-[10px] font-bold text-[#6A381F] hover:bg-[#EAE0D2]"
            >
              + Fase / Marco
            </button>
          </div>
        )}

        {/* Default editable body text for sticky, mindmap, flowchart, text, frame */}
        {(element.type === 'sticky' ||
          element.type === 'mindmap' ||
          element.type === 'flowchart' ||
          element.type === 'text' ||
          element.type === 'frame') && (
          editing ? (
            <textarea
              value={element.content}
              onPointerDown={(e) => e.stopPropagation()}
              onChange={(e) => onUpdate(element.id, { content: e.target.value, updatedAt: Date.now() })}
              onBlur={() => setEditing(false)}
              className="mt-1.5 flex-1 resize-none rounded bg-black/5 p-1.5 text-xs leading-relaxed outline-none"
            />
          ) : (
            <p className={`mt-1.5 flex-1 overflow-hidden whitespace-pre-wrap text-xs leading-relaxed opacity-85 ${frameStyle ? 'text-[11px] opacity-60' : ''}`}>
              {element.content}
            </p>
          )
        )}

        {/* Quick mindmap child branch button */}
        {element.type === 'mindmap' && !element.locked && (
          <button
            type="button"
            title="Adicionar ramo filho"
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => {
              e.stopPropagation();
              onAddMindmapChild(element);
            }}
            className="mt-1 inline-flex cursor-pointer items-center gap-1 self-end rounded-md bg-black/10 px-2 py-0.5 text-[10px] font-bold opacity-85 transition-opacity hover:opacity-100"
          >
            <GitBranch className="h-3 w-3" />
            <span>+ Ramo</span>
          </button>
        )}
      </div>

      {/* Connector anchor handles on hover / connecting mode */}
      {!element.locked &&
        ANCHOR_SIDES.map((side) => (
          <button
            key={side}
            type="button"
            title={connectingFromId ? 'Ligar aqui' : 'Criar ligação'}
            onPointerDown={(e) => e.stopPropagation()}
            onClick={(e) => handleConnectorDotClick(e, side)}
            className={`absolute flex h-4 w-4 cursor-crosshair items-center justify-center rounded-full border-2 border-white bg-[#6A381F] shadow-sm transition-opacity ${anchorPositionClass(side)} ${
              connectingFromId || selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
            }`}
          />
        ))}

      {/* Resize corner handle */}
      {!element.locked && (
        <div
          title="Redimensionar"
          onPointerDown={(e) => onPointerDownResize(e, element)}
          className="absolute right-0 bottom-0 h-4 w-4 cursor-nwse-resize rounded-br-lg opacity-0 transition-opacity group-hover:opacity-100"
          style={{
            background:
              'linear-gradient(135deg, transparent 45%, rgba(106,56,31,0.45) 45%, rgba(106,56,31,0.45) 60%, transparent 60%, transparent 72%, rgba(106,56,31,0.45) 72%)',
          }}
        />
      )}
    </div>
  );
}
