import { useState } from 'react';
import { AlertTriangle, Eye, EyeOff } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { AuthUser } from '../types/crm';

interface AuthScreenProps {
  onAuthenticated: (user: AuthUser, meta?: { isNewSignup?: boolean }) => void;
}

export function AuthScreen({ onAuthenticated }: AuthScreenProps) {
  const [mode, setMode] = useState<'register' | 'login'>('register');
  const [name, setName] = useState('');
  const [identifier, setIdentifier] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfoMessage(null);

    if (!supabase || !isSupabaseConfigured) {
      setError(
        'Configuração Supabase em falta. Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY para autenticar.',
      );
      return;
    }

    const cleanIdentifier = identifier.trim().toLowerCase();
    if (!cleanIdentifier || !cleanIdentifier.includes('@')) {
      setError('Introduza um endereço de email válido.');
      return;
    }
    if (password.length < 6) {
      setError('A palavra-passe deve ter pelo menos 6 caracteres.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'register') {
        const pendingInvite =
          typeof window !== 'undefined'
            ? new URLSearchParams(window.location.search).get('invite')
            : null;
        const emailRedirectTo =
          typeof window !== 'undefined' && pendingInvite
            ? `${window.location.origin}/?invite=${encodeURIComponent(pendingInvite)}`
            : undefined;
        const { data, error: signUpError } = await supabase.auth.signUp({
          email: cleanIdentifier,
          password,
          options: {
            emailRedirectTo,
            data: {
              full_name: name.trim() || cleanIdentifier.split('@')[0],
            },
          },
        });
        if (signUpError) {
          setError(signUpError.message);
          return;
        }
        if (data.user && data.session) {
          onAuthenticated(
            {
              id: data.user.id,
              name:
                (data.user.user_metadata?.full_name as string) ||
                name.trim() ||
                cleanIdentifier.split('@')[0],
              identifier: data.user.email || cleanIdentifier,
              createdAt: Date.now(),
            },
            { isNewSignup: true },
          );
        } else {
          setInfoMessage(
            'Conta criada! Confirme o email enviado pelo Supabase ou entre com as suas credenciais.',
          );
          setMode('login');
        }
        return;
      }

      const { data, error: signInError } =
        await supabase.auth.signInWithPassword({
          email: cleanIdentifier,
          password,
        });
      if (signInError || !data.user) {
        setError(signInError?.message || 'Credenciais inválidas.');
        return;
      }
      onAuthenticated({
        id: data.user.id,
        name:
          (data.user.user_metadata?.full_name as string) ||
          cleanIdentifier.split('@')[0],
        identifier: data.user.email || cleanIdentifier,
        createdAt: Date.now(),
      });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[#f4f49e] px-4 py-8 text-[#6a381f] dark:bg-[#1a0e08] dark:text-[#ffffb3]">
      <div className="w-full max-w-[400px]">
        <div className="mb-6 flex justify-center">
          <div className="inline-flex items-center justify-center overflow-hidden rounded-2xl border border-[#6a381f]/20 bg-[#ffffb3] px-5 py-3 shadow-sm dark:border-[#ffffb3]/25 dark:bg-[#ffffb3]">
            <span className="block w-[230px] overflow-hidden sm:w-[270px]">
              <img
                src="/assets/aistudio/file_00000000537091f4b91038e1cf6a0226_b385203b.png"
                alt="Abizmar CRM"
                className="-mt-[13.5%] -mb-[16%] block h-auto w-full max-w-none"
              />
            </span>
          </div>
        </div>

        <div className="rounded-2xl border border-[#6a381f]/20 bg-[#ffffb3] p-6 sm:p-7 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
          {!isSupabaseConfigured || !supabase ? (
            <div className="space-y-3" role="alert">
              <div className="flex items-center gap-2 text-[#9A3412] dark:text-[#FED7AA]">
                <AlertTriangle className="h-5 w-5 shrink-0" aria-hidden="true" />
                <h1 className="text-base font-bold">
                  Configuração Supabase Incompleta
                </h1>
              </div>
              <p className="text-xs leading-relaxed text-[#6a381f]/85 dark:text-[#ffffb3]/85">
                O Abizmar utiliza exclusivamente PostgreSQL e Supabase Auth
                como fonte única de verdade. Não existe autenticação ou base de
                dados local simulada.
              </p>
              <div className="rounded-lg border border-[#6a381f]/20 bg-[#f4f49e] p-3 text-xs dark:border-[#ffffb3]/20 dark:bg-[#1a0e08]">
                Defina as variáveis públicas{' '}
                <code className="font-mono font-semibold">VITE_SUPABASE_URL</code>{' '}
                e{' '}
                <code className="font-mono font-semibold">
                  VITE_SUPABASE_ANON_KEY
                </code>{' '}
                no ambiente e reinicie a aplicação.
              </div>
            </div>
          ) : (
            <>
              <div
                role="tablist"
                aria-label="Modo de acesso"
                className="mb-5 grid grid-cols-2 gap-1 rounded-lg bg-[#f4f49e] p-1 dark:bg-[#1a0e08]"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'register'}
                  onClick={() => {
                    setMode('register');
                    setError(null);
                    setInfoMessage(null);
                  }}
                  className={`min-h-[40px] cursor-pointer rounded-md text-sm font-semibold transition-colors ${
                    mode === 'register'
                      ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                      : 'text-[#6a381f]/75 hover:text-[#6a381f] dark:text-[#ffffb3]/75 dark:hover:text-[#ffffb3]'
                  }`}
                >
                  Cadastro
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  onClick={() => {
                    setMode('login');
                    setError(null);
                    setInfoMessage(null);
                  }}
                  className={`min-h-[40px] cursor-pointer rounded-md text-sm font-semibold transition-colors ${
                    mode === 'login'
                      ? 'bg-[#6a381f] text-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]'
                      : 'text-[#6a381f]/75 hover:text-[#6a381f] dark:text-[#ffffb3]/75 dark:hover:text-[#ffffb3]'
                  }`}
                >
                  Entrar
                </button>
              </div>

              <form onSubmit={handleSubmit} className="space-y-4">
                {error && (
                  <p
                    role="alert"
                    className="rounded-lg border border-[#C2410C]/30 bg-[#FDEADF] px-3 py-2 text-xs font-semibold text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]"
                  >
                    {error}
                  </p>
                )}

                {infoMessage && (
                  <p
                    role="status"
                    className="rounded-lg border border-[#15803D]/30 bg-[#E2F4EC] px-3 py-2 text-xs font-semibold text-[#166534] dark:bg-[#14352A] dark:text-[#4CC38A]"
                  >
                    {infoMessage}
                  </p>
                )}

                {mode === 'register' && (
                  <div>
                    <label
                      htmlFor="auth-name"
                      className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
                    >
                      Nome (opcional)
                    </label>
                    <input
                      id="auth-name"
                      type="text"
                      autoComplete="name"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="O seu nome"
                      className="min-h-[44px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] placeholder:text-[#6a381f]/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:placeholder:text-[#ffffb3]/45 dark:focus-visible:outline-[#ffffb3]"
                    />
                  </div>
                )}

                <div>
                  <label
                    htmlFor="auth-identifier"
                    className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
                  >
                    Email
                  </label>
                  <input
                    id="auth-identifier"
                    type="email"
                    required
                    autoComplete="username"
                    value={identifier}
                    onChange={(e) => setIdentifier(e.target.value)}
                    placeholder="nome@empresa.com"
                    className="min-h-[44px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] placeholder:text-[#6a381f]/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:placeholder:text-[#ffffb3]/45 dark:focus-visible:outline-[#ffffb3]"
                  />
                </div>

                <div>
                  <label
                    htmlFor="auth-password"
                    className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
                  >
                    Palavra-passe
                  </label>
                  <div className="relative">
                    <input
                      id="auth-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete={
                        mode === 'register' ? 'new-password' : 'current-password'
                      }
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="min-h-[44px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] py-2 pr-11 pl-3 text-sm text-[#6a381f] placeholder:text-[#6a381f]/50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:placeholder:text-[#ffffb3]/45 dark:focus-visible:outline-[#ffffb3]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword(!showPassword)}
                      aria-label={
                        showPassword
                          ? 'Ocultar palavra-passe'
                          : 'Mostrar palavra-passe'
                      }
                      className="absolute top-1/2 right-1 flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-[#6a381f]/75 hover:text-[#6a381f] dark:text-[#ffffb3]/75 dark:hover:text-[#ffffb3]"
                    >
                      {showPassword ? (
                        <EyeOff className="h-4 w-4" aria-hidden="true" />
                      ) : (
                        <Eye className="h-4 w-4" aria-hidden="true" />
                      )}
                    </button>
                  </div>
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="min-h-[44px] w-full cursor-pointer rounded-lg bg-[#6a381f] px-4 py-2.5 text-sm font-semibold text-[#ffffb3] transition-colors hover:bg-[#532a16] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6a381f] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
                >
                  {mode === 'register' ? 'Criar conta' : 'Entrar'}
                </button>
              </form>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
