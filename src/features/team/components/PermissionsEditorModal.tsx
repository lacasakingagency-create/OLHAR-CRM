import { useMemo, useState } from 'react';
import { BookmarkPlus, Check, RotateCcw, Shield, X } from 'lucide-react';
import {
  clonePermissionMatrix,
  DEFAULT_ROLE_MATRIX,
  DEFAULT_ROLE_SCOPES,
  getModuleActionLabel,
  hasPermission,
  RBAC_MODULES,
  ROLE_LABELS,
} from '../../rbac/rbacEngine';
import type {
  DataScope,
  EffectivePermissions,
  InvitableRoleCode,
  PermissionMatrix,
  PermissionTemplate,
  RbacAction,
  RbacModule,
  TeamMemberRecord,
} from '../../../types/rbac';
import { createPermissionTemplate, updateTeamMember } from '../services/teamClient';

interface PermissionsEditorModalProps {
  organizationId: string;
  member: TeamMemberRecord;
  actorPermissions: EffectivePermissions;
  templates: PermissionTemplate[];
  onClose: () => void;
  onSaved: (message: string) => void;
}

const SCOPE_LABELS: Record<DataScope, string> = {
  all: 'Toda a organização',
  team: 'Apenas a sua equipa / filial',
  own: 'Apenas os seus próprios registos',
};

