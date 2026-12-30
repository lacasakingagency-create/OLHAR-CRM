import type { GoogleGenAI } from '@google/genai';
import type OpenAI from 'openai';
import {
  AgentId,
  AiLanguage,
  ChatAttachment,
  ProviderOrigin,
} from '../../features/ai/types/ai.js';
import { redactSensitiveText } from '../auth/authMiddleware.js';

export const ALLOWED_OPENAI_MODELS = [
  'gpt-4o-mini',
  'gpt-4o',
  'gpt-4.1-mini',
] as const;

export const GEMINI_TEXT_MODEL = 'gemini-4-hydrogen';
export const GEMINI_FAST_FALLBACK_MODEL = 'gemini-3.5-flash-lite';
export const GEMINI_TRANSCRIBE_MODEL = 'gemini-3.5-transcribe';
export const GEMINI_TTS_MODEL = 'gemini-3.8-flash-lite-tts';
export const CLAUDE_DEFAULT_MODEL = 'claude-sonnet-4-20250514';

export const HARD_MAX_TOKENS_PER_REQUEST = 2000;

export class OpenAiProviderUnavailableError extends Error {
  readonly code = 'OPENAI_NOT_CONFIGURED';

  constructor(
    message = 'Provider OpenAI real indisponível: configure OPENAI_API_KEY exclusivamente no servidor.',
  ) {
    super(message);
  }
}

export class AiProviderUnavailableError extends Error {
  readonly code = 'AI_PROVIDER_NOT_CONFIGURED';

  constructor(
    message = 'Nenhum motor de IA em tempo real está configurado no servidor (defina GEMINI_API_KEY, OPENAI_API_KEY ou ANTHROPIC_API_KEY).',
  ) {
    super(message);
  }
}

export function normalizeAllowedModel(model: string): string {
  return (ALLOWED_OPENAI_MODELS as readonly string[]).includes(model)
    ? model
    : 'gpt-4o-mini';
}

export function estimateOpenAiCostUsd(
  model: string,
  tokensIn: number,
  tokensOut: number,
): number {
  const isMini = model.includes('mini');
  const inRatePerMillion = isMini ? 0.15 : 2.5;
  const outRatePerMillion = isMini ? 0.6 : 10.0;
  const usd =
    (tokensIn * inRatePerMillion + tokensOut * outRatePerMillion) / 1_000_000;
  return Number(usd.toFixed(6));
}

export interface ProviderGenerationInput {
  agentId: AgentId;
  agentName: string;
  model: string;
  systemPrompt: string;
  userMessage: string;
  contextSummary: string;
  conversationHistory: { role: 'user' | 'assistant'; content: string }[];
  maxTokens: number;
  timeoutMs: number;
  signal?: AbortSignal;
  attachments?: ChatAttachment[];
  /** Handler usado apenas quando um teste unitário passa DeterministicTestProvider explicitamente */
  deterministicBuilder?: () => string;
}

function parseDataUrl(dataUrl: string): { mimeType: string; base64: string } | null {
  const match = /^data:([^;,]+);base64,(.+)$/i.exec(dataUrl);
  if (!match) return null;
  return { mimeType: match[1].trim(), base64: match[2].trim() };
}

function buildAttachmentTextContext(attachments?: ChatAttachment[]): string {
  if (!attachments || attachments.length === 0) return '';
  const blocks = attachments.map((att, idx) => {
    const sizeKb = Math.max(1, Math.round(att.sizeBytes / 1024));
    if (att.textContent && att.textContent.trim().length > 0) {
      return `[Anexo ${idx + 1}: ${att.name} (${att.mimeType}, ~${sizeKb} KB)]\n${att.textContent.slice(0, 12000)}`;
    }
    return `[Anexo ${idx + 1}: ${att.name} (${att.kind === 'image' ? 'imagem' : 'ficheiro'}, ${att.mimeType}, ~${sizeKb} KB)]`;
  });
  return `\n\n=== ANEXOS ENVIADOS PELO UTILIZADOR ===\n${blocks.join('\n\n')}`;
}

export interface ProviderGenerationOutput {
  content: string;
  providerOrigin: ProviderOrigin;
  model: string;
  tokensIn: number;
  tokensOut: number;
  estimatedCostUsd: number;
}

