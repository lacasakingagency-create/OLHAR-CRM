import { z } from 'zod';
import {
  redactSensitiveText,
  verifyServerRequestAuth,
} from '../auth/authMiddleware.js';
import type { ApiResponseShape, RouterRuntimeOptions } from '../ai/httpRouter.js';
import {
  AiProviderUnavailableError,
  resolveServerAiProvider,
} from '../providers/aiProvider.js';

const boardGenerateSchema = z.object({
  action: z.literal('generate_diagram'),
  organizationId: z.string().min(1),
  userId: z.string().min(1).optional(),
  prompt: z.string().trim().min(3, 'Descreva o que pretende criar no BOARD.').max(2000),
  orgName: z.string().max(160).optional(),
  currencySymbol: z.string().max(12).optional(),
  contextSummary: z.string().max(8000).optional(),
});

const elementOutSchema = z.object({
  id: z.string().min(1).max(80),
  type: z.enum([
    'sticky',
    'mindmap',
    'flowchart',
    'orgnode',
    'kanban',
    'table',
    'timeline',
    'goal',
    'text',
    'frame',
  ]),
  x: z.number().finite(),
  y: z.number().finite(),
  width: z.number().finite().min(100).max(1600),
  height: z.number().finite().min(60).max(1200),
  title: z.string().max(180),
  content: z.string().max(2000),
  color: z.string().max(40).default('#FFFFB3'),
  meta: z.record(z.string(), z.unknown()).optional(),
});

const connectorOutSchema = z.object({
  id: z.string().min(1).max(80).optional(),
  fromId: z.string().min(1).max(80),
  toId: z.string().min(1).max(80),
  label: z.string().max(80).optional(),
  style: z.enum(['bezier', 'straight', 'orthogonal']).optional(),
});

const diagramResponseSchema = z.object({
  boardTitle: z.string().max(120).optional(),
  summary: z.string().max(600).optional(),
  elements: z.array(elementOutSchema).min(1).max(40),
  connectors: z.array(connectorOutSchema).max(60).default([]),
});

function extractJsonBlock(raw: string): unknown {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const firstBrace = candidate.indexOf('{');
  const lastBrace = candidate.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace <= firstBrace) {
    throw new Error('A resposta do modelo não contém JSON estruturado válido.');
  }
  return JSON.parse(candidate.slice(firstBrace, lastBrace + 1));
}

