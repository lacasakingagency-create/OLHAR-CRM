import { useEffect, useRef, useState } from 'react';
import {
  Bot,
  Brain,
  Building2,
  Calendar,
  CalendarClock,
  Camera,
  ChevronDown,
  Columns3,
  FileBarChart2,
  Globe,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Phone,
  PhoneCall,
  Plug,
  Plus,
  Settings,
  Target,
  User,
  Users,
  X,
} from 'lucide-react';
import { AuthUser, ViewMode } from '../types/crm';
import type { EffectivePermissions } from '../types/rbac';
import { canViewNavItem, hasPermission } from '../features/rbac/rbacEngine';
import { ProfileAvatarModal } from './ProfileAvatarModal';

interface TopBarProps {
  view: ViewMode;
  onChangeView: (view: ViewMode) => void;
  onOpenNewLead: () => void;
  onOpenSettings: (tab?: 'general' | 'integrations') => void;
  onOpenDialer: () => void;
  onLogout: () => void;
  onAvatarUpdated: (nextAvatarUrl: string | undefined) => void;
  authUser: AuthUser;
  urgentCount: number;
  agendaCount: number;
  isSuperAdmin?: boolean;
  effectivePermissions?: EffectivePermissions | null;
}

export function TopBar({
  view,
  onChangeView,
  onOpenNewLead,
  onOpenSettings,
  onOpenDialer,
  onLogout,
  onAvatarUpdated,
  authUser,
  urgentCount,
  agendaCount,
  isSuperAdmin = false,
  effectivePermissions = null,
}: TopBarProps) {
  const [profileOpen, setProfileOpen] = useState(false);
  const [avatarModalOpen, setAvatarModalOpen] = useState(false);
  const [mobileMoreOpen, setMobileMoreOpen] = useState(false);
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

  // Ordem oficial solicitada:
  // Dashboard | Funil | Hoje | Agenda | Contactos | Empresas / Filiais | Comunicação | Agentes IA | Metas e Faturamento | Relatórios | PORTAL | Definições
  const navItems: {
    id: ViewMode | 'settings';
    label: string;
    icon: typeof LayoutDashboard;
    show?: boolean;
  }[] = [
    { id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard },
    { id: 'funil', label: 'Funil', icon: Columns3 },
    { id: 'hoje', label: urgentCount > 0 ? `Hoje (${urgentCount})` : 'Hoje', icon: CalendarClock },
    { id: 'agenda', label: agendaCount > 0 ? `Agenda (${agendaCount})` : 'Agenda', icon: Calendar },
    { id: 'lista', label: 'Contactos', icon: Users },
    { id: 'campanhas', label: 'Campanhas', icon: Megaphone },
    { id: 'empresas', label: 'Empresas / Filiais', icon: Building2 },
    { id: 'comunicacao', label: 'Comunicação', icon: PhoneCall },
    { id: 'ai', label: 'Agentes IA', icon: Bot },
    { id: 'metas', label: 'Metas e Faturamento', icon: Target },
    { id: 'relatorios', label: 'Relatórios', icon: FileBarChart2 },
    { id: 'portal', label: 'PORTAL', icon: Globe, show: isSuperAdmin },
  ];

  const visibleNavItems = navItems.filter(
    (item) =>
      item.show !== false &&
      item.id !== 'ai' &&
      item.id !== 'comunicacao' &&
      (!effectivePermissions ||
        item.id === 'portal' ||
        item.id === 'settings' ||
        canViewNavItem(effectivePermissions, item.id)),
  );
  const canCreateLead = !effectivePermissions || hasPermission(effectivePermissions, 'crm', 'create');
  const canViewBrain = !effectivePermissions || canViewNavItem(effectivePermissions, 'brain');

  // Todos os módulos de navegação ficam centralizados no subheader;
  // o header principal reserva o centro para BRAIN (e PORTAL ao lado para Super Admin).
  const subheaderItems = visibleNavItems
    .filter((item) => item.id !== 'portal')
    .map((item) =>
      item.id === 'empresas' ? { ...item, label: 'Filial' } : item,
    );

  const handleNavClick = (id: ViewMode | 'settings') => {
    setMobileMoreOpen(false);
    if (id === 'settings') {
      onOpenSettings();
    } else {
      onChangeView(id);
    }
  };

  return (
    <>
      <div className="sticky top-0 z-30">
        <header className="border-b border-[#6a381f]/20 bg-[#ffffb3]/95 backdrop-blur-md dark:border-[#ffffb3]/20 dark:bg-[#24140b]/95">
          <div className="mx-auto flex h-16 max-w-[1600px] items-center justify-between gap-4 px-4 sm:px-6 md:grid md:grid-cols-[1fr_auto_1fr]">
            {/* Brand Logo + Telefone */}
            <div className="flex items-center justify-start gap-2.5">
              <button
                type="button"
                onClick={() => onChangeView('dashboard')}
                aria-label="Abizmar CRM — Ir para o Dashboard"
                className="inline-flex shrink-0 cursor-pointer items-center overflow-hidden rounded-lg border border-[#6a381f]/20 bg-[#ffffb3] px-2.5 py-1.5 transition-opacity hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#ffffb3]"
              >
                <span className="block w-[132px] overflow-hidden sm:w-[156px]">
                  <img
                    src="/assets/aistudio/file_00000000537091f4b91038e1cf6a0226_b385203b.png"
                    alt="Abizmar CRM"
                    className="-mt-[13.5%] -mb-[16%] block h-auto w-full max-w-none"
                  />
                </span>
              </button>

              <button
                type="button"
                onClick={onOpenDialer}
                aria-label="Abrir Telefonia Integrada"
                title="Telefonia Integrada"
                className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-3 py-2 text-xs font-semibold text-[#6a381f] transition-colors duration-150 hover:bg-[#eae88e] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
              >
                <Phone className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="hidden lg:inline">Telefone</span>
              </button>
            </div>

            {/* Dead-Center Header Access: BRAIN (+ PORTAL for Super Admin) */}
            <div className="flex items-center justify-center gap-2">
              {canViewBrain && (
              <button
                type="button"
                onClick={() => handleNavClick('brain')}
                aria-current={
                  view === 'brain' || view === 'ai' || view === 'comunicacao'
                    ? 'page'
                    : undefined
                }
                aria-label="Abrir BRAIN — Central Inteligente"
                className={`group relative inline-flex min-h-[42px] shrink-0 cursor-pointer items-center gap-2.5 overflow-hidden rounded-full border px-4 py-2 text-xs font-extrabold tracking-wide whitespace-nowrap transition-all duration-200 hover:-translate-y-[1px] hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] sm:px-5 sm:text-sm dark:focus-visible:outline-[#ffffb3] ${
                  view === 'brain' || view === 'ai' || view === 'comunicacao'
                    ? 'border-[#6a381f] bg-[#6a381f] text-[#ffffb3] shadow-[0_6px_22px_rgba(106,56,31,0.35)] dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:shadow-[0_6px_22px_rgba(255,255,179,0.28)]'
                    : 'border-[#6a381f]/35 bg-gradient-to-r from-[#f4f49e] via-[#ffffb3] to-[#f4f49e] text-[#6a381f] shadow-sm hover:border-[#6a381f]/65 dark:border-[#ffffb3]/35 dark:from-[#2f1b0f] dark:via-[#3a2213] dark:to-[#2f1b0f] dark:text-[#ffffb3] dark:hover:border-[#ffffb3]/65'
                }`}
              >
                <span className="relative flex h-5 w-5 shrink-0 items-center justify-center">
                  <Brain
                    className="h-4.5 w-4.5 transition-transform duration-300 group-hover:scale-110"
                    aria-hidden="true"
                  />
                </span>
                <span>BRAIN</span>
                <span
                  aria-hidden="true"
                  title="Disponível"
                  className="relative flex h-2.5 w-2.5 shrink-0"
                >
                  <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
                  <span className="relative inline-flex h-2.5 w-2.5 rounded-full bg-emerald-500" />
                </span>
              </button>
              )}

              {isSuperAdmin && (
                <button
                  type="button"
                  onClick={() => handleNavClick('portal')}
                  aria-current={view === 'portal' ? 'page' : undefined}
                  aria-label="Abrir PORTAL Super Admin"
                  className={`inline-flex min-h-[42px] shrink-0 cursor-pointer items-center gap-2 rounded-full border px-3.5 py-2 text-xs font-extrabold tracking-wide whitespace-nowrap transition-all duration-200 hover:-translate-y-[1px] hover:shadow-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] sm:px-4 sm:text-sm dark:focus-visible:outline-[#ffffb3] ${
                    view === 'portal'
                      ? 'border-[#6a381f] bg-[#6a381f] text-[#ffffb3] shadow-[0_6px_22px_rgba(106,56,31,0.35)] dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:shadow-[0_6px_22px_rgba(255,255,179,0.28)]'
                      : 'border-[#6a381f]/35 bg-[#f4f49e] text-[#6a381f] shadow-sm hover:border-[#6a381f]/65 hover:bg-[#eae88e] dark:border-[#ffffb3]/35 dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:hover:border-[#ffffb3]/65 dark:hover:bg-[#2f1b0f]'
                  }`}
                >
                  <Globe className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">PORTAL</span>
                </button>
              )}
            </div>

            {/* Primary CTA + Profile Button */}
            <div className="flex shrink-0 items-center justify-end gap-2.5">
              {canCreateLead && (
                <button
                  type="button"
                  onClick={onOpenNewLead}
                  className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#6a381f] px-3.5 py-2 text-xs font-semibold text-[#ffffb3] transition-colors duration-150 hover:bg-[#532a16] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
                >
                  <Plus className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="hidden sm:inline">Novo lead</span>
                </button>
              )}

              <div ref={profileRef} className="relative">
                <button
                  type="button"
                  aria-haspopup="menu"
                  aria-expanded={profileOpen}
                  aria-label="Perfil do utilizador"
                  onClick={() => setProfileOpen(!profileOpen)}
                  className="inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] py-1 pr-2.5 pl-1.5 text-xs font-semibold text-[#6a381f] transition-colors duration-150 hover:bg-[#eae88e] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                >
                  {authUser.avatarUrl ? (
                    <img
                      src={authUser.avatarUrl}
                      alt={authUser.name}
                      className="h-7 w-7 shrink-0 rounded-full border border-[#6a381f]/25 object-cover dark:border-[#ffffb3]/30"
                    />
                  ) : (
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#6a381f]/15 text-[#6a381f] dark:bg-[#ffffb3]/15 dark:text-[#ffffb3]">
                      <User className="h-4 w-4 shrink-0" aria-hidden="true" />
                    </span>
                  )}
                  <span className="hidden max-w-[120px] truncate lg:inline">
                    {authUser.name}
                  </span>
                  <ChevronDown className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                </button>

                {profileOpen && (
                  <div
                    role="menu"
                    aria-label="Menu de perfil"
                    className="absolute right-0 mt-2 w-64 rounded-xl border border-[#6a381f]/25 bg-[#ffffb3] p-2 shadow-xl dark:border-[#ffffb3]/25 dark:bg-[#24140b]"
                  >
                    <div className="flex items-center gap-2.5 border-b border-[#6a381f]/15 px-3 py-2.5 dark:border-[#ffffb3]/15">
                      {authUser.avatarUrl ? (
                        <img
                          src={authUser.avatarUrl}
                          alt={authUser.name}
                          className="h-10 w-10 shrink-0 rounded-full border border-[#6a381f]/25 object-cover dark:border-[#ffffb3]/30"
                        />
                      ) : (
                        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-[#6a381f]/15 text-[#6a381f] dark:bg-[#ffffb3]/15 dark:text-[#ffffb3]">
                          <User className="h-5 w-5" aria-hidden="true" />
                        </span>
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
                          {authUser.name}
                        </p>
                        <p className="truncate text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
                          {authUser.identifier}
                        </p>
                      </div>
                    </div>

                    <div className="mt-1 space-y-1">
                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setProfileOpen(false);
                          setAvatarModalOpen(true);
                        }}
                        className="flex min-h-[38px] w-full cursor-pointer items-center gap-2 rounded-lg px-3 text-left text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
                      >
                        <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Alterar foto de perfil (Avatar)</span>
                      </button>

                      <button
                        type="button"
                        role="menuitem"
                        onClick={() => {
                          setProfileOpen(false);
                          onOpenSettings('general');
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
                          onOpenSettings('integrations');
                        }}
                        className="flex min-h-[38px] w-full cursor-pointer items-center gap-2 rounded-lg px-3 text-left text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
                      >
                        <Plug className="h-3.5 w-3.5" aria-hidden="true" />
                        <span>Conectar ferramentas</span>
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

        {/* Subheader de navegação secundária (centralizado e ampliado) */}
        <div className="hidden border-b border-[#6a381f]/20 bg-[#f9f8a4]/95 backdrop-blur-md dark:border-[#ffffb3]/20 dark:bg-[#1e1008]/95 md:block">
          <nav
            aria-label="Navegação principal"
            className="mx-auto flex max-w-[1600px] flex-wrap items-center justify-center gap-2 px-4 py-2.5 sm:px-6"
          >
            {subheaderItems.map((item) => {
              const Icon = item.icon;
              const active = item.id !== 'settings' && view === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item.id)}
                  aria-current={active ? 'page' : undefined}
                  className={`inline-flex min-h-[40px] shrink-0 cursor-pointer items-center gap-2 whitespace-nowrap rounded-lg px-3.5 py-2 text-sm font-semibold transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] ${
                    active
                      ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                      : 'text-[#6a381f]/85 hover:bg-[#efef94] hover:text-[#6a381f] dark:text-[#ffffb3]/85 dark:hover:bg-[#2f1b0f] dark:hover:text-[#ffffb3]'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="tabular-nums">{item.label}</span>
                </button>
              );
            })}
          </nav>
        </div>
      </div>

      {/* Mobile Bottom Navigation Bar */}
      <nav
        aria-label="Navegação móvel"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-[#6a381f]/20 bg-[#ffffb3]/95 pb-[env(safe-area-inset-bottom,0px)] backdrop-blur-md dark:border-[#ffffb3]/20 dark:bg-[#24140b]/95 md:hidden"
      >
        <div className="grid h-14 grid-cols-5 items-center">
          {[
            { id: 'dashboard' as ViewMode, label: 'Dash', icon: LayoutDashboard },
            { id: 'funil' as ViewMode, label: 'Funil', icon: Columns3 },
            { id: 'brain' as ViewMode, label: 'BRAIN', icon: Brain },
            { id: 'metas' as ViewMode, label: 'Metas', icon: Target },
          ].map((m) => {
            const Icon = m.icon;
            const active = view === m.id;
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => handleNavClick(m.id)}
                className={`flex min-h-[44px] cursor-pointer flex-col items-center justify-center gap-0.5 text-[10px] font-medium ${
                  active ? 'font-bold text-[#6a381f] dark:text-[#ffffb3]' : 'text-[#6a381f]/70 dark:text-[#ffffb3]/70'
                }`}
              >
                <Icon className="h-5 w-5" aria-hidden="true" />
                <span>{m.label}</span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => setMobileMoreOpen(true)}
            className="flex min-h-[44px] cursor-pointer flex-col items-center justify-center gap-0.5 text-[10px] font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
          >
            <Menu className="h-5 w-5" aria-hidden="true" />
            <span>Mais</span>
          </button>
        </div>
      </nav>

      {/* Mobile Full Menu Drawer */}
      {mobileMoreOpen && (
        <div
          className="fixed inset-0 z-50 flex items-end bg-[#1a0e08]/65 md:hidden"
          onClick={(e) => {
            if (e.target === e.currentTarget) setMobileMoreOpen(false);
          }}
        >
          <div className="w-full rounded-t-2xl border-t border-[#6a381f]/25 bg-[#ffffb3] p-4 pb-[calc(18px+env(safe-area-inset-bottom,0px))] dark:border-[#ffffb3]/25 dark:bg-[#24140b]">
            <div className="mb-3 flex items-center justify-between">
              <h2 className="font-display text-base font-bold">Menu Abizmar</h2>
              <button type="button" onClick={() => setMobileMoreOpen(false)} className="cursor-pointer p-1">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {visibleNavItems.map((item) => {
                const Icon = item.icon;
                const active = item.id !== 'settings' && view === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleNavClick(item.id)}
                    className={`flex min-h-[42px] cursor-pointer items-center gap-2 rounded-lg border px-3 text-left text-xs font-semibold ${
                      active
                        ? 'border-[#6a381f] bg-[#6a381f] text-[#ffffb3] dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                        : 'border-[#6a381f]/20 bg-[#f4f49e]/60 dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]'
                    }`}
                  >
                    <Icon className="h-4 w-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}

      <ProfileAvatarModal
        isOpen={avatarModalOpen}
        authUser={authUser}
        onClose={() => setAvatarModalOpen(false)}
        onAvatarSaved={(nextAvatarUrl) => onAvatarUpdated(nextAvatarUrl)}
      />
    </>
  );
}
