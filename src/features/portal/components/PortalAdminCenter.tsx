import { useCallback, useEffect, useState } from 'react';
import {
  Bot,
  Building,
  CreditCard,
  Globe,
  Landmark,
  RefreshCw,
  Server,
  ShieldAlert,
  ShieldCheck,
  Sliders,
} from 'lucide-react';
import type { AuthUser } from '../../../types/crm';
import type { PlatformOverviewPayload } from '../../../types/portal';
import {
  fetchPortalOverview,
  postPortalToggleModule,
} from '../../goals/services/goalsClient';
import { PortalSubscriptionsPanel } from './PortalSubscriptionsPanel';
import { PortalPaymentCenterPanel } from './PortalPaymentCenterPanel';

interface PortalAdminCenterProps {
  authUser: AuthUser;
  organizationId?: string;
}

export function PortalAdminCenter({
  authUser,
  organizationId,
}: PortalAdminCenterProps) {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [statusCode, setStatusCode] = useState<number>(200);
  const [data, setData] = useState<PlatformOverviewPayload | null>(null);
  const [togglingKey, setTogglingKey] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<'overview' | 'subscriptions' | 'payments'>('overview');

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetchPortalOverview(organizationId, authUser.id);
    setStatusCode(res.status);
    if (res.ok && res.data) {
      setData(res.data);
    } else {
      setData(null);
      setError(res.error || 'Acesso restrito ao PORTAL.');
    }
    setLoading(false);
  }, [organizationId, authUser.id]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleToggleModule = async (moduleKey: string, nextVal: boolean) => {
    setTogglingKey(moduleKey);
    const res = await postPortalToggleModule(moduleKey, nextVal);
    setTogglingKey(null);
    if (res.ok) {
      await load();
    } else {
      setError(res.error || 'Erro ao atualizar módulo.');
    }
  };

  return (
    <main className="mx-auto max-w-[1440px] space-y-6 px-4 py-6 pb-24 sm:px-6 md:pb-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display flex items-center gap-2 text-2xl font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
            <Globe className="h-6 w-6" aria-hidden="true" />
            <span>PORTAL</span>
          </h1>
          <p className="mt-0.5 text-sm text-[#6a381f]/75 dark:text-[#ffffb3]/75">
            Administração global do Abizmar CRM — exclusivo para superadministradores autorizados.
          </p>
        </div>

        <button
          type="button"
          onClick={() => void load()}
          disabled={loading}
          className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3.5 text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] disabled:opacity-60 dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Atualizar</span>
        </button>
      </div>

      {/* Portal Tabs: Visão Geral | Subscrições & Planos */}
      <div
        role="tablist"
        aria-label="Secções do PORTAL"
        className="flex flex-wrap items-center gap-2 border-b border-[#6a381f]/20 pb-2 dark:border-[#ffffb3]/20"
      >
        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'overview'}
          onClick={() => setActiveTab('overview')}
          className={`inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg px-4 text-xs font-bold transition-colors ${
            activeTab === 'overview'
              ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
              : 'border border-[#6a381f]/20 bg-[#ffffb3] text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/20 dark:bg-[#24140b] dark:text-[#ffffb3]'
          }`}
        >
          <Globe className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Visão Geral</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'subscriptions'}
          onClick={() => setActiveTab('subscriptions')}
          className={`inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg px-4 text-xs font-bold transition-colors ${
            activeTab === 'subscriptions'
              ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
              : 'border border-[#6a381f]/20 bg-[#ffffb3] text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/20 dark:bg-[#24140b] dark:text-[#ffffb3]'
          }`}
        >
          <CreditCard className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Subscrições &amp; Planos</span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={activeTab === 'payments'}
          onClick={() => setActiveTab('payments')}
          className={`inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg px-4 text-xs font-bold transition-colors ${
            activeTab === 'payments'
              ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
              : 'border border-[#6a381f]/20 bg-[#ffffb3] text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/20 dark:bg-[#24140b] dark:text-[#ffffb3]'
          }`}
        >
          <Landmark className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Centro de Pagamentos</span>
        </button>
      </div>

      {activeTab === 'subscriptions' && (
        <PortalSubscriptionsPanel
          organizationId={organizationId}
          userId={authUser.id}
        />
      )}

      {activeTab === 'payments' && (
        <PortalPaymentCenterPanel organizationId={organizationId} />
      )}

      {activeTab === 'overview' && statusCode === 403 && !loading && (
        <div
          role="alert"
          className="flex items-start gap-3 rounded-2xl border border-[#C2410C]/40 bg-[#FDEADF] p-6 text-[#9A3412] dark:border-[#F08A55]/40 dark:bg-[#3A2316] dark:text-[#FED7AA]"
        >
          <ShieldAlert className="mt-0.5 h-6 w-6 shrink-0" />
          <div>
            <h2 className="font-display text-base font-bold">Acesso restrito (HTTP 403)</h2>
            <p className="mt-1 text-xs">
              {error || 'Apenas superadministradores registados em public.platform_admins ou proprietários bootstrap podem aceder ao PORTAL.'}
            </p>
          </div>
        </div>
      )}

      {activeTab === 'overview' && error && statusCode !== 403 && (
        <div
          role="alert"
          className="rounded-xl border border-[#C2410C]/40 bg-[#FDEADF] px-4 py-3 text-xs font-semibold text-[#9A3412] dark:border-[#F08A55]/40 dark:bg-[#3A2316] dark:text-[#FED7AA]"
        >
          {error}
        </div>
      )}

      {activeTab === 'overview' && loading && !data && (
        <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-6 text-xs font-medium dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          A verificar permissões e carregar estado global do PORTAL...
        </div>
      )}

      {activeTab === 'overview' && data && (
        <>
          {/* Global KPIs */}
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <p className="text-[11px] font-semibold uppercase opacity-70">Organizações</p>
              <p className="mt-1 font-mono-num text-2xl font-extrabold">{data.totals.organizations}</p>
            </div>
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <p className="text-[11px] font-semibold uppercase opacity-70">Ativas</p>
              <p className="mt-1 font-mono-num text-2xl font-extrabold">{data.totals.activeOrganizations}</p>
            </div>
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <p className="text-[11px] font-semibold uppercase opacity-70">Membros / Utilizadores</p>
              <p className="mt-1 font-mono-num text-2xl font-extrabold">{data.totals.users}</p>
            </div>
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <p className="text-[11px] font-semibold uppercase opacity-70">Agentes IA Ativos</p>
              <p className="mt-1 font-mono-num text-2xl font-extrabold">{data.totals.activeAiAgents}</p>
            </div>
            <div className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <p className="text-[11px] font-semibold uppercase opacity-70">Registos Auditoria</p>
              <p className="mt-1 font-mono-num text-2xl font-extrabold">{data.totals.auditLogs}</p>
            </div>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            {/* Service Health */}
            <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <h2 className="font-display mb-3 flex items-center gap-2 text-base font-bold">
                <Server className="h-4 w-4" />
                <span>Estado dos Serviços e Integrações</span>
              </h2>
              <div className="space-y-2">
                {data.services.map((s) => (
                  <div
                    key={s.service}
                    className="flex items-start justify-between gap-3 rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/45 px-3 py-2.5 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]"
                  >
                    <div>
                      <p className="text-xs font-bold">{s.service}</p>
                      <p className="text-[11px] opacity-75">{s.detail}</p>
                    </div>
                    <span
                      className={`shrink-0 rounded px-2 py-0.5 text-[10px] font-bold uppercase ${
                        s.status === 'configured' || s.status === 'operational'
                          ? 'bg-[#E2F4EC] text-[#15803D] dark:bg-[#132C21] dark:text-[#4CC38A]'
                          : 'bg-[#FDEADF] text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FB923C]'
                      }`}
                    >
                      {s.status}
                    </span>
                  </div>
                ))}
              </div>
            </section>

            {/* Modules & Feature Flags */}
            <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <h2 className="font-display mb-3 flex items-center gap-2 text-base font-bold">
                <Sliders className="h-4 w-4" />
                <span>Módulos e Funcionalidades Globais</span>
              </h2>
              {data.modules.length === 0 ? (
                <p className="text-xs opacity-70">
                  Execute a migration 0011 para carregar a configuração global de módulos.
                </p>
              ) : (
                <div className="space-y-2 max-h-[300px] overflow-y-auto pr-1">
                  {data.modules.map((m) => (
                    <div
                      key={m.moduleKey}
                      className="flex items-center justify-between gap-3 rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/45 px-3 py-2 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]"
                    >
                      <div>
                        <p className="text-xs font-bold">{m.label}</p>
                        <p className="text-[11px] opacity-70">{m.description}</p>
                      </div>
                      <button
                        type="button"
                        disabled={togglingKey === m.moduleKey}
                        onClick={() => void handleToggleModule(m.moduleKey, !m.isEnabled)}
                        className={`min-h-[30px] shrink-0 cursor-pointer rounded-md px-2.5 text-[11px] font-bold transition-colors ${
                          m.isEnabled
                            ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                            : 'border border-[#6a381f]/30 bg-transparent text-[#6a381f]/70 dark:border-[#ffffb3]/30 dark:text-[#ffffb3]/70'
                        }`}
                      >
                        {m.isEnabled ? 'Ativo' : 'Desativado'}
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          {/* Organizations Table */}
          <section className="overflow-x-auto rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
            <h2 className="font-display mb-3 flex items-center gap-2 text-base font-bold">
              <Building className="h-4 w-4" />
              <span>Organizações e Contas</span>
            </h2>
            <table className="w-full text-left text-xs">
              <thead className="border-b border-[#6a381f]/20 text-[11px] uppercase dark:border-[#ffffb3]/20">
                <tr>
                  <th className="py-2 pr-4">Nome</th>
                  <th className="py-2 pr-4">Slug</th>
                  <th className="py-2 pr-4">Tipo</th>
                  <th className="py-2 pr-4">Estado</th>
                  <th className="py-2">Criada em</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#6a381f]/10 dark:divide-[#ffffb3]/10">
                {data.organizations.length === 0 ? (
                  <tr>
                    <td colSpan={5} className="py-4 text-center opacity-70">
                      Nenhuma organização encontrada ou Supabase servidor pendente.
                    </td>
                  </tr>
                ) : (
                  data.organizations.map((o) => (
                    <tr key={o.id}>
                      <td className="py-2.5 pr-4 font-semibold">{o.name}</td>
                      <td className="py-2.5 pr-4 font-mono-num opacity-75">{o.slug || '—'}</td>
                      <td className="py-2.5 pr-4">{o.isPersonal ? 'Pessoal' : 'Empresarial'}</td>
                      <td className="py-2.5 pr-4 uppercase">{o.status}</td>
                      <td className="py-2.5 font-mono-num">
                        {new Date(o.createdAt).toLocaleDateString('pt-PT')}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </section>

          <div className="grid gap-5 lg:grid-cols-2">
            {/* AI Agents */}
            <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <h2 className="font-display mb-3 flex items-center gap-2 text-base font-bold">
                <Bot className="h-4 w-4" />
                <span>Agentes de IA Registados</span>
              </h2>
              <div className="grid gap-2 sm:grid-cols-2">
                {data.aiAgents.map((a) => (
                  <div
                    key={a.id}
                    className="rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/40 px-3 py-2 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]"
                  >
                    <p className="text-xs font-bold">{a.name}</p>
                    <p className="text-[11px] opacity-75">{a.specialty}</p>
                  </div>
                ))}
              </div>
            </section>

            {/* Security Audit Logs */}
            <section className="rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
              <h2 className="font-display mb-3 flex items-center gap-2 text-base font-bold">
                <ShieldCheck className="h-4 w-4" />
                <span>Logs Globais de Segurança e Auditoria</span>
              </h2>
              <div className="max-h-[260px] space-y-1.5 overflow-y-auto pr-1 text-xs">
                {data.recentAuditLogs.length === 0 ? (
                  <p className="opacity-70">Sem registos recentes.</p>
                ) : (
                  data.recentAuditLogs.map((l) => (
                    <div
                      key={l.id}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[#6a381f]/10 bg-[#f4f49e]/35 px-3 py-1.5 dark:border-[#ffffb3]/10 dark:bg-[#1a0e08]"
                    >
                      <span className="font-semibold">{l.eventName}</span>
                      <span className="font-mono-num text-[10px] opacity-70">
                        {l.targetTable} · {new Date(l.createdAt).toLocaleString('pt-PT')}
                      </span>
                    </div>
                  ))
                )}
              </div>
            </section>
          </div>
        </>
      )}
    </main>
  );
}
