import { useState } from 'react';
import { Check, ShieldPlus, X } from 'lucide-react';
import {
  clonePermissionMatrix,
  DEFAULT_ROLE_MATRIX,
  DEFAULT_ROLE_SCOPES,
  getModuleActionLabel,
  hasPermission,
  INVITABLE_ROLES,
  RBAC_MODULES,
  ROLE_DESCRIPTIONS,
  ROLE_LABELS,
} from '../../rbac/rbacEngine';
import type {
  CustomRoleDefinition,
  DataScope,
  EffectivePermissions,
  InvitableRoleCode,
  PermissionMatrix,
  RbacAction,
  RbacModule,
} from '../../../types/rbac';
import { upsertCustomRole } from '../services/teamClient';

interface CustomRoleModalProps {
  organizationId: string;
  actorPermissions: EffectivePermissions;
  editingRole?: CustomRoleDefinition | null;
  onClose: () => void;
  onSaved: (message: string) => void;
}

export function CustomRoleModal({
  organizationId,
  actorPermissions,
  editingRole,
  onClose,
  onSaved,
}: CustomRoleModalProps) {
  const [name, setName] = useState(editingRole?.name || '');
  const [description, setDescription] = useState(editingRole?.description || '');
  const [baseRole, setBaseRole] = useState<InvitableRoleCode>(
    editingRole?.baseRole || 'commercial',
  );
  const [dataScope, setDataScope] = useState<DataScope>(
    editingRole?.dataScope || DEFAULT_ROLE_SCOPES.commercial,
  );
  const [matrix, setMatrix] = useState<PermissionMatrix>(() =>
    editingRole
      ? clonePermissionMatrix(editingRole.permissions)
      : clonePermissionMatrix(DEFAULT_ROLE_MATRIX.commercial),
  );
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const actorCanGrant = (mod: RbacModule, action: RbacAction) => {
    if (actorPermissions.isSuperAdmin || actorPermissions.role === 'owner') return true;
    return hasPermission(actorPermissions, mod, action);
  };

  const handleBaseRoleChange = (nextBase: InvitableRoleCode) => {
    setBaseRole(nextBase);
    if (!editingRole) {
      setDataScope(DEFAULT_ROLE_SCOPES[nextBase]);
      setMatrix(clonePermissionMatrix(DEFAULT_ROLE_MATRIX[nextBase]));
    }
  };

  const toggle = (mod: RbacModule, action: RbacAction) => {
    if (!actorCanGrant(mod, action)) return;
    setMatrix((prev) => ({
      ...prev,
      [mod]: {
        ...(prev[mod] || {}),
        [action]: !prev[mod]?.[action],
      },
    }));
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('Informe o nome da função.');
      return;
    }
    setSaving(true);
    setError(null);
    const res = await upsertCustomRole(editingRole?.id || null, {
      organizationId,
      name: name.trim(),
      description: description.trim(),
      baseRole,
      dataScope,
      permissions: matrix,
    });
    setSaving(false);
    if (!res.ok) {
      setError(res.error || 'Erro ao guardar função.');
      return;
    }
    onSaved(
      editingRole
        ? `Função "${name.trim()}" atualizada com sucesso.`
        : `Função "${name.trim()}" criada com sucesso.`,
    );
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-3 sm:p-4 backdrop-blur-[2px]">
      <form
        onSubmit={(e) => void handleSubmit(e)}
        className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#6A381F]/20 bg-white shadow-2xl"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#6A381F]/15 bg-[#FFFFB3]/50 px-5 py-4">
          <div>
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[#6A381F]/70">
              <ShieldPlus className="h-3.5 w-3.5" />
              FUNÇÕES PERSONALIZADAS DA ORGANIZAÇÃO
            </div>
            <h3 className="mt-1 text-lg font-bold text-[#6A381F]">
              {editingRole ? `Editar função: ${editingRole.name}` : '+ Adicionar função'}
            </h3>
            <p className="text-xs text-[#6A381F]/75">
              Defina o nome, a função base, o âmbito de dados e as permissões exatas por módulo.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#6A381F]/70 hover:bg-[#6A381F]/10"
            aria-label="Fechar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
          {error && (
            <div className="rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
              {error}
            </div>
          )}

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-semibold text-stone-700">
                Nome da função *
              </label>
              <input
                type="text"
                required
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ex: Coordenador Regional, Analista CRM"
                className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#6A381F] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-stone-700">
                Função base *
              </label>
              <select
                value={baseRole}
                onChange={(e) => handleBaseRoleChange(e.target.value as InvitableRoleCode)}
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm focus:border-[#6A381F] focus:outline-none"
              >
                {INVITABLE_ROLES.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r]}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[11px] text-stone-500">{ROLE_DESCRIPTIONS[baseRole]}</p>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="sm:col-span-2">
              <label className="mb-1 block text-xs font-semibold text-stone-700">
                Descrição
              </label>
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Objetivo e responsabilidades desta função"
                className="w-full rounded-xl border border-stone-300 px-3 py-2 text-sm focus:border-[#6A381F] focus:outline-none"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-semibold text-stone-700">
                Âmbito de dados
              </label>
              <select
                value={dataScope}
                onChange={(e) => setDataScope(e.target.value as DataScope)}
                className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm focus:border-[#6A381F] focus:outline-none"
              >
                <option value="all">Toda a organização</option>
                <option value="team">Equipa / Filial</option>
                <option value="own">Apenas próprios registos</option>
              </select>
            </div>
          </div>

          <div>
            <h4 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#6A381F]">
              Matriz de permissões
            </h4>
            <div className="space-y-2.5">
              {RBAC_MODULES.map((mod) => (
                <div key={mod.id} className="rounded-xl border border-stone-200 p-3">
                  <div className="mb-2 text-xs font-bold text-[#6A381F]">{mod.label}</div>
                  <div className="flex flex-wrap gap-1.5">
                    {mod.actions.map((action) => {
                      const checked = Boolean(matrix[mod.id]?.[action]);
                      const allowed = actorCanGrant(mod.id, action);
                      return (
                        <button
                          key={action}
                          type="button"
                          disabled={!allowed}
                          onClick={() => toggle(mod.id, action)}
                          className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[11px] font-medium transition ${
                            checked
                              ? 'border-[#6A381F] bg-[#6A381F] text-[#FFFFB3]'
                              : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
                          } ${!allowed ? 'cursor-not-allowed opacity-40' : ''}`}
                        >
                          {checked && <Check className="h-3 w-3" />}
                          {getModuleActionLabel(mod.id, action)}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-stone-200 bg-stone-50 px-5 py-3.5">
          <p className="text-[11px] text-stone-500">
            Super Admin nunca pode ser atribuído a partir de funções da organização.
          </p>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-stone-300 bg-white px-4 py-2 text-xs font-semibold text-stone-700 hover:bg-stone-100"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-xl bg-[#6A381F] px-5 py-2 text-xs font-bold text-[#FFFFB3] hover:opacity-90 disabled:opacity-50"
            >
              {saving ? 'A guardar…' : editingRole ? 'Guardar alterações' : 'Criar função'}
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
