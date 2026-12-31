import { useEffect, useMemo, useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  FileText,
  Pencil,
  Save,
  Search,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import {
  deleteKnowledgeDocument,
  loadKnowledgeDocuments,
  saveKnowledgeDocument,
  type KnowledgeDocument,
  type KnowledgePersistenceMode,
} from '../features/knowledge/knowledgeStore';
import type { CrmSettings, Lead, OrganizationSummary } from '../types/crm';
import type { EnterpriseStructureSnapshot } from '../types/enterprise';
import type { AgentId } from '../features/ai/types/ai';

interface KnowledgeSectionProps {
  organizationId: string;
  userId: string;
  activeOrg: OrganizationSummary | null;
  leads: Lead[];
  settings: CrmSettings;
  enterpriseStructure: EnterpriseStructureSnapshot;
  onLaunchPrompt: (text: string, agentId?: AgentId) => void;
}

const DOC_CATEGORIES = [
  'Documento',
  'Comercial',
  'Produto / Serviço',
  'Política',
  'Manual',
  'Campanha',
  'Outro',
];

const MAX_FILE_BYTES = 2 * 1024 * 1024; // 2 MB safe cap
const TEXT_EXTENSIONS = ['.txt', '.md', '.csv', '.json', '.xml', '.html', '.log'];

function formatSize(bytes: number): string {
  if (!bytes || bytes < 1024) return `${bytes || 0} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function KnowledgeSection({
  organizationId,
  userId,
  activeOrg,
  leads,
  settings,
  enterpriseStructure,
  onLaunchPrompt,
}: KnowledgeSectionProps) {
  const [query, setQuery] = useState('');
  const [docs, setDocs] = useState<KnowledgeDocument[]>([]);
  const [mode, setMode] = useState<KnowledgePersistenceMode>('local');
  const [warning, setWarning] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  // Upload / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [category, setCategory] = useState('Documento');
  const [fileName, setFileName] = useState('');
  const [mimeType, setMimeType] = useState('text/plain');
  const [sizeBytes, setSizeBytes] = useState(0);
  const [contentText, setContentText] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    let mounted = true;
    setLoading(true);
    void loadKnowledgeDocuments({ organizationId, userId }).then((res) => {
      if (!mounted) return;
      setDocs(res.docs);
      setMode(res.mode);
      setWarning(res.warning || null);
      setLoading(false);
    });
    return () => {
      mounted = false;
    };
  }, [organizationId, userId]);

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((prev) => (prev === msg ? null : prev)), 3200);
  };

  const openNewUpload = () => {
    setEditingId(null);
    setTitle('');
    setCategory('Documento');
    setFileName('');
    setMimeType('text/plain');
    setSizeBytes(0);
    setContentText('');
    setError(null);
    setModalOpen(true);
  };

  const openEditDoc = (doc: KnowledgeDocument) => {
    setEditingId(doc.id);
    setTitle(doc.title);
    setCategory(doc.category);
    setFileName(doc.fileName);
    setMimeType(doc.mimeType);
    setSizeBytes(doc.sizeBytes);
    setContentText(doc.contentText);
    setError(null);
    setModalOpen(true);
  };

  const handleFilePick = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);

    if (file.size > MAX_FILE_BYTES) {
      setError('O ficheiro excede o limite de 2 MB. Envie um documento mais leve.');
      e.target.value = '';
      return;
    }

    const lower = file.name.toLowerCase();
    const isTextLike =
      file.type.startsWith('text/') ||
      file.type === 'application/json' ||
      TEXT_EXTENSIONS.some((ext) => lower.endsWith(ext));

    setFileName(file.name);
    setMimeType(file.type || 'application/octet-stream');
    setSizeBytes(file.size);
    if (!title.trim()) {
      setTitle(file.name.replace(/\.[^.]+$/, ''));
    }

    if (isTextLike) {
      try {
        const text = await file.text();
        setContentText(text.slice(0, 200_000));
      } catch {
        setError('Não foi possível ler o texto do ficheiro selecionado.');
      }
    } else {
      setContentText(
        (prev) =>
          prev ||
          `Documento carregado: ${file.name} (${formatSize(file.size)}).\nAdicione aqui um resumo ou pontos-chave para que o ABIZMAR BRAIN possa consultá-lo diretamente.`,
      );
    }
    e.target.value = '';
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim()) {
      setError('Indique um título para o documento.');
      return;
    }
    setSaving(true);
    setError(null);
    const now = Date.now();
    const payload: KnowledgeDocument = {
      id: editingId || `kdoc-${now}-${Math.random().toString(36).slice(2, 6)}`,
      organizationId,
      title: title.trim(),
      category,
      fileName: fileName || `${title.trim().replace(/\s+/g, '_')}.txt`,
      mimeType: mimeType || 'text/plain',
      sizeBytes: sizeBytes || new Blob([contentText]).size,
      contentText: contentText.trim(),
      createdBy:
        editingId ? docs.find((d) => d.id === editingId)?.createdBy || userId : userId,
      createdAt:
        editingId ? docs.find((d) => d.id === editingId)?.createdAt || now : now,
      updatedAt: now,
    };

    try {
      const res = await saveKnowledgeDocument({
        doc: payload,
        userId,
        mode,
        existingDocs: docs,
      });
      if (!res.ok) {
        setError(res.error || 'Erro ao guardar documento.');
        return;
      }
      setMode(res.mode);
      setDocs((prev) => [
        res.doc,
        ...prev.filter((d) => d.id !== res.doc.id),
      ]);
      setModalOpen(false);
      showToast(editingId ? 'Documento atualizado e salvo.' : 'Documento salvo no Knowledge.');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (doc: KnowledgeDocument) => {
    await deleteKnowledgeDocument({
      docId: doc.id,
      organizationId,
      userId,
      mode,
      existingDocs: docs,
    });
    setDocs((prev) => prev.filter((d) => d.id !== doc.id));
    showToast(`Documento "${doc.title}" eliminado.`);
  };

  const handleDownload = (doc: KnowledgeDocument) => {
    const blob = new Blob([doc.contentText || ''], {
      type: 'text/plain;charset=utf-8',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = doc.fileName || `${doc.title}.txt`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const liveCrmItems = useMemo(
    () => [
      {
        id: 'org-profile',
        category: 'Empresa',
        title: activeOrg?.name || 'Organização Ativa',
        detail: `Moeda base: ${settings.currencySymbol} · ${enterpriseStructure.companies.length} empresa(s) · ${enterpriseStructure.branches.length} filial(ais) · ${enterpriseStructure.departments.length} departamento(s) · ${enterpriseStructure.teams.length} equipa(s).`,
        prompt:
          'Resume a estrutura organizacional atual da empresa e sugere prioridades comerciais por filial.',
      },
      {
        id: 'whatsapp-template',
        category: 'Playbook WhatsApp',
        title: 'Modelo oficial de abordagem',
        detail: settings.whatsappTemplate,
        prompt:
          'Revê o nosso modelo oficial de mensagem WhatsApp e propõe 3 variações persuasivas para prospecção.',
      },
      ...settings.products.map((prod, idx) => ({
        id: `prod-${idx}`,
        category: 'Produto / Serviço',
        title: prod,
        detail: `${leads.filter((l) => l.product === prod).length} lead(s) associados no CRM.`,
        prompt: `Prepara um guião comercial e objeções frequentes para o produto "${prod}" com base nos leads atuais.`,
      })),
      ...enterpriseStructure.branches.map((branch) => ({
        id: `branch-${branch.id}`,
        category: 'Filial',
        title: branch.name,
        detail: branch.city
          ? `Localização: ${branch.city}`
          : 'Unidade operacional registada no CRM.',
        prompt: `Analisa o desempenho comercial e os próximos passos recomendados para a filial "${branch.name}".`,
      })),
    ],
    [
      activeOrg?.name,
      enterpriseStructure.branches,
      enterpriseStructure.companies.length,
      enterpriseStructure.departments.length,
      enterpriseStructure.teams.length,
      leads,
      settings.currencySymbol,
      settings.products,
      settings.whatsappTemplate,
    ],
  );

  const q = query.trim().toLowerCase();
  const filteredDocs = q
    ? docs.filter(
        (d) =>
          d.title.toLowerCase().includes(q) ||
          d.category.toLowerCase().includes(q) ||
          d.contentText.toLowerCase().includes(q) ||
          d.fileName.toLowerCase().includes(q),
      )
    : docs;

  const filteredCrm = q
    ? liveCrmItems.filter(
        (i) =>
          i.title.toLowerCase().includes(q) ||
          i.detail.toLowerCase().includes(q) ||
          i.category.toLowerCase().includes(q),
      )
    : liveCrmItems;

  return (
    <section className="space-y-4">
      {/* Header Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]">
        <div>
          <h2 className="font-display text-base font-extrabold">
            Base de Conhecimento &amp; Documentos
          </h2>
          <p className="text-xs opacity-75">
            Carregue manuais, propostas, políticas e guiões para consulta rápida no ABIZMAR BRAIN ({docs.length} documento(s) carregado(s)).
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
          <div className="relative flex-1 sm:w-56">
            <Search className="pointer-events-none absolute top-1/2 left-3 h-3.5 w-3.5 -translate-y-1/2 opacity-50" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Pesquisar no Knowledge..."
              className="min-h-[38px] w-full rounded-lg border border-[#6a381f]/25 bg-[#f4f49e]/45 pr-3 pl-8 text-xs dark:border-[#ffffb3]/25 dark:bg-[#1a0e08]"
            />
          </div>
          <button
            type="button"
            onClick={openNewUpload}
            className="inline-flex min-h-[38px] shrink-0 cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-3.5 text-xs font-bold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
          >
            <Upload className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Upload de documento</span>
          </button>
        </div>
      </div>

      {warning && (
        <div className="rounded-lg border border-[#D97706]/25 bg-[#FEF3C7] px-3 py-2 text-[11px] font-medium text-[#78350F]">
          {warning}
        </div>
      )}

      {toast && (
        <div className="flex items-center gap-2 rounded-lg bg-[#E2F4EC] px-3 py-2 text-xs font-bold text-[#166534] dark:bg-[#14352A] dark:text-[#4CC38A]">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Uploaded Documents */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <h3 className="font-display text-sm font-extrabold">
            Documentos carregados ({filteredDocs.length})
          </h3>
          <span className="text-[11px] opacity-65">
            {mode === 'supabase' ? 'Sincronizado no Supabase' : 'Armazenamento local'}
          </span>
        </div>

        {loading ? (
          <p className="rounded-xl border border-[#6a381f]/15 bg-[#ffffb3]/60 p-4 text-xs opacity-70 dark:bg-[#24140b]/60">
            A carregar documentos...
          </p>
        ) : filteredDocs.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[#6a381f]/30 bg-[#ffffb3]/60 p-8 text-center dark:border-[#ffffb3]/25 dark:bg-[#24140b]/60">
            <FileText className="h-7 w-7 opacity-50" />
            <p className="mt-2 text-xs font-bold">
              Ainda sem documentos carregados
            </p>
            <p className="mt-1 max-w-sm text-[11px] opacity-75">
              Carregue ficheiros TXT, MD, CSV, JSON, PDF ou DOCX e salve para enriquecer o conhecimento da equipa e dos agentes IA.
            </p>
            <button
              type="button"
              onClick={openNewUpload}
              className="mt-3 inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-3.5 text-xs font-bold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
            >
              <Upload className="h-3.5 w-3.5" />
              <span>Carregar primeiro documento</span>
            </button>
          </div>
        ) : (
          <div className="grid gap-3 md:grid-cols-2">
            {filteredDocs.map((doc) => (
              <article
                key={doc.id}
                className="flex flex-col justify-between rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <span className="text-[10px] font-semibold uppercase opacity-70">
                      {doc.category} · {formatSize(doc.sizeBytes)}
                    </span>
                    <span className="text-[10px] opacity-60">
                      {new Date(doc.updatedAt).toLocaleDateString('pt-PT')}
                    </span>
                  </div>
                  <h4 className="font-display mt-1 text-sm font-extrabold">
                    {doc.title}
                  </h4>
                  <p className="mt-0.5 text-[11px] opacity-65 truncate">
                    {doc.fileName}
                  </p>
                  {doc.contentText && (
                    <p className="mt-2 line-clamp-3 whitespace-pre-wrap text-xs leading-relaxed opacity-80">
                      {doc.contentText}
                    </p>
                  )}
                </div>

                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-[#6a381f]/12 pt-2.5 dark:border-[#ffffb3]/12">
                  <button
                    type="button"
                    onClick={() =>
                      onLaunchPrompt(
                        `Com base no documento "${doc.title}" do nosso Knowledge:\n\n${doc.contentText.slice(0, 1500)}\n\nResume os pontos principais e sugere ações comerciais práticas.`,
                        'olhar-intelligence',
                      )
                    }
                    className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold underline underline-offset-2 hover:opacity-80"
                  >
                    <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Consultar no BRAIN</span>
                  </button>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      title="Ver / Editar"
                      onClick={() => openEditDoc(doc)}
                      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg hover:bg-[#f4f49e] dark:hover:bg-[#2f1b0f]"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Descarregar"
                      onClick={() => handleDownload(doc)}
                      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg hover:bg-[#f4f49e] dark:hover:bg-[#2f1b0f]"
                    >
                      <Download className="h-3.5 w-3.5" />
                    </button>
                    <button
                      type="button"
                      title="Eliminar"
                      onClick={() => {
                        void handleDelete(doc);
                      }}
                      className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg text-[#9A3412] hover:bg-[#FDEADF] dark:text-[#FB923C]"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}
      </div>

      {/* Live CRM Knowledge Items */}
      <div className="space-y-2.5 pt-2">
        <h3 className="font-display text-sm font-extrabold">
          Fontes automáticas do CRM ({filteredCrm.length})
        </h3>
        <div className="grid gap-3 md:grid-cols-2">
          {filteredCrm.map((item) => (
            <article
              key={item.id}
              className="flex flex-col justify-between rounded-xl border border-[#6a381f]/20 bg-[#ffffb3] p-4 dark:border-[#ffffb3]/20 dark:bg-[#24140b]"
            >
              <div>
                <p className="text-[10px] font-semibold uppercase opacity-70">
                  {item.category}
                </p>
                <h4 className="font-display mt-1 text-sm font-extrabold">
                  {item.title}
                </h4>
                <p className="mt-1 text-xs leading-relaxed opacity-80">
                  {item.detail}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onLaunchPrompt(item.prompt, 'olhar-intelligence')}
                className="mt-3 inline-flex cursor-pointer items-center gap-1.5 self-start text-xs font-bold underline underline-offset-2 hover:opacity-80"
              >
                <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Consultar com o BRAIN</span>
              </button>
            </article>
          ))}
        </div>
      </div>

      {/* Upload / Edit Modal */}
      {modalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Upload de documento no Knowledge"
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#1a0e08]/65 p-4 backdrop-blur-[2px]"
          onClick={(e) => {
            if (e.target === e.currentTarget) setModalOpen(false);
          }}
        >
          <form
            onSubmit={(e) => {
              void handleSave(e);
            }}
            className="flex max-h-[90dvh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-[#6a381f]/25 bg-[#ffffb3] text-[#6a381f] shadow-2xl dark:border-[#ffffb3]/25 dark:bg-[#24140b] dark:text-[#ffffb3]"
          >
            <div className="flex items-center justify-between border-b border-[#6a381f]/20 px-5 py-3.5 dark:border-[#ffffb3]/20">
              <div className="flex items-center gap-2">
                <Upload className="h-4.5 w-4.5" />
                <h2 className="font-display text-base font-extrabold">
                  {editingId ? 'Editar documento' : 'Upload de documento'}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="flex h-8 w-8 cursor-pointer items-center justify-center rounded-lg hover:bg-[#f4f49e] dark:hover:bg-[#2f1b0f]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex-1 space-y-3.5 overflow-y-auto px-5 py-4 text-xs">
              <div>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept=".txt,.md,.csv,.json,.pdf,.doc,.docx,text/*"
                  onChange={(e) => {
                    void handleFilePick(e);
                  }}
                  className="hidden"
                />
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="flex w-full cursor-pointer flex-col items-center justify-center gap-1.5 rounded-xl border-2 border-dashed border-[#6a381f]/30 bg-[#f4f49e]/45 px-4 py-5 text-center transition-colors hover:border-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/30 dark:bg-[#1a0e08]"
                >
                  <Upload className="h-5 w-5" />
                  <span className="font-bold">
                    {fileName
                      ? `Ficheiro selecionado: ${fileName} (${formatSize(sizeBytes)})`
                      : 'Clique para escolher ficheiro (TXT, MD, CSV, JSON, PDF, DOCX até 2 MB)'}
                  </span>
                </button>
              </div>

              <div className="grid gap-3 sm:grid-cols-[1fr_160px]">
                <label className="block space-y-1">
                  <span className="font-bold">Título do documento *</span>
                  <input
                    required
                    type="text"
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Ex.: Manual Comercial 2026"
                    className="min-h-[40px] w-full rounded-lg border border-[#6a381f]/25 bg-white px-3 text-sm text-[#2D1A0E] outline-none dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="font-bold">Categoria</span>
                  <select
                    value={category}
                    onChange={(e) => setCategory(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-[#6a381f]/25 bg-white px-2.5 text-xs text-[#2D1A0E] outline-none dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                  >
                    {DOC_CATEGORIES.map((c) => (
                      <option key={c} value={c}>
                        {c}
                      </option>
                    ))}
                  </select>
                </label>
              </div>

              <label className="block space-y-1">
                <span className="font-bold">Conteúdo / Resumo do documento</span>
                <textarea
                  rows={6}
                  value={contentText}
                  onChange={(e) => setContentText(e.target.value)}
                  placeholder="O texto extraído do ficheiro aparece aqui (ou escreva/cole diretamente as instruções da empresa)..."
                  className="w-full rounded-lg border border-[#6a381f]/25 bg-white p-3 text-xs text-[#2D1A0E] outline-none dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
                />
              </label>

              {error && (
                <p
                  role="alert"
                  className="rounded-lg bg-[#FDEADF] px-3 py-2 font-semibold text-[#9A3412]"
                >
                  {error}
                </p>
              )}
            </div>

            <div className="flex justify-end gap-2 border-t border-[#6a381f]/20 px-5 py-3.5 dark:border-[#ffffb3]/20">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="min-h-[40px] cursor-pointer rounded-lg border border-[#6a381f]/25 px-4 text-xs font-semibold hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:hover:bg-[#2f1b0f]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-bold text-[#ffffb3] hover:bg-[#532a16] disabled:opacity-50 dark:bg-[#ffffb3] dark:text-[#6a381f]"
              >
                <Save className="h-3.5 w-3.5" />
                <span>{saving ? 'A salvar...' : 'Salvar documento'}</span>
              </button>
            </div>
          </form>
        </div>
      )}
    </section>
  );
}
