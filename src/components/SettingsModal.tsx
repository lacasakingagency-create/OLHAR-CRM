import { useEffect, useRef, useState } from 'react';
import { Download, LogOut, Plus, RotateCcw, Trash2, Upload, X } from 'lucide-react';
import { AuthUser, CrmSettings, Lead } from '../types/crm';

interface SettingsModalProps {
  isOpen: boolean;
  authUser: AuthUser | null;
  settings: CrmSettings;
  leads: Lead[];
  onClose: () => void;
  onUpdateSettings: (next: CrmSettings) => void;
  onExportCsv: () => void;
  onImportLeads: (imported: Lead[]) => void;
  onResetDemo: () => void;
  onLogout: () => void;
}

export function SettingsModal({
  isOpen,
  authUser,
  settings,
  leads,
  onClose,
  onUpdateSettings,
  onExportCsv,
  onImportLeads,
  onResetDemo,
  onLogout,
}: SettingsModalProps) {
  const [sellerName, setSellerName] = useState(settings.sellerName);
  const [whatsappTemplate, setWhatsappTemplate] = useState(
    settings.whatsappTemplate,
  );
  const [currencySymbol, setCurrencySymbol] = useState(settings.currencySymbol);
  const [products, setProducts] = useState<string[]>(settings.products);
  const [newProduct, setNewProduct] = useState('');
  const [confirmReset, setConfirmReset] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    setSellerName(settings.sellerName);
    setWhatsappTemplate(settings.whatsappTemplate);
    setCurrencySymbol(settings.currencySymbol);
    setProducts(settings.products);
    setNewProduct('');
    setConfirmReset(false);
    setImportError(null);
  }, [isOpen, settings]);

  if (!isOpen) return null;

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    onUpdateSettings({
      ...settings,
      sellerName: sellerName.trim() || 'Equipa Comercial',
      whatsappTemplate:
        whatsappTemplate.trim() ||
        'Olá! Fala o {vendedor}. Posso apresentar-lhe a nossa solução?',
      currencySymbol: currencySymbol.trim() || 'Kz',
      products: products.length > 0 ? products : ['Geral'],
    });
    onClose();
  };

  const handleAddProduct = () => {
    const trimmed = newProduct.trim();
    if (!trimmed || products.includes(trimmed)) return;
    setProducts([...products, trimmed]);
    setNewProduct('');
  };

  const handleExportJson = () => {
    const payload = {
      exportedAt: new Date().toISOString(),
      leads,
      settings,
    };
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `olhar-crm-backup-${new Date().toISOString().slice(0, 10)}.json`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const handleImportFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    setImportError(null);
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      const parsed = JSON.parse(text);
      const list = Array.isArray(parsed) ? parsed : parsed?.leads;
      if (!Array.isArray(list)) {
        setImportError('Ficheiro JSON inválido: lista de leads não encontrada.');
        return;
      }
      const valid = list
        .filter(
          (item) =>
            item &&
            typeof item.id !== 'undefined' &&
            typeof item.name === 'string' &&
            typeof item.stage === 'string',
        )
        .map((item) => ({ ...item, id: String(item.id) }));
      if (valid.length === 0) {
        setImportError('Nenhum lead válido encontrado no ficheiro.');
        return;
      }
      onImportLeads(valid);
      onClose();
    } catch {
      setImportError('Não foi possível ler o ficheiro JSON.');
    } finally {
      e.target.value = '';
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Definições e gestão de dados"
      className="fixed inset-0 z-50 flex items-end justify-center bg-[#1a0e08]/65 backdrop-blur-[2px] md:items-center md:p-4"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[92dvh] w-full max-w-[560px] flex-col overflow-hidden rounded-t-2xl border border-[#6a381f]/25 bg-[#ffffb3] shadow-2xl md:rounded-2xl dark:border-[#ffffb3]/25 dark:bg-[#24140b]">
        <div className="flex items-center justify-between border-b border-[#6a381f]/20 px-5 py-4 dark:border-[#ffffb3]/20">
          <h2 className="font-display text-lg font-extrabold text-[#6a381f] dark:text-[#ffffb3]">
            Definições do CRM
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar definições"
            className="inline-flex h-10 w-10 cursor-pointer items-center justify-center rounded-lg text-[#6a381f]/75 hover:bg-[#f4f49e] hover:text-[#6a381f] dark:text-[#ffffb3]/75 dark:hover:bg-[#2f1b0f] dark:hover:text-[#ffffb3]"
          >
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <form
          onSubmit={handleSave}
          className="flex-1 space-y-5 overflow-y-auto px-5 py-4 pb-[calc(20px+env(safe-area-inset-bottom,0px))]"
        >
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label
                htmlFor="set-seller"
                className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
              >
                O seu nome (para mensagens WhatsApp)
              </label>
              <input
                id="set-seller"
                type="text"
                value={sellerName}
                onChange={(e) => setSellerName(e.target.value)}
                className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              />
            </div>

            <div>
              <label
                htmlFor="set-currency"
                className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
              >
                Moeda dos negócios
              </label>
              <select
                id="set-currency"
                value={currencySymbol}
                onChange={(e) => setCurrencySymbol(e.target.value)}
                className="min-h-[42px] w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              >
                <option value="Kz">Kz (Kwanza)</option>
                <option value="€">€ (Euro)</option>
                <option value="R$">R$ (Real)</option>
                <option value="USD">USD (Dólar)</option>
              </select>
            </div>
          </div>

          <div>
            <label
              htmlFor="set-wa-template"
              className="mb-1 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80"
            >
              Modelo de mensagem WhatsApp
            </label>
            <textarea
              id="set-wa-template"
              rows={2}
              value={whatsappTemplate}
              onChange={(e) => setWhatsappTemplate(e.target.value)}
              className="w-full rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-2 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
            />
            <p className="mt-1 text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              Variáveis disponíveis: {'{vendedor}'}, {'{produto}'}, {'{empresa}'},{' '}
              {'{contacto}'}
            </p>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-[#6a381f]/80 dark:text-[#ffffb3]/80">
              Produtos / Soluções disponíveis
            </span>
            <div className="flex gap-2">
              <input
                type="text"
                value={newProduct}
                onChange={(e) => setNewProduct(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddProduct();
                  }
                }}
                placeholder="Adicionar produto..."
                className="min-h-[40px] flex-1 rounded-lg border border-[#6a381f]/25 bg-[#ffffb3] px-3 py-1.5 text-sm text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
              />
              <button
                type="button"
                onClick={handleAddProduct}
                className="inline-flex min-h-[40px] cursor-pointer items-center gap-1 rounded-lg border border-[#6a381f]/25 px-3 text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Adicionar</span>
              </button>
            </div>
            <ul className="mt-2 divide-y divide-[#6a381f]/15 rounded-lg border border-[#6a381f]/20 dark:divide-[#ffffb3]/15 dark:border-[#ffffb3]/20">
              {products.map((prod) => (
                <li
                  key={prod}
                  className="flex items-center justify-between px-3 py-2 text-sm text-[#6a381f] dark:text-[#ffffb3]"
                >
                  <span>{prod}</span>
                  {products.length > 1 && (
                    <button
                      type="button"
                      onClick={() =>
                        setProducts(products.filter((p) => p !== prod))
                      }
                      aria-label={`Remover ${prod}`}
                      className="cursor-pointer text-[#6a381f]/75 hover:text-[#C2410C] dark:text-[#ffffb3]/75 dark:hover:text-[#FB923C]"
                    >
                      <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </div>

          <div className="space-y-2.5 border-t border-[#6a381f]/15 pt-4 dark:border-[#ffffb3]/15">
            <h3 className="font-display text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
              Cópia de segurança e exportação
            </h3>
            <p className="text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              Exporte em CSV para Excel ou em JSON para fazer cópia de segurança dos seus leads.
            </p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={onExportCsv}
                className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 px-3 text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Exportar CSV</span>
              </button>
              <button
                type="button"
                onClick={handleExportJson}
                className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 px-3 text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
              >
                <Download className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Backup JSON</span>
              </button>
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="inline-flex min-h-[40px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 px-3 text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
              >
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Restaurar JSON</span>
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,application/json"
                onChange={handleImportFile}
                className="hidden"
              />
            </div>

            {importError && (
              <p className="text-xs font-semibold text-[#C2410C] dark:text-[#FB923C]">
                {importError}
              </p>
            )}

            <div className="pt-1">
              {!confirmReset ? (
                <button
                  type="button"
                  onClick={() => setConfirmReset(true)}
                  className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 text-xs font-medium text-[#C2410C] hover:underline dark:text-[#FB923C]"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Repor dados de demonstração iniciais</span>
                </button>
              ) : (
                <div className="flex flex-wrap items-center gap-2 rounded-lg bg-[#FDEADF] p-2.5 text-xs dark:bg-[#3A2316]">
                  <span className="font-medium text-[#9A3412] dark:text-[#FED7AA]">
                    Substituir leads atuais pelos exemplos iniciais?
                  </span>
                  <button
                    type="button"
                    onClick={() => setConfirmReset(false)}
                    className="cursor-pointer rounded border border-[#6a381f]/25 bg-[#ffffb3] px-2.5 py-1 font-semibold text-[#6a381f]"
                  >
                    Não
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      onResetDemo();
                      setConfirmReset(false);
                      onClose();
                    }}
                    className="cursor-pointer rounded bg-[#C2410C] px-2.5 py-1 font-semibold text-[#ffffb3]"
                  >
                    Sim, repor
                  </button>
                </div>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[#6a381f]/15 pt-3 dark:border-[#ffffb3]/15">
            <button
              type="button"
              onClick={() => {
                onClose();
                onLogout();
              }}
              className="inline-flex min-h-[44px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 px-3.5 text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
            >
              <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Terminar sessão{authUser ? ` (${authUser.identifier})` : ''}</span>
            </button>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] cursor-pointer rounded-lg border border-[#6a381f]/25 px-4 text-sm font-medium text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="min-h-[44px] cursor-pointer rounded-lg bg-[#6a381f] px-5 text-sm font-semibold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f] dark:hover:bg-[#f4f49e]"
              >
                Guardar definições
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  );
}
