import {
  Activity,
  BarChart3,
  Bot,
  Briefcase,
  Compass,
  Headphones,
  Megaphone,
  TrendingUp,
  Workflow,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { AgentId, AgentWithRuntime } from '../types/ai';

const AGENT_ICONS: Record<AgentId, LucideIcon> = {
  'olhar-orchestrator': Bot,
  'olhar-sales': TrendingUp,
  'olhar-marketing': Megaphone,
  'olhar-support': Headphones,
  'olhar-finance': BarChart3,
  'olhar-intelligence': Activity,
  'olhar-management': Briefcase,
  'olhar-prospecting': Compass,
  'olhar-automation': Workflow,
};

interface AgentCardsPanelProps {
  agents: AgentWithRuntime[];
  activeAgentId: AgentId;
  onStartConversation: (agentId: AgentId) => void;
}

export function AgentCardsPanel({
  agents,
  activeAgentId,
  onStartConversation,
}: AgentCardsPanelProps) {
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {agents.map((agent) => {
        const Icon = AGENT_ICONS[agent.id] || Bot;
        const isSelected = agent.id === activeAgentId;

        return (
          <article
            key={agent.id}
            className={`flex flex-col justify-between rounded-xl border p-4 transition-colors ${
              isSelected
                ? 'border-[#6a381f] bg-[#ffffb3] dark:border-[#ffffb3] dark:bg-[#2f1b0f]'
                : 'border-[#6a381f]/20 bg-[#ffffb3] dark:border-[#ffffb3]/20 dark:bg-[#24140b]'
            }`}
          >
            <div>
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]">
                    <Icon className="h-4 w-4" aria-hidden="true" />
                  </div>
                  <div className="min-w-0">
                    <h3 className="font-display truncate text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
                      {agent.name}
                    </h3>
                    <p className="truncate text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                      {agent.specialty}
                    </p>
                  </div>
                </div>
              </div>

              <div className="mt-2.5 flex flex-wrap items-center gap-x-2 text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                <span
                  className={
                    agent.active
                      ? 'font-semibold text-[#15803D] dark:text-[#4CC38A]'
                      : 'font-semibold text-[#C2410C] dark:text-[#FB923C]'
                  }
                >
                  {agent.active ? 'Ativo' : 'Inativo'}
                </span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-num">{agent.defaultModel}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono-num tabular-nums">
                  {agent.metrics.totalRuns} exec.
                </span>
              </div>

              <p className="mt-2.5 text-xs leading-relaxed text-[#6a381f]/85 dark:text-[#ffffb3]/85">
                {agent.description}
              </p>

              <p className="mt-2 text-[11px] text-[#6a381f]/70 dark:text-[#ffffb3]/70">
                <strong className="text-[#6a381f] dark:text-[#ffffb3]">
                  Limite:{' '}
                </strong>
                {agent.operationalLimits[0]}
              </p>
            </div>

            <div className="mt-4 border-t border-[#6a381f]/15 pt-3 dark:border-[#ffffb3]/15">
              <button
                type="button"
                onClick={() => onStartConversation(agent.id)}
                className="min-h-[40px] w-full cursor-pointer whitespace-nowrap rounded-lg bg-[#6a381f] px-4 py-2 text-xs font-semibold text-[#ffffb3] transition-colors hover:bg-[#532a16] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
              >
                Iniciar conversa com {agent.shortName}
              </button>
            </div>
          </article>
        );
      })}
    </div>
  );
}
