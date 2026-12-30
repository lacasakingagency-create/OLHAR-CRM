import { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Copy,
  FolderOpen,
  Globe,
  LayoutTemplate,
  Lock,
  MessageSquare,
  Plus,
  Search,
  Send,
  Share2,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { fetchOrganizationMembers, isRealOrganizationUuid } from '../../../lib/supabase';
import type { OrganizationMemberRecord } from '../../../types/crm';
import {
  BOARD_CATEGORIES,
  type BoardCategory,
  type BoardComment,
  type BoardDocument,
  type BoardElement,
  type BoardVisibility,
} from '../types/board';
import { BOARD_TEMPLATES, type BoardTemplateDefinition } from '../data/boardTemplates';

/* ------------------------- BOARD MANAGER MODAL ------------------------- */
interface BoardManagerModalProps {
  open: boolean;
  boards: BoardDocument[];
  activeBoardId: string;
  currentUserId: string;
  isAdmin: boolean;
  onClose: () => void;
  onSelectBoard: (boardId: string) => void;
  onCreateBoard: (title: string, category: BoardCategory) => void;
  onDuplicateBoard: (board: BoardDocument) => void;
  onDeleteBoard: (boardId: string) => void;
}

export function BoardManagerModal({
  open,
  boards,
  activeBoardId,
  currentUserId,
  isAdmin,
  onClose,
  onSelectBoard,
  onCreateBoard,
  onDuplicateBoard,
  onDeleteBoard,
}: BoardManagerModalProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState<'Todas' | BoardCategory>('Todas');
  const [newTitle, setNewTitle] = useState('');
  const [newCategory, setNewCategory] = useState<BoardCategory>('Estratégia');

  if (!open) return null;

  const filtered = boards.filter((b) => {
    const matchCat = categoryFilter === 'Todas' || b.category === categoryFilter;
    const matchSearch =
      !search.trim() ||
      b.title.toLowerCase().includes(search.toLowerCase()) ||
      b.description.toLowerCase().includes(search.toLowerCase());
    return matchCat && matchSearch;
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[86vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-[#6A381F]/25 bg-[#FCFBF6] text-[#2D1A0E] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#6A381F]/15 bg-[#FFFFB3] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <FolderOpen className="h-5 w-5 text-[#6A381F]" />
            <div>
              <h2 className="font-display text-base font-extrabold text-[#6A381F]">
                Meus Quadros — ABIZMAR BOARD
              </h2>
              <p className="text-[11px] text-[#6A381F]/75">
                {boards.length} quadro(s) guardado(s) na organização
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar gestor de quadros"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg hover:bg-[#6A381F]/10"
          >
            <X className="h-4 w-4 text-[#6A381F]" />
          </button>
        </div>

        <div className="space-y-3 border-b border-[#6A381F]/12 p-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!newTitle.trim()) return;
              onCreateBoard(newTitle.trim(), newCategory);
              setNewTitle('');
              onClose();
            }}
            className="flex flex-wrap gap-2"
          >
            <input
              type="text"
              value={newTitle}
              onChange={(e) => setNewTitle(e.target.value)}
              placeholder="Nome do novo quadro (ex.: Planeamento Q1)"
              className="min-h-[38px] min-w-[220px] flex-1 rounded-lg border border-[#6A381F]/25 bg-white px-3 text-xs outline-none focus:border-[#6A381F]"
            />
            <select
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as BoardCategory)}
              className="min-h-[38px] rounded-lg border border-[#6A381F]/25 bg-white px-2.5 text-xs outline-none"
            >
              {BOARD_CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
            <button
              type="submit"
              className="inline-flex min-h-[38px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6A381F] px-3.5 text-xs font-bold text-[#FFFFB3] hover:bg-[#532A16]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>Criar quadro</span>
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2">
            <div className="relative flex-1 min-w-[180px]">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 h-3.5 w-3.5 -translate-y-1/2 opacity-50" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Pesquisar quadros..."
                className="min-h-[34px] w-full rounded-lg border border-[#6A381F]/20 bg-white pr-3 pl-8 text-xs outline-none"
              />
            </div>
            <div className="flex flex-wrap gap-1">
              {(['Todas', ...BOARD_CATEGORIES] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`cursor-pointer rounded-md px-2.5 py-1 text-[11px] font-semibold transition-colors ${
                    categoryFilter === cat
                      ? 'bg-[#6A381F] text-[#FFFFB3]'
                      : 'bg-[#F5EFE6] text-[#6A381F] hover:bg-[#EAE0D2]'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>
          </div>
        </div>

        <div className="grid flex-1 gap-3 overflow-y-auto p-4 sm:grid-cols-2">
          {filtered.length === 0 ? (
            <p className="col-span-full py-10 text-center text-xs opacity-65">
              Nenhum quadro encontrado para este filtro.
            </p>
          ) : (
            filtered.map((board) => {
              const canDelete = isAdmin || board.createdBy === currentUserId || !board.createdBy;
              const isActive = board.id === activeBoardId;
              return (
                <article
                  key={board.id}
                  className={`flex flex-col justify-between rounded-xl border p-3.5 transition-colors ${
                    isActive
                      ? 'border-[#6A381F] bg-[#FFFFB3]/55'
                      : 'border-[#6A381F]/20 bg-white hover:border-[#6A381F]/45'
                  }`}
                >
                  <div>
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-display text-sm font-extrabold text-[#6A381F]">
                        {board.title}
                      </h3>
                      <span className="text-[10px] font-semibold opacity-65">
                        {board.visibility === 'private'
                          ? 'Privado'
                          : board.visibility === 'shared'
                            ? 'Partilhado'
                            : 'Organização'}
                      </span>
                    </div>
                    <p className="mt-1 text-[11px] opacity-75">
                      {board.category} · {board.elements.length} elemento(s) ·{' '}
                      {new Date(board.updatedAt).toLocaleDateString('pt-PT')}
                    </p>
                  </div>
                  <div className="mt-3 flex items-center justify-between gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        onSelectBoard(board.id);
                        onClose();
                      }}
                      className="cursor-pointer rounded-lg bg-[#6A381F] px-3 py-1.5 text-[11px] font-bold text-[#FFFFB3] hover:bg-[#532A16]"
                    >
                      {isActive ? 'Aberto' : 'Abrir'}
                    </button>
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        title="Duplicar quadro"
                        onClick={() => onDuplicateBoard(board)}
                        className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#6A381F] hover:bg-[#F5EFE6]"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      {canDelete && (
                        <button
                          type="button"
                          title="Eliminar quadro"
                          onClick={() => onDeleteBoard(board.id)}
                          className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-red-700 hover:bg-red-50"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
}

/* ------------------------- TEMPLATES MODAL ------------------------- */
interface BoardTemplatesModalProps {
  open: boolean;
  onClose: () => void;
  onApplyTemplate: (tpl: BoardTemplateDefinition, mode: 'new' | 'append') => void;
}

export function BoardTemplatesModal({
  open,
  onClose,
  onApplyTemplate,
}: BoardTemplatesModalProps) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#6A381F]/25 bg-[#FCFBF6] text-[#2D1A0E] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#6A381F]/15 bg-[#FFFFB3] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <LayoutTemplate className="h-5 w-5 text-[#6A381F]" />
            <div>
              <h2 className="font-display text-base font-extrabold text-[#6A381F]">
                Modelos Empresariais Prontos
              </h2>
              <p className="text-[11px] text-[#6A381F]/75">
                Todos os modelos são preenchidos automaticamente com os dados reais da sua organização.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar modelos"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg hover:bg-[#6A381F]/10"
          >
            <X className="h-4 w-4 text-[#6A381F]" />
          </button>
        </div>

        <div className="grid flex-1 gap-3 overflow-y-auto p-4 sm:grid-cols-2 lg:grid-cols-3">
          {BOARD_TEMPLATES.map((tpl) => (
            <article
              key={tpl.id}
              className="flex flex-col justify-between rounded-xl border border-[#6A381F]/20 bg-white p-4 transition-colors hover:border-[#6A381F]/50"
            >
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wide text-[#6A381F]/70">
                  {tpl.category} · {tpl.elementCountLabel}
                </p>
                <h3 className="font-display mt-1 text-sm font-extrabold text-[#6A381F]">
                  {tpl.title}
                </h3>
                <p className="mt-1.5 text-xs leading-relaxed opacity-80">
                  {tpl.description}
                </p>
              </div>
              <div className="mt-4 flex gap-2">
                <button
                  type="button"
                  onClick={() => {
                    onApplyTemplate(tpl, 'new');
                    onClose();
                  }}
                  className="flex-1 cursor-pointer rounded-lg bg-[#6A381F] px-2.5 py-2 text-[11px] font-bold text-[#FFFFB3] hover:bg-[#532A16]"
                >
                  Novo quadro
                </button>
                <button
                  type="button"
                  onClick={() => {
                    onApplyTemplate(tpl, 'append');
                    onClose();
                  }}
                  className="cursor-pointer rounded-lg border border-[#6A381F]/25 bg-[#F5EFE6] px-2.5 py-2 text-[11px] font-bold text-[#6A381F] hover:bg-[#EAE0D2]"
                >
                  Inserir
                </button>
              </div>
            </article>
          ))}
        </div>
      </div>
    </div>
  );
}

/* ------------------------- SHARE & PERMISSIONS MODAL ------------------------- */
interface BoardShareModalProps {
  open: boolean;
  board: BoardDocument;
  organizationId: string;
  currentUserId: string;
  persistenceMode: 'supabase' | 'local';
  onClose: () => void;
  onUpdatePermissions: (visibility: BoardVisibility, sharedUserIds: string[]) => void;
}

export function BoardShareModal({
  open,
  board,
  organizationId,
  currentUserId,
  persistenceMode,
  onClose,
  onUpdatePermissions,
}: BoardShareModalProps) {
  const [visibility, setVisibility] = useState<BoardVisibility>(board.visibility);
  const [sharedIds, setSharedIds] = useState<string[]>(board.sharedUserIds);
  const [members, setMembers] = useState<OrganizationMemberRecord[]>([]);
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    setVisibility(board.visibility);
    setSharedIds(board.sharedUserIds);
    if (isRealOrganizationUuid(organizationId)) {
      void fetchOrganizationMembers(organizationId).then((res) => {
        if (Array.isArray(res)) setMembers(res);
      });
    }
  }, [open, board, organizationId]);

  if (!open) return null;

  const toggleMember = (userId: string) => {
    setSharedIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId],
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-lg overflow-hidden rounded-2xl border border-[#6A381F]/25 bg-[#FCFBF6] text-[#2D1A0E] shadow-2xl">
        <div className="flex items-center justify-between border-b border-[#6A381F]/15 bg-[#FFFFB3] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Share2 className="h-5 w-5 text-[#6A381F]" />
            <h2 className="font-display text-base font-extrabold text-[#6A381F]">
              Partilha e Permissões
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar partilha"
            className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg hover:bg-[#6A381F]/10"
          >
            <X className="h-4 w-4 text-[#6A381F]" />
          </button>
        </div>

        <div className="space-y-4 p-5">
          <div className="space-y-2">
            {(
              [
                {
                  id: 'organization' as const,
                  icon: Globe,
                  title: 'Toda a organização',
                  desc: 'Qualquer membro ativo da organização pode abrir e colaborar.',
                },
                {
                  id: 'shared' as const,
                  icon: Users,
                  title: 'Partilhado com utilizadores específicos',
                  desc: 'Apenas o criador, administradores e membros selecionados.',
                },
                {
                  id: 'private' as const,
                  icon: Lock,
                  title: 'Privado',
                  desc: 'Visível apenas para si e administradores da organização.',
                },
              ]
            ).map((opt) => {
              const Icon = opt.icon;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setVisibility(opt.id)}
                  className={`flex w-full cursor-pointer items-start gap-3 rounded-xl border p-3 text-left transition-colors ${
                    visibility === opt.id
                      ? 'border-[#6A381F] bg-[#FFFFB3]/60'
                      : 'border-[#6A381F]/15 bg-white hover:bg-[#F5EFE6]/50'
                  }`}
                >
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-[#6A381F]" />
                  <div>
                    <p className="text-xs font-extrabold text-[#6A381F]">{opt.title}</p>
                    <p className="text-[11px] opacity-75">{opt.desc}</p>
                  </div>
                </button>
              );
            })}
          </div>

          {visibility === 'shared' && (
            <div className="rounded-xl border border-[#6A381F]/15 bg-white p-3">
              <p className="mb-2 text-[11px] font-bold text-[#6A381F]">
                Membros autorizados ({sharedIds.length})
              </p>
              {members.length === 0 ? (
                <p className="text-[11px] opacity-65">
                  Convide membros nas definições da organização para partilhar individualmente.
                </p>
              ) : (
                <div className="max-h-40 space-y-1 overflow-y-auto">
                  {members
                    .filter((m) => m.userId !== currentUserId)
                    .map((m) => {
                      const active = sharedIds.includes(m.userId);
                      return (
                        <button
                          key={m.userId}
                          type="button"
                          onClick={() => toggleMember(m.userId)}
                          className={`flex w-full cursor-pointer items-center justify-between rounded-lg px-2.5 py-1.5 text-xs ${
                            active ? 'bg-[#FFFFB3] font-bold' : 'hover:bg-[#F5EFE6]'
                          }`}
                        >
                          <span className="truncate">{m.displayName || m.email || m.userId}</span>
                          <span className="text-[10px] opacity-70">{active ? 'Autorizado' : m.role}</span>
                        </button>
                      );
                    })}
                </div>
              )}
            </div>
          )}

          {persistenceMode === 'local' && (
            <p className="rounded-lg bg-[#FDE68A]/55 p-2.5 text-[11px] text-[#451A03]">
              Sincronização entre utilizadores requer a migration <code>0012_abizmar_boards.sql</code> executada no Supabase. As permissões ficam guardadas desde já.
            </p>
          )}

          <div className="flex items-center justify-between gap-2 border-t border-[#6A381F]/12 pt-3">
            <button
              type="button"
              onClick={() => {
                const ref = `${window.location.origin}/?board=${encodeURIComponent(board.id)}`;
                void navigator.clipboard?.writeText(ref);
                setCopied(true);
                setTimeout(() => setCopied(false), 1800);
              }}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#6A381F]/25 bg-white px-3 py-2 text-xs font-bold text-[#6A381F] hover:bg-[#F5EFE6]"
            >
              {copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
              <span>{copied ? 'Link copiado' : 'Copiar link'}</span>
            </button>
            <div className="flex gap-2">
              <button
                type="button"
                onClick={onClose}
                className="cursor-pointer rounded-lg border border-[#6A381F]/20 px-3 py-2 text-xs font-semibold"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => {
                  onUpdatePermissions(visibility, sharedIds);
                  onClose();
                }}
                className="cursor-pointer rounded-lg bg-[#6A381F] px-4 py-2 text-xs font-bold text-[#FFFFB3] hover:bg-[#532A16]"
              >
                Guardar permissões
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

/* ------------------------- COMMENTS DRAWER ------------------------- */
interface BoardCommentsDrawerProps {
  open: boolean;
  element: BoardElement | null;
  comments: BoardComment[];
  onClose: () => void;
  onAddComment: (elementId: string, text: string) => void;
  onToggleResolved: (commentId: string) => void;
  onDeleteComment: (commentId: string) => void;
}

export function BoardCommentsDrawer({
  open,
  element,
  comments,
  onClose,
  onAddComment,
  onToggleResolved,
  onDeleteComment,
}: BoardCommentsDrawerProps) {
  const [draft, setDraft] = useState('');

  if (!open || !element) return null;

  const list = comments.filter((c) => c.elementId === element.id);

  return (
    <aside className="absolute top-0 right-0 z-30 flex h-full w-80 max-w-[90vw] flex-col border-l border-[#6A381F]/20 bg-[#FCFBF6] shadow-xl">
      <div className="flex items-center justify-between border-b border-[#6A381F]/15 bg-[#FFFFB3] px-4 py-3">
        <div className="min-w-0">
          <p className="flex items-center gap-1.5 text-xs font-extrabold text-[#6A381F]">
            <MessageSquare className="h-4 w-4" />
            <span>Comentários ({list.length})</span>
          </p>
          <p className="truncate text-[10px] opacity-75">{element.title}</p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="flex h-7 w-7 cursor-pointer items-center justify-center rounded-lg hover:bg-[#6A381F]/10"
        >
          <X className="h-4 w-4 text-[#6A381F]" />
        </button>
      </div>

      <div className="flex-1 space-y-2.5 overflow-y-auto p-3">
        {list.length === 0 ? (
          <p className="py-8 text-center text-xs opacity-65">
            Ainda sem comentários neste elemento.
          </p>
        ) : (
          list.map((c) => (
            <div
              key={c.id}
              className={`rounded-xl border p-3 text-xs ${
                c.resolved
                  ? 'border-emerald-200 bg-emerald-50/70 opacity-75'
                  : 'border-[#6A381F]/20 bg-white'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <span className="font-bold text-[#6A381F]">{c.authorName}</span>
                <span className="text-[10px] opacity-60">
                  {new Date(c.createdAt).toLocaleDateString('pt-PT')}
                </span>
              </div>
              <p className="mt-1 whitespace-pre-wrap leading-relaxed">{c.text}</p>
              <div className="mt-2 flex items-center gap-3 text-[10px] font-bold">
                <button
                  type="button"
                  onClick={() => onToggleResolved(c.id)}
                  className="inline-flex cursor-pointer items-center gap-1 text-[#15803D] hover:underline"
                >
                  <CheckCircle2 className="h-3 w-3" />
                  <span>{c.resolved ? 'Reabrir' : 'Resolver'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteComment(c.id)}
                  className="cursor-pointer text-red-700 hover:underline"
                >
                  Eliminar
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!draft.trim()) return;
          onAddComment(element.id, draft.trim());
          setDraft('');
        }}
        className="flex items-center gap-2 border-t border-[#6A381F]/15 bg-white p-3"
      >
        <input
          type="text"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          placeholder="Escrever anotação ou comentário..."
          className="min-h-[36px] flex-1 rounded-lg border border-[#6A381F]/25 px-2.5 text-xs outline-none focus:border-[#6A381F]"
        />
        <button
          type="submit"
          aria-label="Enviar comentário"
          className="flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg bg-[#6A381F] text-[#FFFFB3] hover:bg-[#532A16]"
        >
          <Send className="h-3.5 w-3.5" />
        </button>
      </form>
    </aside>
  );
}