export function PermissionsEditorModal({
  organizationId,
  member,
  actorPermissions,
  templates,
  onClose,
  onSaved,
}: PermissionsEditorModalProps) {
  const [matrix, setMatrix] = useState<PermissionMatrix>(() =>
    clonePermissionMatrix(member.permissions),
  );
  const [dataScope, setDataScope] = useState<DataScope>(member.dataScope);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [templateName, setTemplateName] = useState('');
  const [showSaveTemplate, setShowSaveTemplate] = useState(false);
  const [savingTemplate, setSavingTemplate] = useState(false);
  const [templateFeedback, setTemplateFeedback] = useState<string | null>(null);

  const actorCanGrant = useMemo(() => {
    return (mod: RbacModule, action: RbacAction) => {
      if (actorPermissions.isSuperAdmin || actorPermissions.role === 'owner') return true;
      return hasPermission(actorPermissions, mod, action);
    };
  }, [actorPermissions]);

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

  const applyTemplate = (tpl: PermissionTemplate) => {
    setMatrix(clonePermissionMatrix(tpl.permissions));
    setDataScope(tpl.dataScope);
    setTemplateFeedback(`Modelo "${tpl.name}" aplicado. Clique em Guardar para confirmar.`);
  };

  const resetToRoleDefaults = () => {
    const baseRole = (member.role === 'owner' ? 'admin' : member.role) as InvitableRoleCode;
    setMatrix(clonePermissionMatrix(DEFAULT_ROLE_MATRIX[baseRole]));
    setDataScope(DEFAULT_ROLE_SCOPES[baseRole]);
    setTemplateFeedback('Permissões repostas para o padrão da função.');
  };

  const handleSaveTemplate = async () => {
    if (!templateName.trim()) return;
    setSavingTemplate(true);
    setError(null);
    const res = await createPermissionTemplate({
      organizationId,
      name: templateName.trim(),
      description: `Criado a partir de ${member.displayName} (${ROLE_LABELS[member.role]})`,
      dataScope,
      permissions: matrix,
    });
    setSavingTemplate(false);
    if (!res.ok) {
      setError(res.error || 'Erro ao guardar modelo de permissões.');
      return;
    }
    setTemplateName('');
    setShowSaveTemplate(false);
    setTemplateFeedback('Modelo reutilizável guardado com sucesso.');
  };

  const handleSave = async () => {
    setSaving(true);
    setError(null);
    const res = await updateTeamMember(member.userId, {
      organizationId,
      dataScope,
      permissions: matrix,
    });
    setSaving(false);
    if (!res.ok) {
      setError(res.error || 'Não foi possível atualizar permissões.');
      return;
    }
    onSaved(`Permissões de ${member.displayName} atualizadas.`);
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center bg-black/50 p-3 sm:p-4 backdrop-blur-[2px]">
      <div className="flex max-h-[92vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl border border-[#6A381F]/20 bg-white shadow-2xl">
        {/* Header */}
        <div className="flex items-start justify-between gap-3 border-b border-[#6A381F]/15 bg-[#FFFFB3]/50 px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-[#6A381F]/70">
              <Shield className="h-3.5 w-3.5" />
              EQUIPA → UTILIZADORES → PERMISSÕES
            </div>
            <h3 className="mt-1 truncate text-lg font-bold text-[#6A381F]">
              {member.displayName}
            </h3>
            <p className="text-xs text-[#6A381F]/75">
              Função: <strong className="font-semibold">{member.customRoleName || ROLE_LABELS[member.role]}</strong>
              {member.email ? ` • ${member.email}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-[#6A381F]/70 hover:bg-[#6A381F]/10 hover:text-[#6A381F]"
            aria-label="Fechar"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 bg-stone-50 px-5 py-3">
          <div className="flex flex-wrap items-center gap-2">
            <label className="text-xs font-semibold text-stone-600">Âmbito de dados:</label>
            <select
              value={dataScope}
              onChange={(e) => setDataScope(e.target.value as DataScope)}
              className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-800 focus:border-[#6A381F] focus:outline-none"
            >
              {(['all', 'team', 'own'] as DataScope[]).map((sc) => (
                <option key={sc} value={sc}>
                  {SCOPE_LABELS[sc]}
                </option>
              ))}
            </select>
            {templates.length > 0 && (
              <select
                defaultValue=""
                onChange={(e) => {
                  const found = templates.find((t) => t.id === e.target.value);
                  if (found) applyTemplate(found);
                  e.target.value = '';
                }}
                className="rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-800 focus:border-[#6A381F] focus:outline-none"
              >
                <option value="">Aplicar modelo guardado…</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={resetToRoleDefaults}
              className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-2.5 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Repor padrão
            </button>
            <button
              type="button"
              onClick={() => setShowSaveTemplate((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[#6A381F]/30 bg-[#FFFFB3]/60 px-2.5 py-1.5 text-xs font-semibold text-[#6A381F] hover:bg-[#F4F49E]"
            >
              <BookmarkPlus className="h-3.5 w-3.5" />
              Guardar como modelo
            </button>
          </div>
        </div>

        {/* Save template inline form */}
        {showSaveTemplate && (
          <div className="flex flex-wrap items-center gap-2 border-b border-amber-200 bg-amber-50/70 px-5 py-2.5">
            <input
              type="text"
              value={templateName}
              onChange={(e) => setTemplateName(e.target.value)}
              placeholder="Nome do modelo reutilizável (ex: Comercial Sénior)"
              className="min-w-[220px] flex-1 rounded-lg border border-amber-300 bg-white px-3 py-1.5 text-xs focus:border-[#6A381F] focus:outline-none"
            />
            <button
              type="button"
              disabled={!templateName.trim() || savingTemplate}
              onClick={() => void handleSaveTemplate()}
              className="rounded-lg bg-[#6A381F] px-3 py-1.5 text-xs font-semibold text-[#FFFFB3] hover:opacity-90 disabled:opacity-50"
            >
              {savingTemplate ? 'A guardar…' : 'Confirmar modelo'}
            </button>
          </div>
        )}

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-4">
          {error && (
            <div className="mb-3 rounded-xl border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs font-medium text-red-700">
              {error}
            </div>
          )}
          {templateFeedback && (
            <div className="mb-3 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-medium text-emerald-700">
              {templateFeedback}
            </div>
          )}

          <div className="space-y-3">
            {RBAC_MODULES.map((mod) => (
              <div
                key={mod.id}
                className="rounded-xl border border-stone-200 bg-white p-3.5 transition hover:border-[#6A381F]/30"
              >
                <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h4 className="text-sm font-bold text-[#6A381F]">{mod.label}</h4>
                    <p className="text-[11px] text-stone-500">{mod.description}</p>
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  {mod.actions.map((action) => {
                    const checked = Boolean(matrix[mod.id]?.[action]);
                    const allowed = actorCanGrant(mod.id, action);
                    return (
                      <button
                        key={action}
                        type="button"
                        disabled={!allowed}
                        onClick={() => toggle(mod.id, action)}
                        title={
                          allowed
                            ? `${mod.label} — ${getModuleActionLabel(mod.id, action)}`
                            : 'Não pode conceder uma permissão que não possui.'
                        }
                        className={`inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                          checked
                            ? 'border-[#6A381F] bg-[#6A381F] text-[#FFFFB3]'
                            : 'border-stone-200 bg-stone-50 text-stone-700 hover:bg-stone-100'
                        } ${!allowed ? 'cursor-not-allowed opacity-45' : ''}`}
                      >
                        <span
                          className={`flex h-3.5 w-3.5 items-center justify-center rounded border ${
                            checked
                              ? 'border-[#FFFFB3]/60 bg-[#FFFFB3]/20'
                              : 'border-stone-300 bg-white'
                          }`}
                        >
                          {checked && <Check className="h-2.5 w-2.5" />}
                        </span>
                        {getModuleActionLabel(mod.id, action)}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-stone-200 bg-stone-50 px-5 py-3.5">
          <p className="text-[11px] text-stone-500">
            Todas as alterações são validadas no servidor e registadas na auditoria.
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
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="rounded-xl bg-[#6A381F] px-5 py-2 text-xs font-bold text-[#FFFFB3] shadow-sm hover:opacity-90 disabled:opacity-50"
            >
              {saving ? 'A guardar…' : 'Guardar permissões'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
