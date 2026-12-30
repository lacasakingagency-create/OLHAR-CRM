import { useEffect, useRef, useState } from 'react';
import { Camera, Check, Loader2, Trash2, Upload, X } from 'lucide-react';
import { isSupabaseConfigured, supabase } from '../lib/supabase';
import type { AuthUser } from '../types/crm';

const MAX_INPUT_BYTES = 5 * 1024 * 1024; // 5 MB
const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
]);
const AVATAR_SIZE_PX = 256;

export function getAvatarStorageKey(userId: string): string {
  return `abizmar_avatar_${userId}`;
}

export function loadStoredAvatar(userId: string): string | undefined {
  try {
    const val = localStorage.getItem(getAvatarStorageKey(userId));
    return val && val.trim().length > 0 ? val : undefined;
  } catch {
    return undefined;
  }
}

export function persistStoredAvatar(userId: string, dataUrl: string | null): void {
  try {
    if (dataUrl) {
      localStorage.setItem(getAvatarStorageKey(userId), dataUrl);
    } else {
      localStorage.removeItem(getAvatarStorageKey(userId));
    }
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Redimensiona e faz crop central da imagem selecionada para um quadrado 256x256
 * leve (WebP/JPEG data URL) compatível com Supabase Auth metadata e profiles.avatar_url.
 */
function resizeImageToAvatarDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = AVATAR_SIZE_PX;
        canvas.height = AVATAR_SIZE_PX;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Não foi possível processar a imagem neste navegador.'));
          return;
        }
        const side = Math.min(img.naturalWidth, img.naturalHeight);
        const sx = Math.max(0, (img.naturalWidth - side) / 2);
        const sy = Math.max(0, (img.naturalHeight - side) / 2);
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, sx, sy, side, side, 0, 0, AVATAR_SIZE_PX, AVATAR_SIZE_PX);
        let dataUrl = canvas.toDataURL('image/webp', 0.86);
        if (!dataUrl.startsWith('data:image/webp')) {
          dataUrl = canvas.toDataURL('image/jpeg', 0.86);
        }
        URL.revokeObjectURL(objectUrl);
        resolve(dataUrl);
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err instanceof Error ? err : new Error('Falha ao processar a imagem.'));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Ficheiro de imagem inválido ou corrompido.'));
    };
    img.src = objectUrl;
  });
}

async function saveUserAvatar(
  userId: string,
  avatarUrl: string | null,
): Promise<{ ok: boolean; syncedRemote: boolean; error?: string }> {
  persistStoredAvatar(userId, avatarUrl);

  if (!supabase || !isSupabaseConfigured) {
    return { ok: true, syncedRemote: false };
  }

  let authOk = false;
  let profileOk = false;
  let lastError: string | undefined;

  try {
    const { error: authError } = await supabase.auth.updateUser({
      data: { avatar_url: avatarUrl },
    });
    if (!authError) {
      authOk = true;
    } else {
      lastError = authError.message;
    }
  } catch (err) {
    lastError = err instanceof Error ? err.message : String(err);
  }

  try {
    const { error: profileError } = await supabase
      .from('profiles')
      .update({
        avatar_url: avatarUrl,
        updated_at: new Date().toISOString(),
      })
      .eq('id', userId);
    if (!profileError) {
      profileOk = true;
    } else if (!lastError) {
      lastError = profileError.message;
    }
  } catch (err) {
    if (!lastError) {
      lastError = err instanceof Error ? err.message : String(err);
    }
  }

  return {
    ok: true,
    syncedRemote: authOk || profileOk,
    error: !authOk && !profileOk ? lastError : undefined,
  };
}

interface ProfileAvatarModalProps {
  isOpen: boolean;
  authUser: AuthUser;
  onClose: () => void;
  onAvatarSaved: (nextAvatarUrl: string | undefined) => void;
}

