import {
  isRealOrganizationUuid,
  isSupabaseConfigured,
  supabase,
} from '../../lib/supabase';

export interface KnowledgeDocument {
  id: string;
  organizationId: string;
  title: string;
  category: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  contentText: string;
  createdBy: string;
  createdAt: number;
  updatedAt: number;
}

export type KnowledgePersistenceMode = 'supabase' | 'local';

const LOCAL_PREFIX = 'abizmar_knowledge_docs_v1';

function getLocalKey(organizationId: string, userId: string): string {
  return `${LOCAL_PREFIX}:${organizationId || 'default'}:${userId || 'anon'}`;
}

function readLocal(orgId: string, userId: string): KnowledgeDocument[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(getLocalKey(orgId, userId));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as KnowledgeDocument[]) : [];
  } catch {
    return [];
  }
}

function writeLocal(orgId: string, userId: string, docs: KnowledgeDocument[]): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(getLocalKey(orgId, userId), JSON.stringify(docs));
  } catch {
    // ignore storage quota errors
  }
}

function isMissingTable(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    /abizmar_knowledge_documents|does not exist|schema cache/i.test(err.message || '')
  );
}

function rowToDoc(row: Record<string, unknown>): KnowledgeDocument {
  const created = row.created_at ? new Date(String(row.created_at)).getTime() : Date.now();
  const updated = row.updated_at ? new Date(String(row.updated_at)).getTime() : created;
  return {
    id: String(row.id),
    organizationId: String(row.organization_id),
    title: String(row.title || 'Documento'),
    category: String(row.category || 'Documento'),
    fileName: String(row.file_name || ''),
    mimeType: String(row.mime_type || 'text/plain'),
    sizeBytes: Number(row.size_bytes || 0),
    contentText: String(row.content_text || ''),
    createdBy: String(row.created_by || ''),
    createdAt: Number.isFinite(created) ? created : Date.now(),
    updatedAt: Number.isFinite(updated) ? updated : Date.now(),
  };
}

export async function loadKnowledgeDocuments(params: {
  organizationId: string;
  userId: string;
}): Promise<{ docs: KnowledgeDocument[]; mode: KnowledgePersistenceMode; warning?: string }> {
  if (!supabase || !isSupabaseConfigured || !isRealOrganizationUuid(params.organizationId)) {
    return {
      docs: readLocal(params.organizationId, params.userId),
      mode: 'local',
      warning: 'Documentos guardados localmente nesta sessão/organização.',
    };
  }

  try {
    const { data, error } = await supabase
      .from('abizmar_knowledge_documents')
      .select('*')
      .eq('organization_id', params.organizationId)
      .order('updated_at', { ascending: false });

    if (error) {
      if (isMissingTable(error)) {
        return {
          docs: readLocal(params.organizationId, params.userId),
          mode: 'local',
          warning:
            'Execute a migration 0013_knowledge_documents.sql no Supabase para partilhar documentos com toda a equipa.',
        };
      }
      return {
        docs: readLocal(params.organizationId, params.userId),
        mode: 'local',
        warning: `Fallback local temporário: ${error.message}`,
      };
    }

    const docs = (data || []).map((r) => rowToDoc(r as Record<string, unknown>));
    writeLocal(params.organizationId, params.userId, docs);
    return { docs, mode: 'supabase' };
  } catch {
    return {
      docs: readLocal(params.organizationId, params.userId),
      mode: 'local',
    };
  }
}

export async function saveKnowledgeDocument(params: {
  doc: KnowledgeDocument;
  userId: string;
  mode: KnowledgePersistenceMode;
  existingDocs: KnowledgeDocument[];
}): Promise<{ ok: boolean; doc: KnowledgeDocument; mode: KnowledgePersistenceMode; error?: string }> {
  const nextLocal = [
    params.doc,
    ...params.existingDocs.filter((d) => d.id !== params.doc.id),
  ];
  writeLocal(params.doc.organizationId, params.userId, nextLocal);

  if (
    params.mode !== 'supabase' ||
    !supabase ||
    !isSupabaseConfigured ||
    !isRealOrganizationUuid(params.doc.organizationId)
  ) {
    return { ok: true, doc: params.doc, mode: 'local' };
  }

  const { data, error } = await supabase
    .from('abizmar_knowledge_documents')
    .upsert(
      {
        id: params.doc.id,
        organization_id: params.doc.organizationId,
        title: params.doc.title,
        category: params.doc.category,
        file_name: params.doc.fileName,
        mime_type: params.doc.mimeType,
        size_bytes: params.doc.sizeBytes,
        content_text: params.doc.contentText,
        created_by: params.doc.createdBy || params.userId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'id' },
    )
    .select()
    .single();

  if (error) {
    if (isMissingTable(error)) {
      return { ok: true, doc: params.doc, mode: 'local' };
    }
    return { ok: false, doc: params.doc, mode: 'supabase', error: error.message };
  }

  return { ok: true, doc: rowToDoc(data as Record<string, unknown>), mode: 'supabase' };
}

export async function deleteKnowledgeDocument(params: {
  docId: string;
  organizationId: string;
  userId: string;
  mode: KnowledgePersistenceMode;
  existingDocs: KnowledgeDocument[];
}): Promise<{ ok: boolean; error?: string }> {
  writeLocal(
    params.organizationId,
    params.userId,
    params.existingDocs.filter((d) => d.id !== params.docId),
  );

  if (
    params.mode !== 'supabase' ||
    !supabase ||
    !isSupabaseConfigured ||
    !isRealOrganizationUuid(params.organizationId)
  ) {
    return { ok: true };
  }

  const { error } = await supabase
    .from('abizmar_knowledge_documents')
    .delete()
    .eq('id', params.docId)
    .eq('organization_id', params.organizationId);

  if (error && !isMissingTable(error)) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}
