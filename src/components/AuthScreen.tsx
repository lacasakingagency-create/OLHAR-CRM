import { useState } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import { AuthUser } from '../types/crm';

const ACCOUNTS_KEY = 'olhar_crm_accounts_v1';

interface StoredAccount {
  id: string;
  name: string;
  identifier: string;
  passwordHash: string;
  createdAt: number;
}

async function hashCredential(secret: string): Promise<string> {
  if (typeof crypto !== 'undefined' && crypto.subtle) {
    const data = new TextEncoder().encode(secret);
    const digest = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(digest))
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('');
  }
  let acc = 0;
  for (let i = 0; i < secret.length; i += 1) {
    acc = (acc * 31 + secret.charCodeAt(i)) >>> 0;
  }
  return acc.toString(16);
}

function loadAccounts(): StoredAccount[] {
  try {
    const raw = localStorage.getItem(ACCOUNTS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveAccounts(accounts: StoredAccount[]): void {
  try {
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts));
  } catch {
    // Ignore storage quota errors
  }
}

interface AuthScreenProps {
  onAuthenticated: (user: AuthUser) => void;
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

    const cleanIdentifier = identifier.trim().toLowerCase();
    if (!cleanIdentifier) {
      setError('Introduza o seu email ou nome de utilizador.');
      return;
    }
    if (password.length < 6 && isSupabaseConfigured) {
      setError('A palavra-passe deve ter pelo menos 6 caracteres.');
      return;
    }
    if (password.length < 4) {
      setError('A palavra-passe deve ter pelo menos 4 caracteres.');
      return;
    }

    setSubmitting(true);
    try {
      // Supabase Auth when configured via Vercel/env vars
      if (supabase && isSupabaseConfigured) {
        if (mode === 'register') {
          const { data, error: signUpError } = await supabase.auth.signUp({
            email: cleanIdentifier,
            password,
            options: {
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
            onAuthenticated({
              id: data.user.id,
              name:
                (data.user.user_metadata?.full_name as string) ||
                name.trim() ||
                cleanIdentifier.split('@')[0],
              identifier: data.user.email || cleanIdentifier,
              createdAt: Date.now(),
            });
          } else {
            setInfoMessage(
              'Conta criada! Confirme o email enviado pelo Supabase ou entre com as suas credenciais.',
            );
            setMode('login');
          }
          return;
        } else {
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
          return;
        }
      }

      // Local fallback when Supabase env vars are not set yet
      const accounts = loadAccounts();
      const passwordHash = await hashCredential(password);

      if (mode === 'register') {
        const exists = accounts.some((a) => a.identifier === cleanIdentifier);
        if (exists) {
          setError(
            'Já existe uma conta com este email ou utilizador. Entre na sua conta.',
          );
          return;
        }

        const newAccount: StoredAccount = {
          id: `usr-${Date.now()}`,
          name: name.trim() || cleanIdentifier.split('@')[0],
          identifier: cleanIdentifier,
          passwordHash,
          createdAt: Date.now(),
        };

        saveAccounts([...accounts, newAccount]);
        onAuthenticated({
          id: newAccount.id,
          name: newAccount.name,
          identifier: newAccount.identifier,
          createdAt: newAccount.createdAt,
        });
      } else {
        const match = accounts.find((a) => a.identifier === cleanIdentifier);
        if (!match || match.passwordHash !== passwordHash) {
          setError(
            'Credenciais inválidas. Verifique os dados ou crie uma conta.',
          );
          return;
        }
        onAuthenticated({
          id: match.id,
          name: match.name,
          identifier: match.identifier,
          createdAt: match.createdAt,
        });
      }
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-dvh flex-col items-center justify-center bg-[#f4f49e] px-4 py-8 text-[#6a381f] dark:bg-[#1a0e08] dark:text-[#ffffb3]">
      <div className="w-full max-w-[400px]">
        <div className="mb-6 flex justify-center">
          <div className="inline-flex items-center justify-center rounded-xl border border-[#6a381f]/25 bg-[#b89364]/95 px-4 py-2.5 shadow-sm dark:border-[#ffffb3]/25">
            <img
              src="/assets/aistudio/Logotipo_OLHAR_CRM_com__cone_de_Olho_b4689edc.png"
              alt="OLHAR CRM"
              className="h-12 w-auto object-contain sm:h-14"
            />
          </div>
        </div>

        <div className="rounded-2xl border border-[#6a381f]/20 bg-[#ffffb3] p-6 sm:p-7 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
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
                Email ou utilizador
              </label>
              <input
                id="auth-identifier"
                type="text"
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
        </div>
      </div>
    </div>
  );
}