export function ProfileAvatarModal({
  isOpen,
  authUser,
  onClose,
  onAvatarSaved,
}: ProfileAvatarModalProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [draftUrl, setDraftUrl] = useState<string | null>(authUser.avatarUrl ?? null);
  const [dirty, setDirty] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  useEffect(() => {
    if (isOpen) {
      setDraftUrl(authUser.avatarUrl ?? null);
      setDirty(false);
      setFeedback(null);
    }
  }, [isOpen, authUser.avatarUrl]);

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  const initials = (authUser.name || authUser.identifier || 'U')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase() || '')
    .join('');

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      setFeedback({
        type: 'err',
        text: 'Formato não suportado. Utilize PNG, JPG, WebP ou GIF.',
      });
      return;
    }

    if (file.size > MAX_INPUT_BYTES) {
      setFeedback({
        type: 'err',
        text: 'A imagem excede o limite de 5 MB. Escolha um ficheiro mais leve.',
      });
      return;
    }

    setProcessing(true);
    setFeedback(null);
    try {
      const dataUrl = await resizeImageToAvatarDataUrl(file);
      setDraftUrl(dataUrl);
      setDirty(true);
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao carregar a imagem.',
      });
    } finally {
      setProcessing(false);
    }
  };

  const handleRemove = () => {
    setDraftUrl(null);
    setDirty(true);
    setFeedback(null);
  };

  const handleSave = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await saveUserAvatar(authUser.id, draftUrl);
      if (res.ok) {
        onAvatarSaved(draftUrl ?? undefined);
        setDirty(false);
        setFeedback({
          type: 'ok',
          text: res.syncedRemote
            ? 'Avatar guardado no seu perfil e sincronizado com a conta.'
            : 'Avatar guardado localmente neste dispositivo.',
        });
      }
    } catch (err) {
      setFeedback({
        type: 'err',
        text: err instanceof Error ? err.message : 'Erro ao guardar o avatar.',
      });
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#1a0e08]/65 p-4 backdrop-blur-[2px]"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="profile-avatar-title"
        className="w-full max-w-md rounded-2xl border border-[#6a381f]/25 bg-[#ffffb3] p-5 text-[#6a381f] shadow-2xl dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
      >
        <div className="flex items-center justify-between border-b border-[#6a381f]/15 pb-3 dark:border-[#ffffb3]/15">
          <div>
            <h2 id="profile-avatar-title" className="font-display text-lg font-extrabold">
              Foto de perfil (Avatar)
            </h2>
            <p className="text-xs opacity-75">{authUser.name} · {authUser.identifier}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar"
            className="cursor-pointer rounded-lg p-1.5 hover:bg-[#6a381f]/10 dark:hover:bg-[#ffffb3]/10"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 flex flex-col items-center gap-4">
          <div className="relative h-28 w-28 overflow-hidden rounded-full border-4 border-[#6a381f]/25 bg-[#6a381f] text-[#ffffb3] shadow-md dark:border-[#ffffb3]/30 dark:bg-[#ffffb3] dark:text-[#6a381f]">
            {draftUrl ? (
              <img
                src={draftUrl}
                alt={`Avatar de ${authUser.name}`}
                className="h-full w-full object-cover"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center font-display text-3xl font-extrabold">
                {initials || <Camera className="h-8 w-8" />}
              </div>
            )}
            {processing && (
              <div className="absolute inset-0 flex items-center justify-center bg-[#1a0e08]/55 text-[#ffffb3]">
                <Loader2 className="h-6 w-6 animate-spin" />
              </div>
            )}
          </div>

          <input
            ref={fileInputRef}
            type="file"
            accept="image/png,image/jpeg,image/webp,image/gif"
            onChange={(e) => {
              void handleFileChange(e);
            }}
            className="hidden"
          />

          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              disabled={processing || saving}
              className="inline-flex min-h-[38px] cursor-pointer items-center gap-2 rounded-lg border border-[#6a381f]/30 bg-[#f4f49e] px-3.5 text-xs font-semibold text-[#6a381f] transition-colors hover:bg-[#eae88e] disabled:opacity-50 dark:border-[#ffffb3]/30 dark:bg-[#1a0e08] dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              <span>Carregar imagem</span>
            </button>

            {draftUrl && (
              <button
                type="button"
                onClick={handleRemove}
                disabled={processing || saving}
                className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#C2410C]/35 px-3 text-xs font-semibold text-[#9A3412] transition-colors hover:bg-[#FDEADF] disabled:opacity-50 dark:text-[#FB923C] dark:hover:bg-[#3A2316]"
              >
                <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Remover</span>
              </button>
            )}
          </div>

          <p className="text-center text-[11px] opacity-70">
            PNG, JPG, WebP ou GIF até 5 MB. A imagem é ajustada automaticamente para 256×256 px.
          </p>

          {feedback && (
            <div
              role={feedback.type === 'ok' ? 'status' : 'alert'}
              className={`w-full rounded-lg border px-3 py-2 text-xs font-semibold ${
                feedback.type === 'ok'
                  ? 'border-[#15803D]/30 bg-[#E2F4EC] text-[#166534] dark:bg-[#14352A] dark:text-[#4CC38A]'
                  : 'border-[#C2410C]/30 bg-[#FDEADF] text-[#9A3412] dark:bg-[#3A2316] dark:text-[#FED7AA]'
              }`}
            >
              {feedback.text}
            </div>
          )}
        </div>

        <div className="mt-5 flex justify-end gap-2 border-t border-[#6a381f]/15 pt-3 dark:border-[#ffffb3]/15">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[38px] cursor-pointer rounded-lg border border-[#6a381f]/25 px-4 text-xs font-semibold hover:bg-[#6a381f]/10 dark:border-[#ffffb3]/25 dark:hover:bg-[#ffffb3]/10"
          >
            Fechar
          </button>
          <button
            type="button"
            disabled={!dirty || saving || processing}
            onClick={() => {
              void handleSave();
            }}
            className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] transition-colors hover:bg-[#532a16] disabled:cursor-not-allowed disabled:opacity-50 dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
          >
            {saving ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <Check className="h-3.5 w-3.5" />
            )}
            <span>Guardar avatar</span>
          </button>
        </div>
      </div>
    </div>
  );
}
