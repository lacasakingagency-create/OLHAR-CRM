import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  AudioLines,
  Mic,
  MicOff,
  Pause,
  Send,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import {
  speakAiTextServer,
  transcribeAiAudio,
} from '../services/aiClient';
import { AgentWithRuntime, AiLanguage, ProviderOrigin } from '../types/ai';
import {
  AI_LANGUAGE_OPTIONS,
  blobToBase64,
  getSpeechRecognitionConstructor,
  isMediaRecorderSupported,
  isSpeechRecognitionSupported,
  isSpeechSynthesisSupported,
  mapSpeechErrorToPortuguese,
  SpeechRecognitionLike,
  speakTextBrowser,
} from '../utils/voiceEngine';

type VoiceSessionState = 'listening' | 'recording' | 'thinking' | 'speaking' | 'paused';

interface VoiceModePanelProps {
  agentName: string;
  agentSpecialty: string;
  organizationId: string;
  userId: string;
  providerOrigin: ProviderOrigin | 'unavailable';
  agents: AgentWithRuntime[];
  language: AiLanguage;
  onChangeLanguage: (lang: AiLanguage) => void;
  onSendVoiceMessage: (
    text: string,
    signal: AbortSignal,
  ) => Promise<{
    replyText: string;
    participatingLabels: string[];
    status: string;
  }>;
  onClose: () => void;
}

