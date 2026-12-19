import type { Server as HttpServer } from 'http';
import WebSocket, { WebSocketServer } from 'ws';
import { CommLanguage, ProductScope } from '../../features/communication/types/communication.js';
import { AiCommunicationEngine, sharedCommunicationEngine } from './communicationEngine.js';

interface TwilioMediaStartParams {
  streamSid: string;
  callSid?: string;
  customParameters?: {
    callId?: string;
    organizationId?: string;
    productScope?: ProductScope;
    agentId?: string;
    language?: CommLanguage;
  };
}

/**
 * Ponte bidirecional em tempo real entre Twilio Media Streams (g711_ulaw 8kHz)
 * e a OpenAI Realtime API, com suporte a barge-in e consulta de dados do CRM a meio da chamada.
 */
export function attachVoiceMediaStreamServer(
  httpServer: HttpServer,
  engine: AiCommunicationEngine = sharedCommunicationEngine,
): WebSocketServer {
  const wss = new WebSocketServer({
    server: httpServer,
    path: '/api/communication/voice/stream',
  });

  wss.on('connection', (twilioWs) => {
    let openaiWs: WebSocket | null = null;
    let streamMeta: TwilioMediaStartParams | null = null;
    const transcriptLines: string[] = [];

    const cleanup = () => {
      if (openaiWs && openaiWs.readyState === WebSocket.OPEN) {
        openaiWs.close();
      }
      openaiWs = null;
      if (streamMeta?.customParameters?.callId && transcriptLines.length > 0) {
        void engine.handleVoiceStatusCallback({
          callIdOrSid: streamMeta.customParameters.callId,
          callStatus: 'in-progress',
          durationSeconds: 0,
          transcriptAppend: transcriptLines.join('\n'),
          internalTrusted: true,
        });
      }
    };

    twilioWs.on('message', (rawData) => {
      let msg: {
        event?: string;
        start?: TwilioMediaStartParams;
        media?: { payload?: string };
      };
      try {
        msg = JSON.parse(rawData.toString('utf8'));
      } catch {
        return;
      }

      if (msg.event === 'start' && msg.start) {
        streamMeta = msg.start;
        const openAiKey = process.env.OPENAI_API_KEY?.trim();
        const model =
          process.env.OPENAI_REALTIME_MODEL?.trim() ||
          'gpt-4o-realtime-preview-2024-12-17';

        if (!openAiKey || openAiKey === 'MY_OPENAI_API_KEY') {
          twilioWs.close(1011, 'OPENAI_API_KEY not configured on server');
          return;
        }

        const custom = msg.start.customParameters || {};
        const orgId = custom.organizationId || 'user-local-owner';
        const productScope: ProductScope = custom.productScope || 'olhar-crm';
        const language: CommLanguage = custom.language || 'pt-AO';

        openaiWs = new WebSocket(
          `wss://api.openai.com/v1/realtime?model=${encodeURIComponent(model)}`,
          {
            headers: {
              Authorization: `Bearer ${openAiKey}`,
              'OpenAI-Beta': 'realtime=v1',
            },
          },
        );

        openaiWs.on('open', () => {
          const langText =
            language === 'pt-AO'
              ? 'Português de Angola (pt-AO)'
              : language === 'pt-BR'
                ? 'Português do Brasil'
                : language.startsWith('en')
                  ? 'English'
                  : 'Português';

          openaiWs?.send(
            JSON.stringify({
              type: 'session.update',
              session: {
                turn_detection: { type: 'server_vad' },
                input_audio_format: 'g711_ulaw',
                output_audio_format: 'g711_ulaw',
                voice: 'alloy',
                modalities: ['text', 'audio'],
                instructions: `És um agente de atendimento da plataforma ${productScope}. Comunica em ${langText} com clareza, simpatia e frases curtas. Usa a ferramenta lookup_crm_client para consultar dados do cliente no CRM sempre que necessário, e transfer_to_human caso o cliente peça atendimento humano ou haja reclamação grave.`,
                tools: [
                  {
                    type: 'function',
                    name: 'lookup_crm_client',
                    description:
                      'Consulta informações reais do cliente no CRM usando o número de telefone.',
                    parameters: {
                      type: 'object',
                      properties: {
                        phone: { type: 'string' },
                      },
                      required: ['phone'],
                    },
                  },
                  {
                    type: 'function',
                    name: 'transfer_to_human',
                    description:
                      'Transfere a chamada telefónica atual para um funcionário humano preservando o resumo.',
                    parameters: {
                      type: 'object',
                      properties: {
                        reason: { type: 'string' },
                      },
                      required: ['reason'],
                    },
                  },
                ],
              },
            }),
          );
        });

        openaiWs.on('message', async (aiRaw) => {
          let aiEvent: {
            type?: string;
            delta?: string;
            transcript?: string;
            name?: string;
            call_id?: string;
            arguments?: string;
          };
          try {
            aiEvent = JSON.parse(aiRaw.toString('utf8'));
          } catch {
            return;
          }

          if (aiEvent.type === 'response.audio.delta' && aiEvent.delta && streamMeta) {
            twilioWs.send(
              JSON.stringify({
                event: 'media',
                streamSid: streamMeta.streamSid,
                media: { payload: aiEvent.delta },
              }),
            );
          } else if (aiEvent.type === 'input_audio_buffer.speech_started' && streamMeta) {
            // Barge-in: interrompe áudio anterior quando o cliente começa a falar
            twilioWs.send(
              JSON.stringify({
                event: 'clear',
                streamSid: streamMeta.streamSid,
              }),
            );
          } else if (
            aiEvent.type === 'conversation.item.input_audio_transcription.completed' &&
            aiEvent.transcript
          ) {
            transcriptLines.push(`Cliente: ${aiEvent.transcript}`);
          } else if (
            aiEvent.type === 'response.audio_transcript.done' &&
            aiEvent.transcript
          ) {
            transcriptLines.push(`Agente: ${aiEvent.transcript}`);
          } else if (
            aiEvent.type === 'response.function_call_arguments.done' &&
            aiEvent.name &&
            aiEvent.call_id
          ) {
            let output: unknown = { ok: false };
            try {
              const args = JSON.parse(aiEvent.arguments || '{}') as {
                phone?: string;
                reason?: string;
              };
              if (aiEvent.name === 'lookup_crm_client') {
                output = await engine.lookupCrmContextForPhone({
                  organizationId: orgId,
                  productScope,
                  phoneRaw: args.phone || '',
                });
              } else if (aiEvent.name === 'transfer_to_human' && custom.callId) {
                output = await engine.transferCallToHuman({
                  organizationId: orgId,
                  productScope,
                  callId: custom.callId,
                  reason: args.reason || 'Pedido em chamada Realtime',
                });
              }
            } catch {
              output = { error: 'Falha ao executar ferramenta do CRM.' };
            }

            openaiWs?.send(
              JSON.stringify({
                type: 'conversation.item.create',
                item: {
                  type: 'function_call_output',
                  call_id: aiEvent.call_id,
                  output: JSON.stringify(output),
                },
              }),
            );
            openaiWs?.send(JSON.stringify({ type: 'response.create' }));
          }
        });

        openaiWs.on('close', () => {
          if (twilioWs.readyState === WebSocket.OPEN) {
            twilioWs.close();
          }
        });
      } else if (
        msg.event === 'media' &&
        msg.media?.payload &&
        openaiWs?.readyState === WebSocket.OPEN
      ) {
        openaiWs.send(
          JSON.stringify({
            type: 'input_audio_buffer.append',
            audio: msg.media.payload,
          }),
        );
      } else if (msg.event === 'stop') {
        cleanup();
      }
    });

    twilioWs.on('close', cleanup);
    twilioWs.on('error', cleanup);
  });

  return wss;
}
