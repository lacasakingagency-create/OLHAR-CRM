import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Plug,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import {
  getToolDefinition,
  resolveToolDisplayState,
  type SavedToolConnection,
  type ToolConnectionsMap,
  type ToolId,
} from '../features/integrations/toolConnections';
import type { CommunicationIntegrationStatus } from '../features/communication/types/communication';

interface ToolConnectModalProps {
  open: boolean;
  toolId: ToolId | null;
  connections: ToolConnectionsMap;
  serverStatus: CommunicationIntegrationStatus | null;
  onClose: () => void;
  onSave: (conn: SavedToolConnection) => void;
  onDisconnect: (toolId: ToolId) => void;
}

export function ToolConnectModal({
  open,
  toolId,
  connections,
  serverStatus,
  onClose,
  onSave,
  onDisconnect,
}: ToolConnectModalProps) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);

  const def = toolId ? getToolDefinition(toolId) : null;
  const existing = toolId ? connections[toolId] : undefined;

  useEffect(() => {
    if (!open || !def || !toolId) return;
    const initial: Record<string, string> = {};
    for (const f of def.fields) {
      initial[f.key] =
        existing?.fields?.[f.key] ??
        (f.type === 'select' ? f.options?.[0]?.value || '' : '');
    }
    setValues(initial);
    setError(null);
  }, [open, toolId, def, existing]);

  if (!open || !def || !toolId) return null;

  const displayState = resolveToolDisplayState(toolId, connections, serverStatus);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    for (const f of def.fields) {
      const val = (values[f.key] || '').trim();
      if (f.required && !val) {
        setError(`Preencha o campo obrigatório: ${f.label}.`);
        return;
      }
      if (f.type === 'email' && val && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(val)) {
        setError(`Introduza um email válido em "${f.label}".`);
        return;
      }
      if (f.type === 'tel' && val && val.replace(/\D/g, '').length < 7) {
        setError(`Introduza um número de telefone válido com indicativo em "${f.label}".`);
        return;
      }
    }

    const now = Date.now();
    const cleaned: Record<string, string> = {};
    for (const [k, v] of Object.entries(values)) {
      cleaned[k] = v.trim();
    }

    onSave({
      toolId,
      enabled: true,
      fields: cleaned,
      connectedAt: existing?.connectedAt || now,
      updatedAt: now,
    });
    onClose();
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`Conectar ${def.name}`}
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[#1a0e08]/70 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <form
        onSubmit={handleSubmit}
        className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[#6a381f]/25 bg-[#ffffb3] text-[#6a381f] shadow-2xl dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#6a381f]/20 px-5 py-4 dark:border-[#ffffb3]/20">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">
              <Plug className="h-4.5 w-4.5" aria-hidden="true" />
            </span>
            <div>
              <h2 className="font-display text-base font-extrabold leading-tight">
                {def.name}
              </h2>
              <p className="text-[11px] opacity-75">
                {def.category} · Estado: {displayState.label}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar janela de conexão"
            className="flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-lg hover:bg-[#f4f49e] dark:hover:bg-[#2f1b0f]"
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
          <p className="text-xs leading-relaxed opacity-85">{def.modalIntro}</p>

          <div className="flex items-start gap-2 rounded-xl border border-[#6a381f]/20 bg-[#f4f49e]/65 p-3 text-[11px] dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
            <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <div>
              <p className="font-semibold">{def.securityNote}</p>
              {def.serverKeyLabel && (
                <p className="mt-0.5 font-mono text-[10px] opacity-75">
                  Variável no servidor: {def.serverKeyLabel}{' '}
                  {displayState.serverConfigured ? '(ativa)' : '(pendente)'}
                </p>
              )}
            </div>
          </div>

          <div className="space-y-3">
            {def.fields.map((field) => (
              <label key={field.key} className="block space-y-1">
                <span className="text-xs font-bold">
                  {field.label}
                  {field.required ? ' *' : ''}
                </span>
                {field.type === 'select' ? (
                  <select
                    value={values[field.key] || ''}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-white px-3 text-sm text-[#2D1A0E] outline-none focus:border-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  >
                    {(field.options || []).map((opt) => (
                      <option key={opt.value} value={opt.value}>
                        {opt.label}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type={field.type}
                    required={field.required}
                    value={values[field.key] || ''}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    placeholder={field.placeholder}
                    className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-white px-3 text-sm text-[#2D1A0E] outline-none focus:border-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  />
                )}
                {field.helper && (
                  <span className="block text-[11px] opacity-70">{field.helper}</span>
                )}
              </label>
            ))}
          </div>

          {error && (
            <p
              role="alert"
              className="rounded-lg bg-[#FDEADF] px-3 py-2 text-xs font-semibold text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]"
            >
              {error}
            </p>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#6a381f]/20 px-5 py-3.5 dark:border-[#ffffb3]/20">
          {existing?.enabled ? (
            <button
              type="button"
              onClick={() => {
                onDisconnect(toolId);
                onClose();
              }}
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border border-red-300 bg-red-50 px-3 text-xs font-bold text-red-800 hover:bg-red-100 dark:border-red-900 dark:bg-red-950/50 dark:text-red-300"
            >
              <Trash2 className="h-3.5 w-3.5" />
              <span>Desconectar</span>
            </button>
          ) : (
            <span />
          )}

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[40px] cursor-pointer rounded-lg border border-[#6a381f]/25 px-4 text-xs font-semibold hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:hover:bg-[#2f1b0f]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-bold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              <span>Guardar e conectar</span>
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