export interface AiModelProvider {
  readonly origin: ProviderOrigin;
  generate(input: ProviderGenerationInput): Promise<ProviderGenerationOutput>;
}

let cachedGeminiKey = '';
let sharedGeminiClient: GoogleGenAI | null = null;
let sharedAudioGeminiClient: GoogleGenAI | null = null;

async function getGeminiClients(apiKey: string): Promise<{
  ai: GoogleGenAI;
  audioAi: GoogleGenAI;
}> {
  if (!sharedGeminiClient || !sharedAudioGeminiClient || cachedGeminiKey !== apiKey) {
    const { GoogleGenAI } = await import('@google/genai');
    cachedGeminiKey = apiKey;
    sharedGeminiClient = new GoogleGenAI({
      apiKey,
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
    sharedAudioGeminiClient = new GoogleGenAI({
      apiKey,
      apiVersion: 'v1beta',
      httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
    });
  }
  return { ai: sharedGeminiClient, audioAi: sharedAudioGeminiClient };
}

export class GeminiServerProvider implements AiModelProvider {
  readonly origin = 'gemini' as const;
  private readonly apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async generate(input: ProviderGenerationInput): Promise<ProviderGenerationOutput> {
    if (input.signal?.aborted) {
      throw new Error('Execução cancelada pelo utilizador.');
    }

    const { ai } = await getGeminiClients(this.apiKey);

    const historyBlock =
      input.conversationHistory.length > 0
        ? `\n\nHistórico recente desta conversa:\n${input.conversationHistory
            .slice(-8)
            .map((m) => `${m.role === 'user' ? 'Utilizador' : 'Assistente'}: ${m.content}`)
            .join('\n')}`
        : '';

    const systemInstruction = [
      input.systemPrompt,
      'Diretrizes obrigatórias:',
      '- Responde sempre com base nos dados reais fornecidos no contexto abaixo da plataforma Abizmar e da base de dados.',
      '- Nunca inventes leads, valores, datas, métricas de campanhas ou registos inexistentes.',
      '- Quando faltarem dados ou registos (ex.: despesas ou campanhas externas), informa claramente o que existe e o que está em falta.',
      '- Sê direto, prático e claro, estruturando com tópicos objetivos quando ajudar.',
      '',
      '=== CONTEXTO EM TEMPO REAL DA PLATAFORMA ABIZMAR E BASE DE DADOS ===',
      input.contextSummary,
      historyBlock,
    ]
      .filter(Boolean)
      .join('\n');

    const runAttempt = async (
      model: string,
      attemptTimeoutMs: number,
    ): Promise<ProviderGenerationOutput> => {
      if (input.signal?.aborted) {
        throw new Error('Execução cancelada pelo utilizador.');
      }

      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), attemptTimeoutMs);
      const onExternalAbort = () => controller.abort();
      if (input.signal) {
        if (input.signal.aborted) controller.abort();
        else input.signal.addEventListener('abort', onExternalAbort, { once: true });
      }

      try {
        const abortPromise = new Promise<never>((_, reject) => {
          controller.signal.addEventListener(
            'abort',
            () => reject(new Error('Execução interrompida por timeout ou cancelamento.')),
            { once: true },
          );
        });

        const attachmentContext = buildAttachmentTextContext(input.attachments);
        const promptText = `${input.userMessage}${attachmentContext}`;
        const mediaParts: Array<
          | { type: 'text'; text: string }
          | { type: 'image'; data: string; mime_type: string }
          | { type: 'document'; data: string; mime_type: string }
        > = [];

        if (input.attachments && input.attachments.length > 0) {
          for (const att of input.attachments) {
            if (!att.dataUrl) continue;
            const parsed = parseDataUrl(att.dataUrl);
            if (!parsed) continue;
            if (att.kind === 'image' && parsed.mimeType.startsWith('image/')) {
              mediaParts.push({
                type: 'image',
                data: parsed.base64,
                mime_type: parsed.mimeType,
              });
            } else if (
              parsed.mimeType === 'application/pdf' ||
              parsed.mimeType === 'text/csv'
            ) {
              mediaParts.push({
                type: 'document',
                data: parsed.base64,
                mime_type: parsed.mimeType,
              });
            }
          }
        }

        const interactionInput =
          mediaParts.length > 0
            ? [{ type: 'text' as const, text: promptText }, ...mediaParts]
            : promptText;

        const interactionPromise = ai.interactions.create({
          model,
          input: interactionInput,
          system_instruction: systemInstruction,
          generation_config: { thinking_level: 'low' },
          store: false,
        });

        const interaction = await Promise.race([interactionPromise, abortPromise]);
        const content =
          interaction.output_text?.trim() ||
          'Sem conteúdo devolvido pelo modelo Gemini.';

        const tokensIn = Math.ceil(
          (systemInstruction.length + promptText.length) / 4,
        );
        const tokensOut = Math.ceil(content.length / 4);

        return {
          content,
          providerOrigin: 'gemini',
          model,
          tokensIn,
          tokensOut,
          estimatedCostUsd: 0,
        };
      } finally {
        clearTimeout(timer);
        if (input.signal) {
          input.signal.removeEventListener('abort', onExternalAbort);
        }
      }
    };

    try {
      return await runAttempt(GEMINI_TEXT_MODEL, 12_000);
    } catch (primaryErr) {
      if (input.signal?.aborted) {
        throw new Error('Execução cancelada pelo utilizador.');
      }
      const msg =
        primaryErr instanceof Error ? primaryErr.message : String(primaryErr);
      const isTransient =
        /503|429|high demand|timeout|temporar|overloaded|resource_exhausted/i.test(
          msg,
        );
      if (!isTransient) {
        throw new Error(`Falha do motor Gemini: ${redactSensitiveText(msg)}`);
      }
      try {
        return await runAttempt(
          GEMINI_FAST_FALLBACK_MODEL,
          Math.max(input.timeoutMs, 20_000),
        );
      } catch (fallbackErr) {
        if (input.signal?.aborted) {
          throw new Error('Execução cancelada pelo utilizador.');
        }
        const fbMsg =
          fallbackErr instanceof Error
            ? fallbackErr.message
            : 'Erro desconhecido ao contactar Gemini.';
        throw new Error(`Falha do motor Gemini: ${redactSensitiveText(fbMsg)}`);
      }
    }
  }
}

