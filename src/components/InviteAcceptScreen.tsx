import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Loader2,
  LogIn,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { supabase } from '../lib/supabase/client';
import {
  acceptInvitationToken,
  validateInvitationToken,
} from '../features/team/services/teamClient';
import type { PublicInvitationValidation } from '../types/rbac';

export const PENDING_INVITE_STORAGE_KEY = 'abizmar_pending_invite_token';

interface InviteAcceptScreenProps {
  token: string;
  onAccepted: (organizationId: string) => void;
  onDismiss: () => void;
}

export function InviteAcceptScreen({
  token,
  onAccepted,
  onDismiss,
}: InviteAcceptScreenProps) {
  const [validating, setValidating] = useState(true);
  const [validation, setValidation] = useState<PublicInvitationValidation | null>(null);
  const [mode, setMode] = useState<'signup' | 'login'>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [sessionEmail, setSessionEmail] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);
  const [orgBlockedMsg, setOrgBlockedMsg] = useState<string | null>(null);

  useEffect(() => {
    try {
      if (typeof window !== 'undefined' && token) {
        window.sessionStorage.setItem(PENDING_INVITE_STORAGE_KEY, token);
      }
    } catch {
      // ignore storage errors
    }
  }, [token]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setValidating(true);
      const res = await validateInvitationToken(token);
      if (cancelled) return;
      if (res.data) {
        setValidation(res.data);
        if (res.data.email) setEmail(res.data.email);
        if (res.data.fullName) setFullName(res.data.fullName);
      } else {
        setValidation({
          ok: false,
          status: 'invalid',
          error: res.error || 'Link de convite inválido.',
        });
      }
      if (supabase) {
        const { data } = await supabase.auth.getSession();
        if (!cancelled) {
          setSessionEmail(data.session?.user?.email || null);
        }
      }
      if (!cancelled) setValidating(false);
    })();
    return () => {
      cancelled = true;
    };
  }, [token]);

  const clearStoredToken = () => {
    try {
      if (typeof window !== 'undefined') {
        window.sessionStorage.removeItem(PENDING_INVITE_STORAGE_KEY);
      }
    } catch {
      // ignore
    }
  };

  const completeAcceptance = async () => {
    setBusy(true);
    setError(null);
    const res = await acceptInvitationToken({
      token,
      expectedOrganizationId: validation?.organizationId,
    });
    setBusy(false);
    if (!res.ok || !res.data?.ok) {
      setError(res.error || 'Não foi possível aceitar o convite.');
      return;
    }
    clearStoredToken();
    const subAccess = res.data.subscriptionAccess;
    if (subAccess && !subAccess.workspaceAllowed) {
      setOrgBlockedMsg(
        subAccess.gateReason ||
          'A sua conta foi associada à organização, mas o acesso está temporariamente indisponível. Contacte o administrador da organização.',
      );
      return;
    }
    setSuccessMsg(
      `Bem-vindo à organização ${res.data.organizationName || validation?.organizationName || 'ABIZMAR'}!`,
    );
    setTimeout(() => onAccepted(res.data!.organizationId), 700);
  };

  const handleAuthSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!supabase) {
      setError('Autenticação indisponível.');
      return;
    }
    setError(null);
    const expectedEmail = (validation?.email || '').trim().toLowerCase();
    if (expectedEmail && email.trim().toLowerCase() !== expectedEmail) {
      setError(`Este convite foi enviado exclusivamente para ${expectedEmail}.`);
      return;
    }

    setBusy(true);
    try {
      if (mode === 'signup') {
        const redirectTo =
          typeof window !== 'undefined'
            ? `${window.location.origin}/?invite=${encodeURIComponent(token)}`
            : undefined;
        const { data, error: signUpErr } = await supabase.auth.signUp({
          email: email.trim().toLowerCase(),
          password,
          options: {
            emailRedirectTo: redirectTo,
            data: { full_name: fullName.trim() || validation?.fullName || '' },
          },
        });
        if (signUpErr) {
          setError(signUpErr.message);
          setBusy(false);
          return;
        }
        if (!data.session) {
          setBusy(false);
          setSuccessMsg(
            'Conta criada! Confirme o seu email — ao voltar, entrará diretamente na organização sem checkout individual.',
          );
          return;
        }
        setSessionEmail(data.session.user.email || null);
      } else {
        const { data, error: signInErr } = await supabase.auth.signInWithPassword({
          email: email.trim().toLowerCase(),
          password,
        });
        if (signInErr) {
          setError(signInErr.message);
          setBusy(false);
          return;
        }
        setSessionEmail(data.session?.user?.email || null);
      }
      setBusy(false);
      await completeAcceptance();
    } catch (err) {
      setBusy(false);
      setError(err instanceof Error ? err.message : 'Erro na autenticação.');
    }
  };

  const handleSignOutAndSwitch = async () => {
    if (!supabase) return;
    await supabase.auth.signOut();
    setSessionEmail(null);
    setError(null);
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-[#FFFFB3]/25 p-4">
      <div className="w-full max-w-md overflow-hidden rounded-3xl border border-[#6A381F]/20 bg-white shadow-xl">
        <div className="bg-[#6A381F] px-6 py-5 text-center text-[#FFFFB3]">
          <img
            src="/assets/aistudio/file_00000000537091f4b91038e1cf6a0226_b385203b.png"
            alt="ABIZMAR"
            className="mx-auto mb-3 h-10 object-contain brightness-0 invert"
          />
          <h1 className="text-lg font-bold">Convite de Equipa ABIZMAR</h1>
        </div>

        <div className="p-6 space-y-4">
          {validating ? (
            <div className="flex flex-col items-center gap-2 py-8 text-xs text-stone-500">
              <Loader2 className="h-6 w-6 animate-spin text-[#6A381F]" />
              A validar o seu convite…
            </div>
          ) : !validation?.ok ? (
            <div className="space-y-4 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-red-100 text-red-600">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <div>
                <h2 className="text-base font-bold text-stone-800">Convite indisponível</h2>
                <p className="mt-1 text-xs text-stone-600">
                  {validation?.error || 'Este convite não é válido, expirou ou já foi utilizado.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  clearStoredToken();
                  onDismiss();
                }}
                className="w-full rounded-xl bg-[#6A381F] py-2.5 text-xs font-bold text-[#FFFFB3]"
              >
                Ir para o ABIZMAR
              </button>
            </div>
          ) : orgBlockedMsg ? (
            <div className="space-y-4 text-center py-2">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-amber-100 text-amber-700">
                <AlertTriangle className="h-6 w-6" />
              </div>
              <div className="space-y-1.5">
                <h2 className="text-base font-bold text-[#6A381F]">
                  Acesso à organização temporariamente indisponível
                </h2>
                <p className="text-xs leading-relaxed text-stone-600">{orgBlockedMsg}</p>
                <p className="text-[11px] font-medium text-stone-500">
                  A sua conta foi associada com sucesso e não precisa de escolher plano nem
                  efetuar qualquer pagamento individual.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  clearStoredToken();
                  onDismiss();
                }}
                className="w-full rounded-xl bg-[#6A381F] py-2.5 text-xs font-bold text-[#FFFFB3]"
              >
                Entendi
              </button>
            </div>
          ) : successMsg ? (
            <div className="space-y-3 text-center py-4">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-100 text-emerald-600">
                <CheckCircle2 className="h-6 w-6" />
              </div>
              <p className="text-sm font-bold text-[#6A381F]">{successMsg}</p>
            </div>
          ) : (
            <>
              <div className="rounded-2xl border border-[#6A381F]/15 bg-[#FFFFB3]/40 p-4 text-xs text-[#6A381F] space-y-1">
                <p>
                  <strong>{validation.invitedByName || 'Um administrador'}</strong> convidou-o para
                  a organização <strong>{validation.organizationName}</strong>.
                </p>
                <p>
                  Função atribuída: <strong>{validation.roleLabel || validation.role}</strong>
                </p>
                <p>
                  Email autorizado: <strong>{validation.email}</strong>
                </p>
                {validation.expiresAt && (
                  <p className="text-[11px] opacity-80">
                    Válido até {new Date(validation.expiresAt).toLocaleDateString('pt-PT')}.
                  </p>
                )}
                {validation.message && (
                  <p className="mt-2 rounded-lg bg-white/80 p-2 italic text-stone-700">
                    “{validation.message}”
                  </p>
                )}
              </div>

              {error && (
                <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
                  {error}
                </div>
              )}

              {sessionEmail ? (
                <div className="space-y-3">
                  <div className="rounded-xl border border-stone-200 bg-stone-50 p-3 text-xs text-stone-700">
                    Sessão iniciada como <strong>{sessionEmail}</strong>.
                  </div>
                  {sessionEmail.toLowerCase() === (validation.email || '').toLowerCase() ? (
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void completeAcceptance()}
                      className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#6A381F] py-2.5 text-xs font-bold text-[#FFFFB3] hover:opacity-90 disabled:opacity-50"
                    >
                      <ShieldCheck className="h-4 w-4" />
                      {busy ? 'A ativar acesso…' : 'Aceitar convite e entrar'}
                    </button>
                  ) : (
                    <div className="space-y-2">
                      <p className="text-xs text-red-600">
                        O email da sessão atual não corresponde ao email convidado (
                        {validation.email}).
                      </p>
                      <button
                        type="button"
                        onClick={() => void handleSignOutAndSwitch()}
                        className="w-full rounded-xl border border-[#6A381F] py-2 text-xs font-bold text-[#6A381F]"
                      >
                        Terminar sessão e entrar com {validation.email}
                      </button>
                    </div>
                  )}
                </div>
              ) : (
                <form onSubmit={(e) => void handleAuthSubmit(e)} className="space-y-3">
                  <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-stone-100 p-1">
                    <button
                      type="button"
                      onClick={() => setMode('signup')}
                      className={`rounded-lg py-1.5 text-xs font-semibold ${
                        mode === 'signup'
                          ? 'bg-white text-[#6A381F] shadow-sm'
                          : 'text-stone-500'
                      }`}
                    >
                      Criar conta
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('login')}
                      className={`rounded-lg py-1.5 text-xs font-semibold ${
                        mode === 'login'
                          ? 'bg-white text-[#6A381F] shadow-sm'
                          : 'text-stone-500'
                      }`}
                    >
                      Já tenho conta
                    </button>
                  </div>

                  {mode === 'signup' && (
                    <div>
                      <label className="mb-1 block text-xs font-semibold text-stone-700">
                        Nome completo
                      </label>
                      <input
                        type="text"
                        required
                        value={fullName}
                        onChange={(e) => setFullName(e.target.value)}
                        className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#6A381F] focus:outline-none"
                      />
                    </div>
                  )}

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-stone-700">
                      Email do convite
                    </label>
                    <input
                      type="email"
                      required
                      readOnly={Boolean(validation.email)}
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className="w-full rounded-xl border border-stone-300 bg-stone-50 px-3 py-2 text-sm text-stone-700"
                    />
                  </div>

                  <div>
                    <label className="mb-1 block text-xs font-semibold text-stone-700">
                      Palavra-passe
                    </label>
                    <input
                      type="password"
                      required
                      minLength={6}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Mínimo 6 caracteres"
                      className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#6A381F] focus:outline-none"
                    />
                  </div>

                  <button
                    type="submit"
                    disabled={busy}
                    className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#6A381F] py-2.5 text-xs font-bold text-[#FFFFB3] hover:opacity-90 disabled:opacity-50"
                  >
                    {mode === 'signup' ? (
                      <UserPlus className="h-4 w-4" />
                    ) : (
                      <LogIn className="h-4 w-4" />
                    )}
                    {busy
                      ? 'A processar…'
                      : mode === 'signup'
                        ? 'Criar conta e aceitar convite'
                        : 'Entrar e aceitar convite'}
                  </button>
                </form>
              )}

              <button
                type="button"
                onClick={onDismiss}
                className="w-full text-center text-[11px] font-medium text-stone-500 hover:text-[#6A381F]"
              >
                Voltar ao ecrã principal
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
