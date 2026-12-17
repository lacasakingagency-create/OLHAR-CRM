import { createClient, SupabaseClient } from '@supabase/supabase-js';
import { AgentId } from '../../features/ai/types/ai';
import {
  AutonomousMissionRun,
  AutonomousMissionStep,
  CommChannelType,
  CommConversationStatus,
  CommLanguage,
  CommunicationAuditLog,
  CommunicationCall,
  CommunicationChannel,
  CommunicationConsent,
  CommunicationConversation,
  CommunicationHandoff,
  CommunicationMessage,
  CommunicationTemplate,
  CommunicationUsageRecord,
  ProductScope,
} from '../../features/communication/types/communication';
import type { CommunicationStore } from './communicationStore';

const UUID_REGEX =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isUuid(value: string): boolean {
  return UUID_REGEX.test(value);
}

function isSchemaMissing(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  return (
    err.code === '42P01' ||
    err.code === 'PGRST205' ||
    /does not exist|schema cache/i.test(err.message || '')
  );
}

export class SupabaseCommunicationRepository {
  private readonly client: SupabaseClient;

  constructor(client: SupabaseClient) {
    this.client = client;
  }

  static createForUserJwt(params: {
    supabaseUrl: string;
    supabaseAnonKey: string;
    userJwt: string;
  }): SupabaseCommunicationRepository {
    const client = createClient(params.supabaseUrl, params.supabaseAnonKey, {
      auth: { persistSession: false, autoRefreshToken: false },
      global: {
        headers: {
          Authorization: `Bearer ${params.userJwt}`,
        },
      },
    });
    return new SupabaseCommunicationRepository(client);
  }

