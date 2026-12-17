import { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Calendar,
  CalendarClock,
  ChevronDown,
  Columns3,
  List,
  LogOut,
  PhoneCall,
  Plus,
  Settings,
  User,
} from 'lucide-react';
import { AuthUser, ViewMode } from '../types/crm';

interface TopBarProps {
  view: ViewMode;
  onChangeView: (view: ViewMode) => void;
  onOpenNewLead: () => void;
  onOpenSettings: () => void;
  onLogout: () => void;
  authUser: AuthUser;
  urgentCount: number;
  agendaCount: number;
}

export function TopBar({
  view,
  onChangeView,
  onOpenNewLead,
  onOpenSettings,
  onLogout,
  authUser,
  urgentCount,
  agendaCount,
}: TopBarProps) {
  const [profileOpen, setProfileOpen] = useState(false);
  const profileRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!profileOpen) return;
    const handleClickOutside = (e: MouseEvent) => {
      if (profileRef.current && !profileRef.current.contains(e.target as Node)) {
        setProfileOpen(false);
      }
    };
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setProfileOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    document.addEventListener('keydown', handleEscape);
    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
      document.removeEventListener('keydown', handleEscape);
    };
  }, [profileOpen]);

  const navItems: { id: ViewMode; label: string }[] = [
    { id: 'funil', label: 'Funil' },
    { id: 'hoje', label: urgentCount > 0 ? `Hoje (${urgentCount})` : 'Hoje' },
    { id: 'agenda', label: agendaCount > 0 ? `Agenda (${agendaCount})` : 'Agenda' },
    { id: 'lista', label: 'Lista' },
    { id: 'comunicacao', label: 'Comunicação' },
    { id: 'ai', label: 'OLHAR AI' },
  ];

  return (
    <>
      <header className="sticky top-0 z-30 border-b border-[#6a381f]/20 bg-[#ffffb3]/95 backdrop-blur-md dark:border-[#ffffb3]/20 dark:bg-[#24140b]/95">
        <div className="mx-auto flex h-14 max-w-[1440px] items-center justify-between gap-4 px-4 sm:gap-8 sm:px-6">
          {/* Zone 1: Brand Logo */}
          <button
            type="button"
            onClick={() => onChangeView('funil')}
            aria-label="OLHAR CRM — Ir para o Funil"
            className="inline-flex shrink-0 cursor-pointer items-center rounded-lg border border-[#6a381f]/25 bg-[#b89364]/90 px-2.5 py-1 transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#b89364]"
          >
            <img
              src="/assets/aistudio/Logotipo_OLHAR_CRM_com__cone_de_Olho_b4689edc.png"
              alt="OLHAR CRM"
              className="h-8 w-auto object-contain sm:h-9"
            />
          </button>

          {/* Zone 2: Clean single-line text navigation links */}
          <nav
            aria-label="Navegação principal"
            className="hidden items-center gap-6 lg:gap-7 md:flex"
          >
            {navItems.map((item) => {
              const active = view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onChangeView(item.id)}
                  className={`relative shrink-0 cursor-pointer whitespace-nowrap py-4 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] ${
                    active
                      ? 'text-[#6a381f] dark:text-[#ffffb3]'
                      : 'text-[#6a381f]/70 hover:text-[#6a381f] dark:text-[#ffffb3]/70 dark:hover:text-[#ffffb3]'
                  }`}
                >
                  <span className="tabular-nums">{item.label}</span>
                  {active && (
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-0 bottom-0 h-0.5 bg-[#6a381f] dark:bg-[#ffffb3]"
                    />
                  )}
                </button>
              );
            })}
            <button
              type="button"
              onClick={onOpenSettings}
              className="hidden shrink-0 cursor-pointer whitespace-nowrap py-4 text-sm font-medium text-[#6a381f]/70 transition-colors hover:text-[#6a381f] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:text-[#ffffb3]/70 dark:hover:text-[#ffffb3] xl:inline-flex"
            >
              Definições
            </button>
          </nav>

          {/* Zone 3: Primary CTA + Profile Button with Logout */}
          <div className="flex shrink-0 items-center gap-2">
            <button
              type="button"
              onClick={onOpenNewLead}
              className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#6a381f] px-3.5 py-2 text-sm font-semibold text-[#ffffb3] transition-colors hover:bg-[#532a16] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              <span>Novo lead</span>
            </button>

            <div ref={profileRef} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={profileOpen}
                aria-label="Perfil do utilizador"
                onClick={() => setProfileOpen(!profileOpen)}
                className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 py-2 text-sm font-semibold text-[#6a381f] transition-colors hover:bg-[#eae88e] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
              >
                <User className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden max-w-[110px] truncate sm:inline">
                  {authUser.name}
                </span>
                <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </button>

              {profileOpen && (
                <div
                  role="menu"
                  aria-label="Menu de perfil"
                  className="absolute right-0 mt-2 w-60 rounded-xl border border-[#6a381f]/25 bg-[#ffffb3] p-2 shadow-xl dark:border-[#ffffb3]/25 dark:bg-[#24140b]"
                >
                  <div className="border-b border-[#6a381f]/15 px-3 py-2 dark:border-[#ffffb3]/15">
                    <p className="truncate text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
                      {authUser.name}
                    </p>
                    <p className="truncate text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                      {authUser.identifier}
                    </p>
                  </div>

                  <div className="mt-1 space-y-1">
                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProfileOpen(false);
                        onOpenSettings();
                      }}
                      className="flex min-h-[38px] w-full cursor-pointer items-center gap-2 rounded-lg px-3 text-left text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
                    >
                      <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Definições e backup</span>
                    </button>

                    <button
                      type="button"
                      role="menuitem"
                      onClick={() => {
                        setProfileOpen(false);
                        onLogout();
                      }}
                      className="flex min-h-[38px] w-full cursor-pointer items-center gap-2 rounded-lg px-3 text-left text-xs font-semibold text-[#9A3412] hover:bg-[#FDEADF] dark:text-[#FB923C] dark:hover:bg-[#3A2316]"
                    >
                      <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Terminar sessão (Logout)</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Navegação móvel"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[#6a381f]/20 bg-[#ffffb3]/95 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur-md dark:border-[#ffffb3]/20 dark:bg-[#24140b]/95 md:hidden"
      >
        <div className="grid h-14 grid-cols-6 items-center">
          <button
            type="button"
            onClick={() => onChangeView('funil')}
            className={`flex min-h-[44px] cursor-pointer flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
              view === 'funil'
                ? 'font-bold text-[#6a381f] dark:text-[#ffffb3]'
                : 'text-[#6a381f]/70 dark:text-[#ffffb3]/70'
            }`}
          >
            <Columns3 className="h-5 w-5" aria-hidden="true" />
            <span>Funil</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeView('hoje')}
            className={`flex min-h-[44px] cursor-pointer flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
              view === 'hoje'
                ? 'font-bold text-[#6a381f] dark:text-[#ffffb3]'
                : 'text-[#6a381f]/70 dark:text-[#ffffb3]/70'
            }`}
          >
            <CalendarClock className="h-5 w-5" aria-hidden="true" />
            <span className="tabular-nums">
              {urgentCount > 0 ? `Hoje (${urgentCount})` : 'Hoje'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => onChangeView('agenda')}
            className={`flex min-h-[44px] cursor-pointer flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
              view === 'agenda'
                ? 'font-bold text-[#6a381f] dark:text-[#ffffb3]'
                : 'text-[#6a381f]/70 dark:text-[#ffffb3]/70'
            }`}
          >
            <Calendar className="h-5 w-5" aria-hidden="true" />
            <span className="tabular-nums">
              {agendaCount > 0 ? `Agenda (${agendaCount})` : 'Agenda'}
            </span>
          </button>
          <button
            type="button"
            onClick={() => onChangeView('lista')}
            className={`flex min-h-[44px] cursor-pointer flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
              view === 'lista'
                ? 'font-bold text-[#6a381f] dark:text-[#ffffb3]'
                : 'text-[#6a381f]/70 dark:text-[#ffffb3]/70'
            }`}
          >
            <List className="h-5 w-5" aria-hidden="true" />
            <span>Lista</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeView('comunicacao')}
            className={`flex min-h-[44px] cursor-pointer flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
              view === 'comunicacao'
                ? 'font-bold text-[#6a381f] dark:text-[#ffffb3]'
                : 'text-[#6a381f]/70 dark:text-[#ffffb3]/70'
            }`}
          >
            <PhoneCall className="h-5 w-5" aria-hidden="true" />
            <span>Comun.</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeView('ai')}
            className={`flex min-h-[44px] cursor-pointer flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
              view === 'ai'
                ? 'font-bold text-[#6a381f] dark:text-[#ffffb3]'
                : 'text-[#6a381f]/70 dark:text-[#ffffb3]/70'
            }`}
          >
            <Bot className="h-5 w-5" aria-hidden="true" />
            <span>OLHAR AI</span>
          </button>
        </div>
      </nav>
    </>
  );
}