export class OpenAiServerProvider implements AiModelProvider {
  readonly origin = 'openai' as const;
  private readonly apiKey: string;
  private client: OpenAI | null = null;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  private async getClient(): Promise<OpenAI> {
    if (!this.client) {
      const { default: OpenAI } = await import('openai');
      this.client = new OpenAI({ apiKey: this.apiKey });
    }
    return this.client;
  }

  async generate(input: ProviderGenerationInput): Promise<ProviderGenerationOutput> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), input.timeoutMs);

    const onExternalAbort = () => controller.abort();
    if (input.signal) {
      if (input.signal.aborted) controller.abort();
      else input.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    const safeModel = normalizeAllowedModel(input.model);
    const safeMaxTokens = Math.max(
      64,
      Math.min(input.maxTokens, HARD_MAX_TOKENS_PER_REQUEST),
    );

    try {
      const client = await this.getClient();
      const attachmentContext = buildAttachmentTextContext(input.attachments);
      const promptText = `${input.userMessage}${attachmentContext}`;
      const imageAttachments = (input.attachments || []).filter(
        (att) =>
          att.kind === 'image' &&
          typeof att.dataUrl === 'string' &&
          att.dataUrl.startsWith('data:image/'),
      );

      const userContent:
        | string
        | Array<
            | { type: 'text'; text: string }
            | { type: 'image_url'; image_url: { url: string } }
          > =
        imageAttachments.length > 0
          ? [
              { type: 'text', text: promptText },
              ...imageAttachments.map((img) => ({
                type: 'image_url' as const,
                image_url: { url: img.dataUrl as string },
              })),
            ]
          : promptText;

      const response = await client.chat.completions.create(
        {
          model: safeModel,
          max_tokens: safeMaxTokens,
          temperature: 0.3,
          messages: [
            {
              role: 'system',
              content: `${input.systemPrompt}\n\nContexto em tempo real da plataforma Abizmar e base de dados:\n${input.contextSummary}`,
            },
            ...input.conversationHistory.slice(-8),
            {
              role: 'user',
              content: userContent,
            },
          ],
        },
        { signal: controller.signal },
      );

      const content =
        response.choices[0]?.message?.content?.trim() ||
        'Sem conteúdo devolvido pelo modelo.';
      const tokensIn = response.usage?.prompt_tokens ?? 0;
      const tokensOut = response.usage?.completion_tokens ?? 0;
      const usedModel = response.model || safeModel;

      return {
        content,
        providerOrigin: 'openai',
        model: usedModel,
        tokensIn,
        tokensOut,
        estimatedCostUsd: estimateOpenAiCostUsd(usedModel, tokensIn, tokensOut),
      };
    } catch (err) {
      if (controller.signal.aborted) {
        throw new Error('Execução interrompida por timeout ou cancelamento.');
      }
      const rawMessage =
        err instanceof Error ? err.message : 'Erro desconhecido ao contactar OpenAI.';
      throw new Error(`Falha do provedor OpenAI: ${redactSensitiveText(rawMessage)}`);
    } finally {
      clearTimeout(timer);
      if (input.signal) {
        input.signal.removeEventListener('abort', onExternalAbort);
      }
    }
  }
}