export function VoiceModePanel({
  agentName,
  agentSpecialty,
  organizationId,
  userId,
  providerOrigin,
  language,
  onChangeLanguage,
  onSendVoiceMessage,
  onClose,
}: VoiceModePanelProps) {
  const [sessionState, setSessionState] = useState<VoiceSessionState>('paused');
  const [continuousMode, setContinuousMode] = useState(true);
  const [audioLevel, setAudioLevel] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState('');
  const [lastUserText, setLastUserText] = useState('');
  const [lastAssistantText, setLastAssistantText] = useState('');
  const [participatingLabels, setParticipatingLabels] = useState<string[]>([]);
  const [voiceError, setVoiceError] = useState<string | null>(null);

  const recognitionRef = useRef<SpeechRecognitionLike | null>(null);
  const mediaRecorderRef = useRef<MediaRecorder | null>(null);
  const recordedChunksRef = useRef<Blob[]>([]);
  const streamRef = useRef<MediaStream | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const rafRef = useRef<number | null>(null);
  const chatAbortRef = useRef<AbortController | null>(null);
  const stopTtsRef = useRef<(() => void) | null>(null);
  const serverAudioRef = useRef<HTMLAudioElement | null>(null);
  const silenceTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);
  const continuousRef = useRef(continuousMode);
  const sessionStateRef = useRef<VoiceSessionState>(sessionState);
  const startListeningRef = useRef<() => void>(() => undefined);

  useEffect(() => {
    continuousRef.current = continuousMode;
  }, [continuousMode]);

  useEffect(() => {
    sessionStateRef.current = sessionState;
  }, [sessionState]);

  const stopAudioMeter = useCallback(() => {
    if (rafRef.current !== null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((t) => t.stop());
      streamRef.current = null;
    }
    if (audioCtxRef.current) {
      void audioCtxRef.current.close().catch(() => undefined);
      audioCtxRef.current = null;
    }
    setAudioLevel(0);
  }, []);

  const stopListening = useCallback(() => {
    if (silenceTimerRef.current !== null) {
      window.clearTimeout(silenceTimerRef.current);
      silenceTimerRef.current = null;
    }
    if (recognitionRef.current) {
      try {
        recognitionRef.current.onresult = null;
        recognitionRef.current.onend = null;
        recognitionRef.current.onerror = null;
        recognitionRef.current.abort();
      } catch {
        // Ignore stop errors
      }
      recognitionRef.current = null;
    }
    if (
      mediaRecorderRef.current &&
      mediaRecorderRef.current.state !== 'inactive'
    ) {
      try {
        mediaRecorderRef.current.stop();
      } catch {
        // Ignore stop errors
      }
    }
    stopAudioMeter();
  }, [stopAudioMeter]);

  const stopSpeaking = useCallback(() => {
    if (stopTtsRef.current) {
      stopTtsRef.current();
      stopTtsRef.current = null;
    }
    if (serverAudioRef.current) {
      serverAudioRef.current.pause();
      serverAudioRef.current.src = '';
      serverAudioRef.current = null;
    }
  }, []);

  const stopEverything = useCallback(() => {
    stopListening();
    stopSpeaking();
    if (chatAbortRef.current) {
      chatAbortRef.current.abort();
      chatAbortRef.current = null;
    }
  }, [stopListening, stopSpeaking]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      stopEverything();
    };
  }, [stopEverything]);

  const startAudioMeter = useCallback(async (existingStream?: MediaStream) => {
    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      return null;
    }
    try {
      const stream =
        existingStream ||
        (await navigator.mediaDevices.getUserMedia({ audio: true }));
      if (!mountedRef.current) {
        stream.getTracks().forEach((t) => t.stop());
        return null;
      }
      streamRef.current = stream;

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (AudioCtx) {
        const ctx = new AudioCtx();
        audioCtxRef.current = ctx;
        const source = ctx.createMediaStreamSource(stream);
        const analyser = ctx.createAnalyser();
        analyser.fftSize = 256;
        source.connect(analyser);
        const data = new Uint8Array(analyser.frequencyBinCount);

        const tick = () => {
          if (!mountedRef.current) return;
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) sum += data[i];
          const avg = sum / data.length;
          setAudioLevel(Math.min(1, avg / 75));
          rafRef.current = requestAnimationFrame(tick);
        };
        rafRef.current = requestAnimationFrame(tick);
      }
      return stream;
    } catch {
      return null;
    }
  }, []);

  const speakReply = useCallback(
    async (replyText: string) => {
      if (!mountedRef.current) return;
      stopSpeaking();
      setSessionState('speaking');

      const finishSpeech = () => {
        if (!mountedRef.current) return;
        if (continuousRef.current) {
          startListeningRef.current();
        } else {
          setSessionState('paused');
        }
      };

      // Tenta síntese no servidor (OpenAI ou Gemini) quando configurada
      if (providerOrigin === 'openai' || providerOrigin === 'gemini') {
        try {
          const res = await speakAiTextServer({
            organizationId,
            userId,
            text: replyText,
            voice: 'nova',
            language,
          });
          if (!mountedRef.current) return;
          const audio = new Audio(`data:${res.mimeType};base64,${res.audioBase64}`);
          serverAudioRef.current = audio;
          audio.onended = finishSpeech;
          audio.onerror = () => {
            // Fallback imediato para voz nativa do browser
            stopTtsRef.current = speakTextBrowser(replyText, {
              lang: language,
              onEnd: finishSpeech,
              onError: (msg) => {
                setVoiceError(msg);
                setSessionState('paused');
              },
            });
          };
          await audio.play();
          return;
        } catch {
          // Fallback silencioso para Web Speech Synthesis se servidor TTS falhar
        }
      }

      if (!isSpeechSynthesisSupported()) {
        setSessionState('paused');
        return;
      }

      stopTtsRef.current = speakTextBrowser(replyText, {
        lang: language,
        onEnd: finishSpeech,
        onError: (msg) => {
          if (!mountedRef.current) return;
          setVoiceError(msg);
          setSessionState('paused');
        },
      });
    },
    [language, organizationId, providerOrigin, stopSpeaking, userId],
  );

  const submitTranscript = useCallback(
    async (text: string) => {
      const cleaned = text.trim();
      if (!cleaned || !mountedRef.current) {
        setSessionState('paused');
        return;
      }

      stopListening();
      setVoiceError(null);
      setLastUserText(cleaned);
      setLiveTranscript('');
      setSessionState('thinking');

      const controller = new AbortController();
      chatAbortRef.current = controller;

      try {
        const result = await onSendVoiceMessage(cleaned, controller.signal);
        if (!mountedRef.current) return;
        setLastAssistantText(result.replyText);
        setParticipatingLabels(result.participatingLabels);
        await speakReply(result.replyText);
      } catch (err) {
        if (!mountedRef.current) return;
        if ((err as { name?: string })?.name === 'AbortError') {
          setSessionState('paused');
        } else {
          setVoiceError(
            err instanceof Error
              ? err.message
              : 'Erro ao processar comando de voz no Abizmar AI.',
          );
          setSessionState('paused');
        }
      } finally {
        chatAbortRef.current = null;
      }
    },
    [onSendVoiceMessage, speakReply, stopListening],
  );

  const startFallbackRecording = useCallback(async () => {
    if (!isMediaRecorderSupported()) {
      setVoiceError(
        'Este browser não suporta reconhecimento de voz nem gravação de microfone.',
      );
      setSessionState('paused');
      return;
    }

    const stream = await startAudioMeter();
    if (!stream) {
      setVoiceError(
        'Permissão do microfone necessária para falar com o Abizmar AI.',
      );
      setSessionState('paused');
      return;
    }

    try {
      const mimeType = MediaRecorder.isTypeSupported('audio/webm')
        ? 'audio/webm'
        : '';
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);

      recordedChunksRef.current = [];
      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) recordedChunksRef.current.push(ev.data);
      };
      recorder.onstop = async () => {
        stopAudioMeter();
        if (!mountedRef.current) return;
        const blob = new Blob(recordedChunksRef.current, {
          type: recorder.mimeType || 'audio/webm',
        });
        if (blob.size < 400) {
          setSessionState('paused');
          return;
        }
        setSessionState('thinking');
        try {
          const audioBase64 = await blobToBase64(blob);
          const whisperLang =
            AI_LANGUAGE_OPTIONS.find((o) => o.id === language)?.whisperLang || 'pt';
          const transcribed = await transcribeAiAudio({
            organizationId,
            userId,
            audioBase64,
            mimeType: blob.type || 'audio/webm',
            language: whisperLang,
          });
          if (!transcribed.text) {
            setVoiceError('Não foi detetada fala clara no áudio gravado.');
            setSessionState('paused');
            return;
          }
          await submitTranscript(transcribed.text);
        } catch (err) {
          setVoiceError(
            err instanceof Error
              ? err.message
              : 'Transcrição de áudio indisponível neste ambiente.',
          );
          setSessionState('paused');
        }
      };

      mediaRecorderRef.current = recorder;
      recorder.start();
      setSessionState('recording');
    } catch {
      stopAudioMeter();
      setVoiceError('Não foi possível iniciar a gravação de áudio.');
      setSessionState('paused');
    }
  }, [language, organizationId, startAudioMeter, stopAudioMeter, submitTranscript, userId]);

  const startListening = useCallback(() => {
    if (!mountedRef.current) return;
    stopSpeaking();
    stopListening();
    setVoiceError(null);
    setLiveTranscript('');

    const Ctor = getSpeechRecognitionConstructor();
    if (!Ctor) {
      void startFallbackRecording();
      return;
    }

    void startAudioMeter();

    const recognition = new Ctor();
    recognition.lang = language;
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;

    let finalAccumulated = '';
    let latestInterim = '';

    recognition.onstart = () => {
      if (!mountedRef.current) return;
      setSessionState('listening');
    };

    recognition.onresult = (event) => {
      if (!mountedRef.current) return;
      let interim = '';
      for (let i = event.resultIndex; i < event.results.length; i += 1) {
        const chunk = event.results[i][0]?.transcript || '';
        if (event.results[i].isFinal) {
          finalAccumulated = `${finalAccumulated} ${chunk}`.trim();
        } else {
          interim = `${interim} ${chunk}`.trim();
        }
      }
      latestInterim = interim;
      const combined = `${finalAccumulated} ${interim}`.trim();
      setLiveTranscript(combined);

      if (silenceTimerRef.current !== null) {
        window.clearTimeout(silenceTimerRef.current);
      }
      if (finalAccumulated) {
        silenceTimerRef.current = window.setTimeout(() => {
          const textToSend = `${finalAccumulated} ${latestInterim}`.trim();
          if (textToSend) {
            void submitTranscript(textToSend);
          }
        }, 1250);
      }
    };

    recognition.onerror = (ev) => {
      if (!mountedRef.current) return;
      const mapped = mapSpeechErrorToPortuguese(ev.error);
      if (mapped) setVoiceError(mapped);
      if (ev.error !== 'no-speech' && ev.error !== 'aborted') {
        stopAudioMeter();
        setSessionState('paused');
      }
    };

    recognition.onend = () => {
      if (!mountedRef.current) return;
      const remaining = `${finalAccumulated} ${latestInterim}`.trim();
      if (remaining && sessionStateRef.current === 'listening') {
        void submitTranscript(remaining);
      } else {
        stopAudioMeter();
        setSessionState((curr) => (curr === 'listening' ? 'paused' : curr));
      }
    };

    recognitionRef.current = recognition;
    try {
      recognition.start();
    } catch {
      stopAudioMeter();
      setVoiceError('Não foi possível iniciar o microfone.');
      setSessionState('paused');
    }
  }, [
    language,
    startAudioMeter,
    startFallbackRecording,
    stopAudioMeter,
    stopListening,
    stopSpeaking,
    submitTranscript,
  ]);

  useEffect(() => {
    startListeningRef.current = startListening;
  }, [startListening]);

  // Inicia escuta automaticamente ao entrar no Modo Voz
  useEffect(() => {
    startListening();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const orbScale =
    sessionState === 'listening' || sessionState === 'recording'
      ? 1 + audioLevel * 0.28
      : sessionState === 'speaking'
        ? 1.08
        : 1;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Modo Voz Abizmar AI"
      className="flex min-h-[540px] flex-col justify-between rounded-xl border border-[#6a381f]/25 bg-[#ffffb3] p-5 dark:border-[#ffffb3]/25 dark:bg-[#24140b]"
    >
      {/* Topo do Modo Voz */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#6a381f]/15 pb-3 dark:border-[#ffffb3]/15">
        <div className="flex items-center gap-2.5">
          <AudioLines className="h-5 w-5 text-[#6a381f] dark:text-[#ffffb3]" aria-hidden="true" />
          <div>
            <h2 className="font-display text-base font-bold text-[#6a381f] dark:text-[#ffffb3]">
              Conversa por Voz — {agentName}
            </h2>
            <p className="text-xs text-[#6a381f]/75 dark:text-[#ffffb3]/75">
              {agentSpecialty} ·{' '}
              {isSpeechRecognitionSupported()
                ? 'Reconhecimento de voz em tempo real'
                : 'Gravação e transcrição inteligente no servidor'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Idioma da voz"
            value={language}
            onChange={(e) => onChangeLanguage(e.target.value as AiLanguage)}
            className="min-h-[36px] rounded-lg border border-[#6a381f]/25 bg-[#f4f49e] px-2.5 text-xs font-semibold text-[#6a381f] dark:border-[#ffffb3]/25 dark:bg-[#1a0e08] dark:text-[#ffffb3]"
          >
            {AI_LANGUAGE_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>

          <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/20 bg-[#f4f49e] px-2.5 text-xs font-medium text-[#6a381f] dark:border-[#ffffb3]/20 dark:bg-[#1a0e08] dark:text-[#ffffb3]">
            <input
              type="checkbox"
              checked={continuousMode}
              onChange={(e) => setContinuousMode(e.target.checked)}
              className="accent-[#6a381f]"
            />
            <span>Conversa contínua</span>
          </label>

          <button
            type="button"
            onClick={() => {
              stopEverything();
              onClose();
            }}
            className="inline-flex min-h-[36px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 px-3 text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
          >
            <X className="h-4 w-4" aria-hidden="true" />
            <span>Voltar ao texto</span>
          </button>
        </div>
      </div>

      {/* Área Central do Orbe de Voz */}
      <div className="my-6 flex flex-1 flex-col items-center justify-center text-center">
        <div className="relative flex h-44 w-44 items-center justify-center">
          <div
            aria-hidden="true"
            style={{ transform: `scale(${orbScale.toFixed(2)})` }}
            className={`absolute inset-0 rounded-full transition-transform duration-100 ${
              sessionState === 'listening' || sessionState === 'recording'
                ? 'bg-[#6a381f]/18 dark:bg-[#ffffb3]/18'
                : sessionState === 'speaking'
                  ? 'animate-pulse bg-[#6a381f]/22 dark:bg-[#ffffb3]/22'
                  : sessionState === 'thinking'
                    ? 'animate-ping bg-[#6a381f]/15 dark:bg-[#ffffb3]/15'
                    : 'bg-[#6a381f]/10 dark:bg-[#ffffb3]/10'
            }`}
          />
          <button
            type="button"
            onClick={() => {
              if (sessionState === 'listening') {
                if (liveTranscript.trim()) {
                  void submitTranscript(liveTranscript);
                } else {
                  stopListening();
                  setSessionState('paused');
                }
              } else if (sessionState === 'recording') {
                mediaRecorderRef.current?.stop();
              } else if (sessionState === 'speaking') {
                startListening();
              } else if (sessionState === 'paused') {
                startListening();
              }
            }}
            aria-label={
              sessionState === 'listening'
                ? 'A ouvir — clicar para enviar ou pausar'
                : sessionState === 'speaking'
                  ? 'A falar — clicar para interromper e responder'
                  : 'Clicar para falar'
            }
            className="relative z-10 flex h-28 w-28 cursor-pointer flex-col items-center justify-center rounded-full border-2 border-[#6a381f] bg-[#6a381f] text-[#ffffb3] shadow-lg transition-transform hover:scale-105 dark:border-[#ffffb3] dark:bg-[#ffffb3] dark:text-[#6a381f]"
          >
            {sessionState === 'speaking' ? (
              <Volume2 className="h-9 w-9" aria-hidden="true" />
            ) : sessionState === 'thinking' ? (
              <AudioLines className="h-9 w-9 animate-pulse" aria-hidden="true" />
            ) : sessionState === 'paused' ? (
              <MicOff className="h-9 w-9" aria-hidden="true" />
            ) : (
              <Mic className="h-9 w-9" aria-hidden="true" />
            )}
          </button>
        </div>

        <p className="mt-4 text-sm font-bold text-[#6a381f] dark:text-[#ffffb3]">
          {sessionState === 'listening' && 'A ouvir... fale naturalmente'}
          {sessionState === 'recording' && 'A gravar áudio... clique para enviar'}
          {sessionState === 'thinking' && `${agentName} a processar resposta...`}
          {sessionState === 'speaking' &&
            'A responder por voz (toque no orbe para interromper)'}
          {sessionState === 'paused' && 'Microfone em pausa — clique no orbe para falar'}
        </p>

        {/* Transcrição ao vivo ou última resposta */}
        {liveTranscript && (
          <div className="mt-4 max-w-2xl rounded-xl border border-[#6a381f]/20 bg-[#f4f49e] px-4 py-3 text-sm font-medium text-[#6a381f] dark:border-[#ffffb3]/20 dark:bg-[#1a0e08] dark:text-[#ffffb3]">
            “{liveTranscript}”
          </div>
        )}

        {!liveTranscript && lastUserText && (
          <div className="mt-4 w-full max-w-2xl space-y-2.5 text-left">
            <div className="rounded-lg border border-[#6a381f]/15 bg-[#f4f49e]/70 px-3.5 py-2 text-xs text-[#6a381f]/85 dark:border-[#ffffb3]/15 dark:bg-[#1a0e08]/70 dark:text-[#ffffb3]/85">
              <strong className="font-semibold">Você disse:</strong> {lastUserText}
            </div>
            {lastAssistantText && (
              <div className="max-h-44 overflow-y-auto rounded-lg border border-[#6a381f]/20 bg-[#f4f49e] px-3.5 py-2.5 text-xs leading-relaxed text-[#6a381f] dark:border-[#ffffb3]/20 dark:bg-[#1a0e08] dark:text-[#ffffb3]">
                <p className="mb-1 font-bold">
                  {participatingLabels.length > 0
                    ? participatingLabels.join(' · ')
                    : agentName}
                </p>
                <div className="whitespace-pre-wrap">{lastAssistantText}</div>
              </div>
            )}
          </div>
        )}

        {voiceError && (
          <div
            role="alert"
            className="mt-4 flex max-w-xl items-center gap-2 rounded-lg border border-[#C2410C]/40 bg-[#FDEADF] px-3.5 py-2 text-xs font-semibold text-[#9A3412] dark:border-[#F08A55]/40 dark:bg-[#3A2316] dark:text-[#FED7AA]"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{voiceError}</span>
          </div>
        )}
      </div>

      {/* Controlos inferiores do Modo Voz */}
      <div className="flex flex-wrap items-center justify-center gap-2.5 border-t border-[#6a381f]/15 pt-3.5 dark:border-[#ffffb3]/15">
        {sessionState === 'listening' && liveTranscript.trim() && (
          <button
            type="button"
            onClick={() => void submitTranscript(liveTranscript)}
            className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span>Enviar agora</span>
          </button>
        )}

        {sessionState === 'recording' && (
          <button
            type="button"
            onClick={() => mediaRecorderRef.current?.stop()}
            className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
          >
            <Send className="h-4 w-4" aria-hidden="true" />
            <span>Enviar áudio gravado</span>
          </button>
        )}

        {(sessionState === 'listening' || sessionState === 'recording') && (
          <button
            type="button"
            onClick={() => {
              stopListening();
              setSessionState('paused');
            }}
            className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-lg border border-[#6a381f]/25 px-4 text-xs font-semibold text-[#6a381f] hover:bg-[#f4f49e] dark:border-[#ffffb3]/25 dark:text-[#ffffb3] dark:hover:bg-[#2f1b0f]"
          >
            <Pause className="h-4 w-4" aria-hidden="true" />
            <span>Pausar microfone</span>
          </button>
        )}

        {sessionState === 'thinking' && (
          <button
            type="button"
            onClick={() => {
              chatAbortRef.current?.abort();
              setSessionState('paused');
            }}
            className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#C2410C] px-4 text-xs font-semibold text-[#ffffb3] hover:bg-[#9A3412]"
          >
            <Square className="h-4 w-4" aria-hidden="true" />
            <span>Interromper resposta</span>
          </button>
        )}

        {sessionState === 'speaking' && (
          <button
            type="button"
            onClick={() => {
              stopSpeaking();
              startListening();
            }}
            className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
          >
            <Mic className="h-4 w-4" aria-hidden="true" />
            <span>Interromper e falar</span>
          </button>
        )}

        {sessionState === 'paused' && (
          <button
            type="button"
            onClick={startListening}
            className="inline-flex min-h-[42px] cursor-pointer items-center gap-1.5 rounded-lg bg-[#6a381f] px-4 text-xs font-semibold text-[#ffffb3] hover:bg-[#532a16] dark:bg-[#ffffb3] dark:text-[#6a381f]"
          >
            <Mic className="h-4 w-4" aria-hidden="true" />
            <span>Falar com {agentName}</span>
          </button>
        )}
      </div>
    </div>
  );
}