  async hydrateStore(
    store: CommunicationStore,
    organizationId: string,
    productScope: ProductScope,
  ): Promise<boolean> {
    if (!isUuid(organizationId)) return false;

    const [
      channelsRes,
      consentsRes,
      templatesRes,
      convsRes,
      msgsRes,
      callsRes,
      handoffsRes,
      usageRes,
      logsRes,
      missionsRes,
    ] = await Promise.all([
      this.client
        .from('communication_channels')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('product_scope', productScope),
      this.client
        .from('communication_consents')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('product_scope', productScope),
      this.client
        .from('communication_templates')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('product_scope', productScope),
      this.client
        .from('communication_conversations')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('product_scope', productScope)
        .order('last_message_at', { ascending: false })
        .limit(100),
      this.client
        .from('communication_messages')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('product_scope', productScope)
        .order('created_at', { ascending: true })
        .limit(400),
      this.client
        .from('communication_calls')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('product_scope', productScope)
        .order('started_at', { ascending: false })
        .limit(100),
      this.client
        .from('communication_handoffs')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('product_scope', productScope)
        .order('created_at', { ascending: false })
        .limit(100),
      this.client
        .from('communication_usage')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('product_scope', productScope)
        .order('created_at', { ascending: false })
        .limit(200),
      this.client
        .from('communication_audit_logs')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('product_scope', productScope)
        .order('created_at', { ascending: false })
        .limit(200),
      this.client
        .from('autonomous_missions')
        .select('*')
        .eq('organization_id', organizationId)
        .eq('product_scope', productScope)
        .order('updated_at', { ascending: false })
        .limit(50),
    ]);

    if (isSchemaMissing(channelsRes.error) || isSchemaMissing(convsRes.error)) {
      return false;
    }

    for (const row of channelsRes.data || []) {
      store.upsertChannel({
        id: String(row.id),
        organizationId: String(row.organization_id),
        productScope: row.product_scope as ProductScope,
        channelType: row.channel_type as CommChannelType,
        provider: (row.provider as CommunicationChannel['provider']) || 'twilio',
        displayName: String(row.display_name || ''),
        phoneNumberE164: String(row.phone_number_e164 || ''),
        webhookUrl: row.webhook_url ? String(row.webhook_url) : undefined,
        isActive: Boolean(row.is_active),
        hasServerCredentials: Boolean((row.metadata as Record<string, unknown> | null)?.hasServerCredentials),
        updatedAt: row.updated_at ? new Date(String(row.updated_at)).getTime() : Date.now(),
      });
    }

    for (const row of consentsRes.data || []) {
      store.upsertConsent({
        id: String(row.id),
        organizationId: String(row.organization_id),
        productScope: row.product_scope as ProductScope,
        leadId: row.lead_id ? String(row.lead_id) : null,
        phoneE164: String(row.phone_e164),
        allowWhatsapp: Boolean(row.allow_whatsapp),
        allowCalls: Boolean(row.allow_calls),
        allowAutonomousOutreach: Boolean(row.allow_autonomous_outreach),
        optedOut: Boolean(row.opted_out),
        optOutReason: row.opt_out_reason ? String(row.opt_out_reason) : undefined,
        consentSource: String(row.consent_source || 'manual'),
        lastInboundWhatsappAt: row.last_inbound_whatsapp_at
          ? new Date(String(row.last_inbound_whatsapp_at)).getTime()
          : null,
        whatsappWindowExpiresAt: row.whatsapp_window_expires_at
          ? new Date(String(row.whatsapp_window_expires_at)).getTime()
          : null,
        createdAt: row.created_at ? new Date(String(row.created_at)).getTime() : Date.now(),
        updatedAt: row.updated_at ? new Date(String(row.updated_at)).getTime() : Date.now(),
      });
    }

    for (const row of templatesRes.data || []) {
      store.upsertTemplate({
        id: String(row.id),
        organizationId: String(row.organization_id),
        productScope: row.product_scope as ProductScope,
        name: String(row.name),
        category: (row.category as CommunicationTemplate['category']) || 'utility',
        language: String(row.language || 'pt_PT'),
        twilioContentSid: row.twilio_content_sid ? String(row.twilio_content_sid) : undefined,
        bodyTemplate: String(row.body_template || ''),
        variables: Array.isArray(row.variables) ? row.variables.map(String) : [],
        approvalStatus:
          (row.approval_status as CommunicationTemplate['approvalStatus']) || 'pending',
        createdAt: row.created_at ? new Date(String(row.created_at)).getTime() : Date.now(),
      });
    }

    for (const row of convsRes.data || []) {
      store.saveConversation({
        id: String(row.id),
        organizationId: String(row.organization_id),
        productScope: row.product_scope as ProductScope,
        channelType: row.channel_type as CommChannelType,
        leadId: row.lead_id ? String(row.lead_id) : null,
        contactName: String(row.contact_name || ''),
        contactPhoneE164: String(row.contact_phone_e164 || ''),
        status: (row.status as CommConversationStatus) || 'open',
        assignedType:
          (row.assigned_type as CommunicationConversation['assignedType']) || 'ai_agent',
        assignedAgentId: row.assigned_agent_id
          ? (String(row.assigned_agent_id) as AgentId)
          : null,
        assignedUserId: row.assigned_user_id ? String(row.assigned_user_id) : null,
        operationMode:
          (row.operation_mode as CommunicationConversation['operationMode']) || 'manual',
        unreadCount: Number(row.unread_count || 0),
        lastMessagePreview: String(row.last_message_preview || ''),
        lastInboundAt: row.last_inbound_at
          ? new Date(String(row.last_inbound_at)).getTime()
          : null,
        lastMessageAt: row.last_message_at
          ? new Date(String(row.last_message_at)).getTime()
          : Date.now(),
        createdAt: row.created_at ? new Date(String(row.created_at)).getTime() : Date.now(),
        updatedAt: row.updated_at ? new Date(String(row.updated_at)).getTime() : Date.now(),
      });
    }

    for (const row of msgsRes.data || []) {
      store.saveMessage({
        id: String(row.id),
        organizationId: String(row.organization_id),
        productScope: row.product_scope as ProductScope,
        conversationId: String(row.conversation_id),
        channelType: row.channel_type as CommChannelType,
        direction: row.direction as CommunicationMessage['direction'],
        senderType: row.sender_type as CommunicationMessage['senderType'],
        senderId: row.sender_id ? String(row.sender_id) : undefined,
        body: String(row.body || ''),
        mediaType: row.media_type ? String(row.media_type) : undefined,
        mediaUrl: row.media_url ? String(row.media_url) : undefined,
        templateId: row.template_id ? String(row.template_id) : undefined,
        externalMessageId: row.external_message_id
          ? String(row.external_message_id)
          : undefined,
        deliveryStatus: row.delivery_status as CommunicationMessage['deliveryStatus'],
        approvalStatus: row.approval_status as CommunicationMessage['approvalStatus'],
        estimatedCostUsd: Number(row.estimated_cost_usd || 0),
        metadata: (row.metadata as Record<string, unknown>) || {},
        createdAt: row.created_at ? new Date(String(row.created_at)).getTime() : Date.now(),
      });
    }

    for (const row of callsRes.data || []) {
      store.saveCall({
        id: String(row.id),
        organizationId: String(row.organization_id),
        productScope: row.product_scope as ProductScope,
        conversationId: row.conversation_id ? String(row.conversation_id) : null,
        leadId: row.lead_id ? String(row.lead_id) : null,
        agentId: row.agent_id ? (String(row.agent_id) as AgentId) : null,
        direction: row.direction as CommunicationCall['direction'],
        fromNumberE164: String(row.from_number_e164 || ''),
        toNumberE164: String(row.to_number_e164 || ''),
        externalCallSid: row.external_call_sid ? String(row.external_call_sid) : undefined,
        status: row.status as CommunicationCall['status'],
        language: (row.language as CommLanguage) || 'pt-PT',
        voiceProvider:
          (row.voice_provider as CommunicationCall['voiceProvider']) || 'openai_realtime',
        durationSeconds: Number(row.duration_seconds || 0),
        transcript: String(row.transcript || ''),
        summary: row.summary ? String(row.summary) : undefined,
        outcome: row.outcome ? String(row.outcome) : undefined,
        transferredToUserId: row.transferred_to_user_id
          ? String(row.transferred_to_user_id)
          : null,
        estimatedCostUsd: Number(row.estimated_cost_usd || 0),
        startedAt: row.started_at ? new Date(String(row.started_at)).getTime() : Date.now(),
        endedAt: row.ended_at ? new Date(String(row.ended_at)).getTime() : null,
      });
    }

    for (const row of handoffsRes.data || []) {
      store.saveHandoff({
        id: String(row.id),
        organizationId: String(row.organization_id),
        productScope: row.product_scope as ProductScope,
        conversationId: String(row.conversation_id),
        callId: row.call_id ? String(row.call_id) : null,
        fromAgentId: String(row.from_agent_id) as AgentId,
        toUserId: row.to_user_id ? String(row.to_user_id) : null,
        triggerReason: String(row.trigger_reason || ''),
        summary: String(row.summary || ''),
        contextSnapshot: (row.context_snapshot as Record<string, unknown>) || {},
        status: (row.status as CommunicationHandoff['status']) || 'pending',
        createdAt: row.created_at ? new Date(String(row.created_at)).getTime() : Date.now(),
        resolvedAt: row.resolved_at ? new Date(String(row.resolved_at)).getTime() : null,
      });
    }

    const existingUsage = new Set(
      store.listUsage(organizationId, productScope).map((u) => u.id),
    );
    for (const row of usageRes.data || []) {
      if (existingUsage.has(String(row.id))) continue;
      store.recordUsage({
        id: String(row.id),
        organizationId: String(row.organization_id),
        productScope: row.product_scope as ProductScope,
        usageDate: String(row.usage_date),
        agentId: row.agent_id ? (String(row.agent_id) as AgentId) : null,
        channelType: row.channel_type as CommunicationUsageRecord['channelType'],
        unitsCount: Number(row.units_count || 0),
        durationSeconds: Number(row.duration_seconds || 0),
        tokensIn: Number(row.tokens_in || 0),
        tokensOut: Number(row.tokens_out || 0),
        estimatedCostUsd: Number(row.estimated_cost_usd || 0),
        referenceId: row.reference_id ? String(row.reference_id) : undefined,
        createdAt: row.created_at ? new Date(String(row.created_at)).getTime() : Date.now(),
      });
    }

    const existingLogs = new Set(
      store.listAuditLogs(organizationId, productScope).map((l) => l.id),
    );
    for (const row of logsRes.data || []) {
      if (existingLogs.has(String(row.id))) continue;
      store.appendAuditLog({
        id: String(row.id),
        organizationId: String(row.organization_id),
        productScope: row.product_scope as ProductScope,
        actorType: row.actor_type as CommunicationAuditLog['actorType'],
        actorId: String(row.actor_id),
        agentId: row.agent_id ? (String(row.agent_id) as AgentId) : null,
        action: String(row.action),
        channelType: (row.channel_type as CommunicationAuditLog['channelType']) || 'crm',
        decision: row.decision as CommunicationAuditLog['decision'],
        reason: row.reason ? String(row.reason) : undefined,
        resourceType: String(row.resource_type),
        resourceId: row.resource_id ? String(row.resource_id) : undefined,
        metadata: (row.metadata as Record<string, unknown>) || {},
        createdAt: row.created_at ? new Date(String(row.created_at)).getTime() : Date.now(),
      });
    }

    for (const row of missionsRes.data || []) {
      const steps = Array.isArray(row.steps)
        ? (row.steps as AutonomousMissionStep[])
        : [];
      const meta = (row.metadata as Record<string, unknown> | undefined) || {};
      store.saveMission({
        id: String(row.id),
        organizationId: String(row.organization_id),
        productScope: row.product_scope as ProductScope,
        agentId: String(row.agent_id) as AgentId,
        requestedByUserId: row.created_by_user_id ? String(row.created_by_user_id) : '',
        objective: String(row.objective || ''),
        channel: (meta.channel as CommChannelType) || 'whatsapp',
        status: row.status as AutonomousMissionRun['status'],
        totalTargets: Number(meta.totalTargets ?? steps.length),
        processedTargets: Number(meta.processedTargets ?? steps.length),
        sentCount: Number(
          meta.sentCount ?? steps.filter((s) => s.status === 'sent').length,
        ),
        approvalRequiredCount: Number(
          meta.approvalRequiredCount ??
            steps.filter((s) => s.status === 'approval_required').length,
        ),
        blockedCount: Number(
          meta.blockedCount ?? steps.filter((s) => s.status === 'blocked').length,
        ),
        steps,
        reportSummary: String(row.title || meta.reportSummary || ''),
        startedAt: row.created_at ? new Date(String(row.created_at)).getTime() : Date.now(),
        updatedAt: row.updated_at ? new Date(String(row.updated_at)).getTime() : Date.now(),
        completedAt:
          typeof meta.completedAt === 'number' ? meta.completedAt : null,
      });
    }

    return true;
  }

