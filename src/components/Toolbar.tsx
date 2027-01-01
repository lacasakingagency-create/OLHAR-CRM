import { Download, Moon, Search, Sun, X } from 'lucide-react';
import { CrmFilters, CrmSettings, ThemePreference } from '../types/crm';

interface ToolbarProps {
  filters: CrmFilters;
  onChangeFilters: (next: CrmFilters) => void;
  products: string[];
  sources: string[];
  theme: ThemePreference;
  onToggleTheme: () => void;
  onExportCsv: () => void;
  totalMatching: number;
  totalLeads: number;
  settings: CrmSettings;
  canExportCsv?: boolean;
}

export function Toolbar({
  filters,
  onChangeFilters,
  products,
  sources,
  theme,
  onToggleTheme,
  onExportCsv,
  totalMatching,
  totalLeads,
  canExportCsv = true,
}: ToolbarProps) {
  const hasActiveFilters =
    filters.search.trim() !== '' ||
    filters.product !== 'all' ||
    filters.source !== 'all' ||
    filters.onlyUrgent;

  return (
    <section
      aria-label="Filtros e ações do funil"
      className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-3 px-4 pt-3 pb-2 sm:px-6"
    >
      <div className="flex flex-1 flex-wrap items-center gap-2.5">
        <div className="relative min-w-[210px] flex-1 sm:max-w-xs">
          <Search
            className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#6a381f]/70 dark:text-[#ffffb3]/70"
            aria-hidden="true"
          />
          <input
            type="search"
            value={filters.search}
            onChange={(e) =>
              onChangeFilters({ ...filters, search: e.target.value })
            }
            placeholder="Pesquisar empresa, contacto ou telefone..."
            aria-label="Pesquisar leads"
            className="min-h-[40px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] py-2 pr-3 pl-9 text-sm text-[#6a381f] placeholder:text-[#6a381f]/55 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3] dark:placeholder:text-[#ffffb3]/50"
          />
        </div>

        <select
          aria-label="Filtrar por produto"
          value={filters.product}
          onChange={(e) =>
            onChangeFilters({ ...filters, product: e.target.value })
          }
          className="min-h-[40px] rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
        >
          <option value="all">Todos os produtos</option>
          {products.map((p) => (
            <option key={p} value={p}>
              {p}
            </option>
          ))}
        </select>

        <select
          aria-label="Filtrar por origem"
          value={filters.source}
          onChange={(e) =>
            onChangeFilters({ ...filters, source: e.target.value })
          }
          className="hidden min-h-[40px] rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] sm:block dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
        >
          <option value="all">Todas as origens</option>
          {sources.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>

        <button
          type="button"
          aria-pressed={filters.onlyUrgent}
          onClick={() =>
            onChangeFilters({ ...filters, onlyUrgent: !filters.onlyUrgent })
          }
          className={`min-h-[40px] shrink-0 cursor-pointer whitespace-nowrap rounded-lg border px-3.5 py-2 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] ${
            filters.onlyUrgent
              ? 'border-[#6a381f] bg-[#6a381f] text-[#ffffb3] dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
              : 'border-[#6a381f]/25 bg-[#ffffb3] text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]'
          }`}
        >
          Só urgentes
        </button>

        {hasActiveFilters && (
          <button
            type="button"
            onClick={() =>
              onChangeFilters({
                search: '',
                product: 'all',
                source: 'all',
                onlyUrgent: false,
              })
            }
            className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1 whitespace-nowrap px-2 text-xs font-medium text-[#6a381f]/80 hover:text-[#6a381f] dark:text-[#ffffb3]/80 dark:hover:text-[#ffffb3]"
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Limpar ({totalMatching}/{totalLeads})</span>
          </button>
        )}
      </div>

      <div className="flex items-center gap-2">
        {canExportCsv && (
          <button
            type="button"
            onClick={onExportCsv}
            title="Exportar leads filtrados para CSV"
            className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3.5 py-2 text-sm font-medium text-[#6a381f] transition-colors hover:bg-[#f4f49e] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span className="hidden sm:inline">Exportar CSV</span>
          </button>
        )}

        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={
            theme === 'dark' ? 'Mudar para modo claro' : 'Mudar para modo escuro'
          }
          title={
            theme === 'dark' ? 'Mudar para modo claro' : 'Mudar para modo escuro'
          }
          className="inline-flex min-h-[40px] min-w-[40px] cursor-pointer items-center justify-center rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] text-[#6a381f] transition-colors hover:bg-[#f4f49e] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
        >
          {theme === 'dark' ? (
            <Sun className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Moon className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>
    </section>
  );
}
