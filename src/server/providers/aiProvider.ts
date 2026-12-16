import OpenAI from 'openai';
import { AgentId, ProviderOrigin } from '../../features/ai/types/ai';
import { redactSensitiveText } from '../auth/authMiddleware';

export const ALLOWED_OPENAI_MODELS = [
  'gpt-4o-mini',
  'gpt-4o',
  'gpt-4.1-mini',
] as const;

export const HARD_MAX_TOKENS_PER_REQUEST = 2000;

export class OpenAiProviderUnavailableError extends Error {
  readonly code = 'OPENAI_NOT_CONFIGURED';

  constructor(
    message = 'Provider OpenAI real indisponível: configure OPENAI_API_KEY exclusivamente no servidor.',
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
  /** Handler determinístico usado exclusivamente pelo provider de testes quando OPENAI_API_KEY não está definida */
  deterministicBuilder?: () => string;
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

export class OpenAiServerProvider implements AiModelProvider {
  readonly origin = 'openai' as const;
  private client: OpenAI;

  constructor(apiKey: string) {
    this.client = new OpenAI({ apiKey });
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
      const response = await this.client.chat.completions.create(
        {
          model: safeModel,
          max_tokens: safeMaxTokens,
          temperature: 0.3,
          messages: [
            {
              role: 'system',
              content: `${input.systemPrompt}\n\nContexto autorizado da organização:\n${input.contextSummary}`,
            },
            ...input.conversationHistory.slice(-8),
            {
              role: 'user',
              content: input.userMessage,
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

export class DeterministicTestProvider implements AiModelProvider {
  readonly origin = 'test-deterministic' as const;

  async generate(input: ProviderGenerationInput): Promise<ProviderGenerationOutput> {
    if (input.signal?.aborted) {
      throw new Error('Execução cancelada pelo utilizador.');
    }

    const content = input.deterministicBuilder
      ? input.deterministicBuilder()
      : `[Provider de Testes Determinístico] Resposta de ${input.agentName} para: "${input.userMessage}"`;

    return {
      content,
      providerOrigin: 'test-deterministic',
      model: `${normalizeAllowedModel(input.model)} (test-deterministic)`,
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

export function resolveServerAiProvider(
  overrideProvider?: AiModelProvider,
  options?: { requireRealOpenAi?: boolean },
): AiModelProvider {
  if (overrideProvider) return overrideProvider;
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (apiKey && apiKey !== 'MY_OPENAI_API_KEY') {
    return new OpenAiServerProvider(apiKey);
  }
  const mustUseOpenAi =
    options?.requireRealOpenAi ?? process.env.OLHAR_AI_MODE === 'production';
  if (mustUseOpenAi) {
    throw new OpenAiProviderUnavailableError();
  }
  return new DeterministicTestProvider();
}

export async function transcribeAudioServer(params: {
  audioBuffer: Buffer;
  mimeType: string;
  language?: string;
}): Promise<{ text: string; model: string }> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_OPENAI_API_KEY') {
    throw new OpenAiProviderUnavailableError(
      'OPENAI_API_KEY não configurada no servidor para transcrição de áudio externa.',
    );
  }

  const ext = params.mimeType.includes('mp4')
    ? 'mp4'
    : params.mimeType.includes('ogg')
      ? 'ogg'
      : params.mimeType.includes('wav')
        ? 'wav'
        : 'webm';

  const client = new OpenAI({ apiKey });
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
  };
}

export async function synthesizeSpeechServer(params: {
  text: string;
  voice?: 'alloy' | 'echo' | 'fable' | 'onyx' | 'nova' | 'shimmer';
}): Promise<{ audioBase64: string; mimeType: string; model: string }> {
  const apiKey = process.env.OPENAI_API_KEY?.trim();
  if (!apiKey || apiKey === 'MY_OPENAI_API_KEY') {
    throw new OpenAiProviderUnavailableError(
      'OPENAI_API_KEY não configurada no servidor para síntese de voz OpenAI.',
    );
  }

  const client = new OpenAI({ apiKey });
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
  };
}