export function estimateClaudeCostUsd(
  tokensIn: number,
  tokensOut: number,
): number {
  const usd = (tokensIn * 3.0 + tokensOut * 15.0) / 1_000_000;
  return Number(usd.toFixed(6));
}

export class ClaudeServerProvider implements AiModelProvider {
  readonly origin = 'claude' as const;
  private readonly apiKey: string;
  private readonly modelName: string;

  constructor(apiKey: string, modelName?: string) {
    this.apiKey = apiKey;
    this.modelName =
      modelName?.trim() ||
      process.env.ANTHROPIC_MODEL?.trim() ||
      CLAUDE_DEFAULT_MODEL;
  }

  async generate(input: ProviderGenerationInput): Promise<ProviderGenerationOutput> {
    if (input.signal?.aborted) {
      throw new Error('Execução cancelada pelo utilizador.');
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), input.timeoutMs);
    const onExternalAbort = () => controller.abort();
    if (input.signal) {
      if (input.signal.aborted) controller.abort();
      else input.signal.addEventListener('abort', onExternalAbort, { once: true });
    }

    try {
      const attachmentContext = buildAttachmentTextContext(input.attachments);
      const userContentParts: Array<Record<string, unknown>> = [
        { type: 'text', text: `${input.userMessage}${attachmentContext}` },
      ];

      if (input.attachments && input.attachments.length > 0) {
        for (const att of input.attachments) {
          if (!att.dataUrl) continue;
          const parsed = parseDataUrl(att.dataUrl);
          if (!parsed) continue;
          if (att.kind === 'image' && parsed.mimeType.startsWith('image/')) {
            userContentParts.push({
              type: 'image',
              source: {
                type: 'base64',
                media_type: parsed.mimeType,
                data: parsed.base64,
              },
            });
          } else if (parsed.mimeType === 'application/pdf') {
            userContentParts.push({
              type: 'document',
              source: {
                type: 'base64',
                media_type: 'application/pdf',
                data: parsed.base64,
              },
            });
          }
        }
      }

      const systemPrompt = `${input.systemPrompt}\n\nContexto em tempo real da plataforma Abizmar e base de dados:\n${input.contextSummary}`;
      const historyMessages = input.conversationHistory.slice(-8).map((m) => ({
        role: m.role,
        content: m.content,
      }));

      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': this.apiKey,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model: this.modelName,
          max_tokens: Math.min(input.maxTokens, HARD_MAX_TOKENS_PER_REQUEST),
          system: systemPrompt,
          messages: [
            ...historyMessages,
            {
              role: 'user',
              content:
                userContentParts.length === 1
                  ? `${input.userMessage}${attachmentContext}`
                  : userContentParts,
            },
          ],
        }),
        signal: controller.signal,
      });

      if (!response.ok) {
        const errBody = await response.text();
        throw new Error(
          `HTTP ${response.status}: ${redactSensitiveText(errBody.slice(0, 300))}`,
        );
      }

      const data = (await response.json()) as {
        model?: string;
        content?: Array<{ type: string; text?: string }>;
        usage?: { input_tokens?: number; output_tokens?: number };
      };

      const content =
        data.content
          ?.filter((b) => b.type === 'text' && typeof b.text === 'string')
          .map((b) => b.text)
          .join('\n')
          .trim() || 'Sem conteúdo devolvido pelo modelo Claude.';
      const tokensIn = data.usage?.input_tokens ?? 0;
      const tokensOut = data.usage?.output_tokens ?? 0;
      const usedModel = data.model || this.modelName;

      return {
        content,
        providerOrigin: 'claude',
        model: usedModel,
        tokensIn,
        tokensOut,
        estimatedCostUsd: estimateClaudeCostUsd(tokensIn, tokensOut),
      };
    } catch (err) {
      if (controller.signal.aborted) {
        throw new Error('Execução interrompida por timeout ou cancelamento.');
      }
      const rawMessage =
        err instanceof Error ? err.message : 'Erro desconhecido ao contactar Claude.';
      throw new Error(`Falha do provedor Claude: ${redactSensitiveText(rawMessage)}`);
    } finally {
      clearTimeout(timer);
      if (input.signal) {
        input.signal.removeEventListener('abort', onExternalAbort);
      }
    }
  }
}