  async syncSnapshotToDb(
    store: CommunicationStore,
    organizationId: string,
    productScope: ProductScope,
  ): Promise<void> {
    if (!isUuid(organizationId)) return;

    const channels = store.listChannels(organizationId, productScope);
    if (channels.length > 0) {
      await this.client.from('communication_channels').upsert(
        channels.map((c) => ({
          id: c.id,
          organization_id: c.organizationId,
          product_scope: c.productScope,
          channel_type: c.channelType,
          provider: c.provider,
          display_name: c.displayName,
          phone_number_e164: c.phoneNumberE164,
          webhook_url: c.webhookUrl || null,
          is_active: c.isActive,
          metadata: { hasServerCredentials: c.hasServerCredentials },
          updated_at: new Date(c.updatedAt).toISOString(),
        })),
        { onConflict: 'id' },
      );
    }

    const consents = store.listConsents(organizationId, productScope);
    if (consents.length > 0) {
      await this.client.from('communication_consents').upsert(
        consents.map((c) => ({
          id: c.id,
          organization_id: c.organizationId,
          product_scope: c.productScope,
          lead_id: c.leadId || null,
          phone_e164: c.phoneE164,
          allow_whatsapp: c.allowWhatsapp,
          allow_calls: c.allowCalls,
          allow_autonomous_outreach: c.allowAutonomousOutreach,
          opted_out: c.optedOut,
          opt_out_reason: c.optOutReason || null,
          consent_source: c.consentSource,
          last_inbound_whatsapp_at: c.lastInboundWhatsappAt
            ? new Date(c.lastInboundWhatsappAt).toISOString()
            : null,
          whatsapp_window_expires_at: c.whatsappWindowExpiresAt
            ? new Date(c.whatsappWindowExpiresAt).toISOString()
            : null,
          updated_at: new Date(c.updatedAt).toISOString(),
        })),
        { onConflict: 'id' },
      );
    }

    const templates = store.listTemplates(organizationId, productScope);
    if (templates.length > 0) {
      await this.client.from('communication_templates').upsert(
        templates.map((t) => ({
          id: t.id,
          organization_id: t.organizationId,
          product_scope: t.productScope,
          name: t.name,
          category: t.category,
          language: t.language,
          twilio_content_sid: t.twilioContentSid || null,
          body_template: t.bodyTemplate,
          variables: t.variables,
          approval_status: t.approvalStatus,
        })),
        { onConflict: 'id' },
      );
    }

    const convs = store.listConversations(organizationId, productScope);
    if (convs.length > 0) {
      await this.client.from('communication_conversations').upsert(
        convs.map((c) => ({
          id: c.id,
          organization_id: c.organizationId,
          product_scope: c.productScope,
          channel_type: c.channelType,
          lead_id: c.leadId || null,
          contact_name: c.contactName,
          contact_phone_e164: c.contactPhoneE164,
          status: c.status,
          assigned_type: c.assignedType,
          assigned_agent_id: c.assignedAgentId || null,
          assigned_user_id: c.assignedUserId || null,
          operation_mode: c.operationMode,
          unread_count: c.unreadCount,
          last_message_preview: c.lastMessagePreview,
          last_inbound_at: c.lastInboundAt
            ? new Date(c.lastInboundAt).toISOString()
            : null,
          last_message_at: new Date(c.lastMessageAt).toISOString(),
          updated_at: new Date(c.updatedAt).toISOString(),
        })),
        { onConflict: 'id' },
      );
    }

    const msgs = store.listMessages(organizationId, productScope);
    if (msgs.length > 0) {
      await this.client.from('communication_messages').upsert(
        msgs.map((m) => ({
          id: m.id,
          organization_id: m.organizationId,
          product_scope: m.productScope,
          conversation_id: m.conversationId,
          channel_type: m.channelType,
          direction: m.direction,
          sender_type: m.senderType,
          sender_id: m.senderId || null,
          body: m.body,
          media_type: m.mediaType || null,
          media_url: m.mediaUrl || null,
          template_id: m.templateId || null,
          external_message_id: m.externalMessageId || null,
          delivery_status: m.deliveryStatus,
          approval_status: m.approvalStatus,
          estimated_cost_usd: m.estimatedCostUsd,
          metadata: m.metadata || {},
          created_at: new Date(m.createdAt).toISOString(),
        })),
        { onConflict: 'id' },
      );
    }

    const calls = store.listCalls(organizationId, productScope);
    if (calls.length > 0) {
      await this.client.from('communication_calls').upsert(
        calls.map((c) => ({
          id: c.id,
          organization_id: c.organizationId,
          product_scope: c.productScope,
          conversation_id: c.conversationId || null,
          lead_id: c.leadId || null,
          agent_id: c.agentId || null,
          direction: c.direction,
          from_number_e164: c.fromNumberE164,
          to_number_e164: c.toNumberE164,
          external_call_sid: c.externalCallSid || null,
          status: c.status,
          language: c.language,
          voice_provider: c.voiceProvider,
          duration_seconds: c.durationSeconds,
          transcript: c.transcript,
          summary: c.summary || null,
          outcome: c.outcome || null,
          transferred_to_user_id: c.transferredToUserId || null,
          estimated_cost_usd: c.estimatedCostUsd,
          started_at: new Date(c.startedAt).toISOString(),
          ended_at: c.endedAt ? new Date(c.endedAt).toISOString() : null,
        })),
        { onConflict: 'id' },
      );
    }

    const handoffs = store.listHandoffs(organizationId, productScope);
    if (handoffs.length > 0) {
      await this.client.from('communication_handoffs').upsert(
        handoffs.map((h) => ({
          id: h.id,
          organization_id: h.organizationId,
          product_scope: h.productScope,
          conversation_id: h.conversationId,
          call_id: h.callId || null,
          from_agent_id: h.fromAgentId,
          to_user_id: h.toUserId || null,
          trigger_reason: h.triggerReason,
          summary: h.summary,
          context_snapshot: h.contextSnapshot || {},
          status: h.status,
          resolved_at: h.resolvedAt ? new Date(h.resolvedAt).toISOString() : null,
        })),
        { onConflict: 'id' },
      );
    }

    const usage = store.listUsage(organizationId, productScope);
    if (usage.length > 0) {
      await this.client.from('communication_usage').upsert(
        usage.map((u) => ({
          id: u.id,
          organization_id: u.organizationId,
          product_scope: u.productScope,
          usage_date: u.usageDate,
          agent_id: u.agentId || null,
          channel_type: u.channelType,
          units_count: u.unitsCount,
          duration_seconds: u.durationSeconds,
          tokens_in: u.tokensIn,
          tokens_out: u.tokensOut,
          estimated_cost_usd: u.estimatedCostUsd,
          reference_id: u.referenceId || null,
          created_at: new Date(u.createdAt).toISOString(),
        })),
        { onConflict: 'id' },
      );
    }

    const logs = store.listAuditLogs(organizationId, productScope);
    if (logs.length > 0) {
      await this.client.from('communication_audit_logs').upsert(
        logs.map((l) => ({
          id: l.id,
          organization_id: l.organizationId,
          product_scope: l.productScope,
          actor_type: l.actorType,
          actor_id: l.actorId,
          agent_id: l.agentId || null,
          action: l.action,
          channel_type: l.channelType,
          decision: l.decision,
          reason: l.reason || null,
          resource_type: l.resourceType,
          resource_id: l.resourceId || null,
          metadata: l.metadata || {},
          created_at: new Date(l.createdAt).toISOString(),
        })),
        { onConflict: 'id' },
      );
    }

    const missions = store.listMissions(organizationId, productScope);
    if (missions.length > 0) {
      await this.client.from('autonomous_missions').upsert(
        missions.map((m) => ({
          id: m.id,
          organization_id: m.organizationId,
          product_scope: m.productScope,
          agent_id: m.agentId,
          created_by_user_id: m.requestedByUserId || null,
          title: m.reportSummary || m.objective.slice(0, 120),
          objective: m.objective,
          status: m.status,
          steps: m.steps,
          created_at: new Date(m.startedAt).toISOString(),
          updated_at: new Date(m.updatedAt).toISOString(),
        })),
        { onConflict: 'id' },
      );
    }
  }
}
