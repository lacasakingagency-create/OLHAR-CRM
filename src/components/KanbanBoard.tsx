import { useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  FileText,
  Plus,
  XCircle,
} from 'lucide-react';
import { STAGES } from '../data/initialData';
import { CrmSettings, Lead, Stage } from '../types/crm';
import {
  formatCurrency,
  formatRelativeDateTime,
  getActionTiming,
  getConsecutiveFails,
  getIdleDays,
  getResultTone,
  isTerminalStage,
  sortEventsDesc,
} from '../utils/crmHelpers';

interface KanbanBoardProps {
  leads: Lead[];
  settings: CrmSettings;
  onSelectLead: (leadId: string) => void;
  onMoveStage: (leadId: string, newStage: Stage) => void;
  onOpenNewLeadWithStage: (stage: Stage) => void;
  canCreateLead?: boolean;
  canEditLead?: boolean;
}

export function KanbanBoard({
  leads,
  settings,
  onSelectLead,
  onMoveStage,
  onOpenNewLeadWithStage,
  canCreateLead = true,
  canEditLead = true,
}: KanbanBoardProps) {
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<Stage | null>(null);
  const now = Date.now();

  return (
    <main
      aria-label="Funil Kanban de prospecção"
      className="board-scroll mx-auto flex max-w-[1440px] snap-x snap-proximity gap-3.5 overflow-x-auto px-4 pt-2 pb-24 sm:px-6 md:pb-8"
    >
      {STAGES.map((stage) => {
        const items = leads.filter((l) => l.stage === stage);
        const stageTotal = items.reduce(
          (sum, l) => sum + (l.estimatedValue || 0),
          0,
        );
        const isDropTarget = dragOverStage === stage;

        return (
          <section
            key={stage}
            aria-label={`Coluna ${stage}`}
            onDragOver={(e) => {
              e.preventDefault();
              if (dragOverStage !== stage) setDragOverStage(stage);
            }}
            onDragLeave={() => {
              if (dragOverStage === stage) setDragOverStage(null);
            }}
            onDrop={(e) => {
              e.preventDefault();
              const leadId =
                e.dataTransfer.getData('text/plain') || draggedId;
              setDragOverStage(null);
              setDraggedId(null);
              if (leadId && canEditLead) {
                onMoveStage(leadId, stage);
              }
            }}
            className={`flex w-[276px] shrink-0 snap-start flex-col rounded-xl border p-2.5 transition-colors ${
              isDropTarget
                ? 'border-[#6a381f] bg-[#e9e989] dark:border-[#ffffb3] dark:bg-[#2f1b0f]'
                : 'border-[#6a381f]/20 bg-[#eded93] dark:border-[#ffffb3]/20 dark:bg-[#1f1109]'
            }`}
          >
            <div className="mb-2.5 flex items-baseline justify-between gap-2 px-1">
              <div className="min-w-0">
                <h2 className="truncate text-sm font-semibold text-[#6a381f] dark:text-[#ffffb3]">
                  {stage}
                </h2>
                {stageTotal > 0 && (
                  <p className="font-mono-num text-[11px] text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                    {formatCurrency(stageTotal, settings.currencySymbol)}
                  </p>
                )}
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <span className="font-mono-num text-xs font-semibold text-[#6a381f]/80 dark:text-[#ffffb3]/80">
                  {items.length}
                </span>
                {canCreateLead && (
                  <button
                    type="button"
                    onClick={() => onOpenNewLeadWithStage(stage)}
                    aria-label={`Adicionar lead em ${stage}`}
                    title={`Adicionar lead em ${stage}`}
                    className="inline-flex h-7 w-7 cursor-pointer items-center justify-center rounded-md text-[#6a381f]/75 transition-colors hover:bg-[#ffffb3] hover:text-[#6a381f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:text-[#ffffb3]/75 dark:hover:bg-[#2f1b0f] dark:hover:text-[#ffffb3]"
                  >
                    <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>

            <div className="flex flex-1 flex-col gap-2">
              {items.length === 0 ? (
                <div className="flex min-h-[96px] items-center justify-center rounded-lg border border-dashed border-[#6a381f]/25 px-3 py-5 text-center text-xs text-[#6a381f]/70 dark:border-[#ffffb3]/25 dark:text-[#ffffb3]/70">
                  Sem leads nesta etapa
                </div>
              ) : (
                items.map((lead) => {
                  const sortedEvs = sortEventsDesc(lead.events);
                  const last = sortedEvs[0];
                  const latestNoteEvent = sortedEvs.find(
                    (ev) => ev.note && ev.note.trim().length > 0,
                  );
                  const fails = getConsecutiveFails(lead);
                  const idle = getIdleDays(lead, now);
                  const timing = getActionTiming(lead.next, now);
                  const lastTone = last ? getResultTone(last.res) : 'neutral';

                  return (
                    <button
                      key={lead.id}
                      type="button"
                      draggable
                      onDragStart={(e) => {
                        setDraggedId(lead.id);
                        e.dataTransfer.setData('text/plain', lead.id);
                        e.dataTransfer.effectAllowed = 'move';
                      }}
                      onDragEnd={() => {
                        setDraggedId(null);
                        setDragOverStage(null);
                      }}
                      onClick={() => onSelectLead(lead.id)}
                      className={`group w-full cursor-pointer rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-3.5 text-left transition-all hover:border-[#6a381f]/60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/20 dark:bg-[#24140b] dark:hover:border-[#ffffb3]/60 ${
                        draggedId === lead.id ? 'opacity-50' : 'opacity-100'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <strong className="text-[15px] leading-snug font-semibold text-[#6a381f] dark:text-[#ffffb3]">
                          {lead.name}
                        </strong>
                      </div>

                      <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                        <span>{lead.product}</span>
                        {lead.contact && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="truncate">{lead.contact}</span>
                          </>
                        )}
                        {lead.estimatedValue ? (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="font-mono-num">
                              {formatCurrency(
                                lead.estimatedValue,
                                settings.currencySymbol,
                              )}
                            </span>
                          </>
                        ) : null}
                      </div>

                      <div className="mt-2.5 space-y-1.5 border-t border-[#6a381f]/15 pt-2.5 text-xs dark:border-[#ffffb3]/15">
                        {/* Last contact line */}
                        <div className="flex items-center gap-1.5">
                          {last ? (
                            <>
                              {lastTone === 'positive' ? (
                                <CheckCircle2
                                  className="h-3.5 w-3.5 shrink-0 text-[#15803D] dark:text-[#4CC38A]"
                                  aria-hidden="true"
                                />
                              ) : lastTone === 'negative' ? (
                                <XCircle
                                  className="h-3.5 w-3.5 shrink-0 text-[#C2410C] dark:text-[#FB923C]"
                                  aria-hidden="true"
                                />
                              ) : (
                                <FileText
                                  className="h-3.5 w-3.5 shrink-0 text-[#6a381f]/80 dark:text-[#ffffb3]/80"
                                  aria-hidden="true"
                                />
                              )}
                              <span
                                className={
                                  lastTone === 'positive'
                                    ? 'font-medium text-[#15803D] dark:text-[#4CC38A]'
                                    : lastTone === 'negative'
                                      ? 'font-medium text-[#C2410C] dark:text-[#FB923C]'
                                      : 'font-medium text-[#6a381f] dark:text-[#ffffb3]'
                                }
                              >
                                {last.type}: {last.res}
                              </span>
                            </>
                          ) : (
                            <span className="text-[#6a381f]/70 dark:text-[#ffffb3]/70">
                              Sem contacto registado
                            </span>
                          )}
                        </div>

                        {/* Latest saved contact note preview */}
                        {latestNoteEvent && (
                          <p className="line-clamp-2 text-[11px] leading-snug text-[#6a381f]/85 dark:text-[#ffffb3]/85">
                            Nota: {latestNoteEvent.note}
                          </p>
                        )}

                        {/* Next action line */}
                        {lead.next && (
                          <div className="flex items-center gap-1.5">
                            <Calendar
                              className={`h-3.5 w-3.5 shrink-0 ${
                                timing === 'overdue'
                                  ? 'text-[#C2410C] dark:text-[#FB923C]'
                                  : 'text-[#6a381f] dark:text-[#ffffb3]'
                              }`}
                              aria-hidden="true"
                            />
                            <span
                              className={`truncate font-medium tabular-nums ${
                                timing === 'overdue'
                                  ? 'text-[#C2410C] dark:text-[#FB923C]'
                                  : 'text-[#6a381f] dark:text-[#ffffb3]'
                              }`}
                            >
                              {timing === 'overdue' ? 'Atrasado: ' : ''}
                              {lead.next.label} ·{' '}
                              {formatRelativeDateTime(lead.next.t, now)}
                            </span>
                          </div>
                        )}

                        {/* Alerts line (unanswered streak or idle) */}
                        {(fails >= 2 ||
                          (idle !== null &&
                            idle >= 5 &&
                            !isTerminalStage(lead.stage))) && (
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[#C2410C] dark:text-[#FB923C]">
                            <span className="inline-flex items-center gap-1 font-medium">
                              <AlertTriangle
                                className="h-3.5 w-3.5 shrink-0"
                                aria-hidden="true"
                              />
                              {fails >= 2 ? `${fails} sem resposta` : ''}
                            </span>
                            {idle !== null &&
                              idle >= 5 &&
                              !isTerminalStage(lead.stage) && (
                                <span className="inline-flex items-center gap-1 font-medium tabular-nums">
                                  <Clock
                                    className="h-3.5 w-3.5 shrink-0"
                                    aria-hidden="true"
                                  />
                                  parado há {idle} dias
                                </span>
                              )}
                          </div>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>
          </section>
        );
      })}
    </main>
  );
}