export class DeterministicTestProvider implements AiModelProvider {
  readonly origin = 'test-deterministic' as const;

  async generate(input: ProviderGenerationInput): Promise<ProviderGenerationOutput> {
    if (input.signal?.aborted) {
      throw new Error('Execução cancelada pelo utilizador.');
    }

    const content = input.deterministicBuilder
      ? input.deterministicBuilder()
      : `Resposta de ${input.agentName} para: "${input.userMessage}"`;

    return {
      content,
      providerOrigin: 'test-deterministic',
      model: `${normalizeAllowedModel(input.model)} (deterministic)`,
      tokensIn: Math.ceil((input.systemPrompt.length + input.userMessage.length) / 4),
      tokensOut: Math.ceil(content.length / 4),
      estimatedCostUsd: 0,
    };
  }
}

export function isOpenAiConfiguredServer(): boolean {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== 'MY_OPENAI_API_KEY');
}

export function isGeminiConfiguredServer(): boolean {
  const apiKey = process.env.GEMINI_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== 'MY_GEMINI_API_KEY');
}

export function isClaudeConfiguredServer(): boolean {
  const apiKey = process.env.ANTHROPIC_API_KEY?.trim();
  return Boolean(apiKey && apiKey !== 'MY_ANTHROPIC_API_KEY');
}

export function getActiveServerProviderInfo(): {
  configured: boolean;
  origin: ProviderOrigin | 'unavailable';
} {
  if (isOpenAiConfiguredServer()) {
    return { configured: true, origin: 'openai' };
  }
  if (isGeminiConfiguredServer()) {
    return { configured: true, origin: 'gemini' };
  }
  if (isClaudeConfiguredServer()) {
    return { configured: true, origin: 'claude' };
  }
  return { configured: false, origin: 'unavailable' };
}

export function resolveServerAiProvider(
  overrideProvider?: AiModelProvider,
  options?: { requireRealOpenAi?: boolean },
): AiModelProvider {
  if (overrideProvider) return overrideProvider;

  if (options?.requireRealOpenAi) {
    const openAiKey = process.env.OPENAI_API_KEY?.trim();
    if (openAiKey && openAiKey !== 'MY_OPENAI_API_KEY') {
      return new OpenAiServerProvider(openAiKey);
    }
    throw new OpenAiProviderUnavailableError();
  }

  if (process.env.OLHAR_AI_DETERMINISTIC_TEST === 'true') {
    return new DeterministicTestProvider();
  }

  const openAiKey = process.env.OPENAI_API_KEY?.trim();
  if (openAiKey && openAiKey !== 'MY_OPENAI_API_KEY') {
    return new OpenAiServerProvider(openAiKey);
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey && geminiKey !== 'MY_GEMINI_API_KEY') {
    return new GeminiServerProvider(geminiKey);
  }

  const anthropicKey = process.env.ANTHROPIC_API_KEY?.trim();
  if (anthropicKey && anthropicKey !== 'MY_ANTHROPIC_API_KEY') {
    return new ClaudeServerProvider(anthropicKey);
  }

  throw new AiProviderUnavailableError();
}

