import { useState } from 'react';
import { Brain, Loader2, Sparkles, X } from 'lucide-react';
import type { BoardTemplateContext } from '../data/boardTemplates';
import {
  generateBoardWithBrain,
  type BrainBoardGenerationResult,
} from '../services/brainBoardGenerator';

interface BoardBrainAssistantDrawerProps {
  open: boolean;
  organizationId: string;
  context: BoardTemplateContext;
  onClose: () => void;
  onApplyResult: (result: BrainBoardGenerationResult, mode: 'append' | 'new') => void;
}

const BRAIN_BOARD_PROMPTS = [
  'Cria um mapa mental da estratégia comercial da empresa.',
  'Transforma estas ideias num plano de negócios visual.',
  'Cria um fluxograma do processo de atendimento ao cliente.',
  'Organiza este projeto num quadro Kanban.',
  'Transforma esta reunião numa lista visual de tarefas.',
  'Cria um organograma com os departamentos e responsáveis.',
];

export function BoardBrainAssistantDrawer({
  open,
  organizationId,
  context,
  onClose,
  onApplyResult,
}: BoardBrainAssistantDrawerProps) {
  const [prompt, setPrompt] = useState('');
  const [mode, setMode] = useState<'append' | 'new'>('append');
  const [loading, setLoading] = useState(false);
  const [lastResult, setLastResult] = useState<BrainBoardGenerationResult | null>(null);

  if (!open) return null;

  const runGeneration = async (text: string) => {
    const clean = text.trim();
    if (!clean) return;
    setLoading(true);
    setLastResult(null);
    try {
      const res = await generateBoardWithBrain({
        prompt: clean,
        organizationId,
        context,
      });
      setLastResult(res);
      onApplyResult(res, mode);
    } finally {
      setLoading(false);
    }
  };

  return (
    <aside className="absolute top-0 right-0 z-30 flex h-full w-88 max-w-[92vw] flex-col border-l border-[#6A381F]/20 bg-[#FCFBF6] shadow-2xl">
      <div className="flex items-center justify-between border-b border-[#6A381F]/15 bg-[#6A381F] px-4 py-3 text-[#FFFFB3]">
        <div className="flex items-center gap-2">
          <Brain className="h-4 w-4" />
          <div>
            <p className="font-display text-xs font-extrabold">
              ABIZMAR BRAIN → BOARD
            </p>
            <p className="text-[10px] opacity-80">
              Gera e edita estruturas visuais com dados reais
            </p>
          </div>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Fechar assistente BRAIN"
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg hover:bg-white/15"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto p-4 text-xs">
        <div className="flex gap-1.5 rounded-lg bg-[#F5EFE6] p-1">
          <button
            type="button"
            onClick={() => setMode('append')}
            className={`flex-1 cursor-pointer rounded-md py-1.5 text-[11px] font-bold transition-colors ${
              mode === 'append' ? 'bg-[#6A381F] text-[#FFFFB3]' : 'text-[#6A381F]'
            }`}
          >
            Inserir neste quadro
          </button>
          <button
            type="button"
            onClick={() => setMode('new')}
            className={`flex-1 cursor-pointer rounded-md py-1.5 text-[11px] font-bold transition-colors ${
              mode === 'new' ? 'bg-[#6A381F] text-[#FFFFB3]' : 'text-[#6A381F]'
            }`}
          >
            Criar novo quadro
          </button>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            void runGeneration(prompt);
          }}
          className="space-y-2"
        >
          <label className="block font-bold text-[#6A381F]">
            O que pretende construir no quadro?
          </label>
          <textarea
            rows={4}
            value={prompt}
            onChange={(e) => setPrompt(e.target.value)}
            placeholder="Ex.: Transforma estas ideias de campanha num quadro Kanban com prioridades e metas..."
            className="w-full rounded-xl border border-[#6A381F]/25 bg-white p-2.5 text-xs outline-none focus:border-[#6A381F]"
          />
          <button
            type="submit"
            disabled={loading || !prompt.trim()}
            className="inline-flex min-h-[38px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-[#6A381F] px-3 text-xs font-bold text-[#FFFFB3] hover:bg-[#532A16] disabled:opacity-50"
          >
            {loading ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>A gerar estrutura visual...</span>
              </>
            ) : (
              <>
                <Sparkles className="h-3.5 w-3.5" />
                <span>Gerar no ABIZMAR BOARD</span>
              </>
            )}
          </button>
        </form>

        <div>
          <p className="mb-2 text-[11px] font-bold text-[#6A381F]/80">
            Comandos rápidos inteligentes
          </p>
          <div className="space-y-1.5">
            {BRAIN_BOARD_PROMPTS.map((cmd) => (
              <button
                key={cmd}
                type="button"
                disabled={loading}
                onClick={() => {
                  setPrompt(cmd);
                  void runGeneration(cmd);
                }}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border border-[#6A381F]/15 bg-white px-3 py-2 text-left text-[11px] font-medium hover:border-[#6A381F]/45 hover:bg-[#FFFFB3]/40 disabled:opacity-50"
              >
                <span>{cmd}</span>
                <Sparkles className="h-3 w-3 shrink-0 text-[#6A381F]" />
              </button>
            ))}
          </div>
        </div>

        {lastResult && (
          <div className="rounded-xl border border-[#6A381F]/20 bg-[#FFFFB3]/60 p-3 text-[11px]">
            <p className="font-extrabold text-[#6A381F]">{lastResult.summary}</p>
            <p className="mt-1 opacity-75">
              Origem:{' '}
              {lastResult.source === 'ai'
                ? `IA no servidor (${lastResult.providerOrigin || 'ativo'})`
                : 'Dados reais da organização'}
              {' · '}
              {lastResult.elements.length} elemento(s), {lastResult.connectors.length} ligação(ões).
            </p>
            {lastResult.notice && (
              <p className="mt-1 text-[10px] opacity-70">{lastResult.notice}</p>
            )}
          </div>
        )}
      </div>
    </aside>
  );
}