export async function handlePostBoardAction(
  rawBody: unknown,
  options: RouterRuntimeOptions = {},
): Promise<ApiResponseShape> {
  const parsed = boardGenerateSchema.safeParse(rawBody);
  if (!parsed.success) {
    return {
      status: 400,
      body: {
        error: parsed.error.issues[0]?.message || 'Pedido inválido para o ABIZMAR BOARD.',
      },
    };
  }

  const input = parsed.data;
  const authResult = await verifyServerRequestAuth({
    headers: options.headers,
    requestedOrganizationId: input.organizationId,
    requestedUserId: input.userId,
    overrideMode: options.overrideAuthMode,
    jwtVerifier: options.jwtVerifier,
    repositoryFactory: options.repositoryFactory,
    fallbackTestRepo: options.fallbackTestRepo,
  });

  if (!authResult.ok) {
    return {
      status: authResult.status,
      body: { error: authResult.error, code: authResult.code },
    };
  }

  let provider;
  try {
    provider = resolveServerAiProvider(options.provider);
  } catch (err) {
    if (err instanceof AiProviderUnavailableError) {
      return {
        status: 503,
        body: {
          code: err.code,
          error:
            'Nenhum motor de IA externo está configurado no servidor. O BOARD pode gerar a estrutura diretamente com os dados reais da organização.',
        },
      };
    }
    throw err;
  }

  const systemPrompt = [
    'És o arquiteto visual do ABIZMAR BOARD (whiteboard empresarial estilo Miro integrado ao ABIZMAR CRM).',
    'Responde APENAS com JSON válido (sem texto extra) no formato:',
    '{"boardTitle":"...","summary":"...","elements":[...],"connectors":[...]}',
    'Tipos permitidos em elements[].type: "sticky", "mindmap", "flowchart", "orgnode", "kanban", "table", "timeline", "goal", "text", "frame".',
    'Cada elemento tem: id (único e curto), type, x, y, width, height, title, content, color (hex), meta (opcional).',
    'Cores recomendadas: "#FFFFB3" (creme), "#FDE68A" (âmbar), "#FED7AA" (pêssego), "#BBF7D0" (menta), "#BAE6FD" (azul), "#F5EFE6" (areia), "#6A381F" (abizmar).',
    'Para type="kanban", inclui meta.columns: [{id,title,color,cards:[{id,title,assignee?,tag?}]}], width >= 920, height >= 460.',
    'Para type="table", inclui meta.headers: string[], meta.rows: string[][], width >= 620, height >= 280.',
    'Para type="timeline", inclui meta.milestones: [{id,title,owner,startPct,durationPct,progress,color}], width >= 720, height >= 290.',
    'Para type="flowchart", inclui meta.shape ("pill"|"rect"|"diamond"|"rounded"|"parallelogram").',
    'Para type="orgnode", inclui meta.role, meta.person, meta.department.',
    'Para type="goal", inclui meta.targetAmount (number), meta.currencyCode ("AOA"|"EUR"|"USD"|"BRL"), meta.goalKind ("financial"|"commercial"), meta.periodicity ("monthly"|"quarterly"|"annual").',
    'Posiciona os elementos de forma espaçada e legível SEM sobreposição (ex.: espaçamento mínimo de 60px).',
    'Usa português profissional e aproveita os dados reais da organização fornecidos no contexto.',
    'Nunca inventes números financeiros falsos; quando não existir valor no contexto, indica "A definir".',
  ].join('\n');

  try {
    const out = await provider.generate({
      agentId: 'olhar-orchestrator',
      agentName: 'ABIZMAR BRAIN',
      model: 'gpt-4o-mini',
      systemPrompt,
      userMessage: `Pedido do utilizador para o ABIZMAR BOARD:\n${input.prompt}\n\nOrganização: ${input.orgName || 'ABIZMAR'}\nMoeda: ${input.currencySymbol || 'Kz'}`,
      contextSummary: input.contextSummary || '',
      conversationHistory: [],
      maxTokens: 2000,
      timeoutMs: 25_000,
      signal: options.signal,
    });

    const parsedJson = extractJsonBlock(out.content);
    const validated = diagramResponseSchema.safeParse(parsedJson);
    if (!validated.success) {
      return {
        status: 502,
        body: {
          error:
            'O motor de IA devolveu uma estrutura visual incompleta. Tente reformular ou usar os modelos inteligentes.',
        },
      };
    }

    const now = Date.now();
    const elementIds = new Set(validated.data.elements.map((e) => e.id));
    const safeConnectors = validated.data.connectors
      .filter((c) => elementIds.has(c.fromId) && elementIds.has(c.toId) && c.fromId !== c.toId)
      .map((c, idx) => ({
        id: c.id || `conn-ai-${now}-${idx}`,
        fromId: c.fromId,
        toId: c.toId,
        label: c.label || undefined,
        style: c.style || 'bezier',
        arrowEnd: true,
        color: '#6A381F',
        updatedAt: now,
      }));

    const safeElements = validated.data.elements.map((el, idx) => ({
      ...el,
      zIndex: el.type === 'frame' ? 0 : idx + 1,
      textColor: el.color.toUpperCase() === '#6A381F' ? '#FFFFB3' : '#2D1A0E',
      updatedAt: now,
      updatedBy: authResult.context.authenticatedUserId,
    }));

    return {
      status: 200,
      body: {
        ok: true,
        source: 'ai',
        providerOrigin: out.providerOrigin,
        boardTitle: validated.data.boardTitle || input.prompt.slice(0, 64),
        summary: validated.data.summary || 'Estrutura visual gerada pelo ABIZMAR BRAIN.',
        elements: safeElements,
        connectors: safeConnectors,
      },
    };
  } catch (err) {
    const rawMsg = err instanceof Error ? err.message : 'Falha ao gerar estrutura no BOARD.';
    return {
      status: 502,
      body: {
        error: redactSensitiveText(rawMsg),
      },
    };
  }
}