export async function transcribeAudioServer(params: {
  audioBuffer: Buffer;
  mimeType: string;
  language?: string;
}): Promise<{ text: string; model: string; providerOrigin: 'openai' | 'gemini' }> {
  const openAiKey = process.env.OPENAI_API_KEY?.trim();
  if (openAiKey && openAiKey !== 'MY_OPENAI_API_KEY') {
    const ext = params.mimeType.includes('mp4')
      ? 'mp4'
      : params.mimeType.includes('ogg')
        ? 'ogg'
        : params.mimeType.includes('wav')
          ? 'wav'
          : 'webm';

    const { default: OpenAI } = await import('openai');
    const client = new OpenAI({ apiKey: openAiKey });
    const file = await OpenAI.toFile(params.audioBuffer, `voice.${ext}`, {
      type: params.mimeType,
    });

    const model = 'gpt-4o-mini-transcribe';
    const result = await client.audio.transcriptions.create({
      file,
      model,
      language: params.language || 'pt',
    });

    return {
      text: result.text?.trim() || '',
      model,
      providerOrigin: 'openai',
    };
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey && geminiKey !== 'MY_GEMINI_API_KEY') {
    const { audioAi } = await getGeminiClients(geminiKey);
    const cleanMime = params.mimeType.split(';')[0].trim() || 'audio/webm';
    const interaction = await audioAi.interactions.create({
      model: GEMINI_TRANSCRIBE_MODEL,
      input: [
        {
          type: 'audio',
          data: params.audioBuffer.toString('base64'),
          mime_type: cleanMime,
        },
        {
          type: 'text',
          text: `Transcribe this audio accurately in language "${params.language || 'pt'}". Return only the spoken text.`,
        },
      ],
      store: false,
    });

    return {
      text: interaction.output_text?.trim() || '',
      model: GEMINI_TRANSCRIBE_MODEL,
      providerOrigin: 'gemini',
    };
  }

  throw new AiProviderUnavailableError(
    'Nenhum serviço de transcrição configurado no servidor (defina GEMINI_API_KEY ou OPENAI_API_KEY).',
  );
}

export async function synthesizeSpeechServer(params: {
  text: string;
  voice?: 'alloy' | 'echo' | 'fable' | 'onyx' | 'nova' | 'shimmer';
  language?: AiLanguage;
}): Promise<{
  audioBase64: string;
  mimeType: string;
  model: string;
  providerOrigin: 'openai' | 'gemini';
}> {
  const openAiKey = process.env.OPENAI_API_KEY?.trim();
  if (openAiKey && openAiKey !== 'MY_OPENAI_API_KEY') {
    const { default: OpenAI } = await import('openai');
    const client = new OpenAI({ apiKey: openAiKey });
    const model = 'gpt-4o-mini-tts';
    const response = await client.audio.speech.create({
      model,
      voice: params.voice || 'nova',
      input: params.text.slice(0, 3500),
      response_format: 'mp3',
    });

    const arrayBuffer = await response.arrayBuffer();
    return {
      audioBase64: Buffer.from(arrayBuffer).toString('base64'),
      mimeType: 'audio/mpeg',
      model,
      providerOrigin: 'openai',
    };
  }

  const geminiKey = process.env.GEMINI_API_KEY?.trim();
  if (geminiKey && geminiKey !== 'MY_GEMINI_API_KEY') {
    const { audioAi } = await getGeminiClients(geminiKey);
    const speechLang = params.language || 'pt-PT';
    const interaction = await audioAi.interactions.create({
      model: GEMINI_TTS_MODEL,
      input: [
        {
          type: 'text',
          text: params.text.slice(0, 3000),
          annotations: [
            {
              type: 'speech_metadata',
              style: 'Clear, natural, helpful business assistant',
            },
          ],
        },
      ],
      response_format: { type: 'audio' },
      generation_config: {
        speech_config: [
          {
            language: speechLang,
            voice: 'Kore',
          },
        ],
      },
      store: false,
    });

    const audio = interaction.output_audio;
    if (!audio?.data) {
      throw new Error('O serviço Gemini TTS não devolveu áudio.');
    }

    return {
      audioBase64: audio.data,
      mimeType: audio.mime_type || 'audio/wav',
      model: GEMINI_TTS_MODEL,
      providerOrigin: 'gemini',
    };
  }

  throw new AiProviderUnavailableError(
    'Nenhum serviço de síntese de voz configurado no servidor (defina GEMINI_API_KEY ou OPENAI_API_KEY).',
  );
}
