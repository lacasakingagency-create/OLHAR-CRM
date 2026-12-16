import { AiLanguage } from '../types/ai';

export const AI_LANGUAGE_OPTIONS: ReadonlyArray<{
  id: AiLanguage;
  label: string;
  whisperLang: 'pt' | 'en';
}> = [
  { id: 'pt-PT', label: 'Português (PT)', whisperLang: 'pt' },
  { id: 'pt-BR', label: 'Português (BR)', whisperLang: 'pt' },
  { id: 'en-US', label: 'English (US)', whisperLang: 'en' },
  { id: 'en-GB', label: 'English (UK)', whisperLang: 'en' },
];

export interface SpeechRecognitionAlternativeLike {
  transcript: string;
  confidence: number;
}

export interface SpeechRecognitionResultLike {
  isFinal: boolean;
  length: number;
  [index: number]: SpeechRecognitionAlternativeLike;
}

export interface SpeechRecognitionResultListLike {
  length: number;
  [index: number]: SpeechRecognitionResultLike;
}

export interface SpeechRecognitionEventLike extends Event {
  resultIndex: number;
  results: SpeechRecognitionResultListLike;
}

export interface SpeechRecognitionErrorEventLike extends Event {
  error: string;
  message?: string;
}

export interface SpeechRecognitionLike extends EventTarget {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  maxAlternatives: number;
  start(): void;
  stop(): void;
  abort(): void;
  onstart: ((ev: Event) => void) | null;
  onend: ((ev: Event) => void) | null;
  onerror: ((ev: SpeechRecognitionErrorEventLike) => void) | null;
  onresult: ((ev: SpeechRecognitionEventLike) => void) | null;
}

type SpeechRecognitionCtor = new () => SpeechRecognitionLike;

interface WindowWithSpeech extends Window {
  SpeechRecognition?: SpeechRecognitionCtor;
  webkitSpeechRecognition?: SpeechRecognitionCtor;
}

export function getSpeechRecognitionConstructor(): SpeechRecognitionCtor | null {
  if (typeof window === 'undefined') return null;
  const win = window as WindowWithSpeech;
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

export function isSpeechRecognitionSupported(): boolean {
  return getSpeechRecognitionConstructor() !== null;
}

export function isSpeechSynthesisSupported(): boolean {
  return typeof window !== 'undefined' && 'speechSynthesis' in window;
}

export function isMediaRecorderSupported(): boolean {
  return (
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof MediaRecorder !== 'undefined'
  );
}

export function cleanMarkdownForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\s*\|\s*/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function splitTextIntoSpeechChunks(text: string, maxLen = 220): string[] {
  const cleaned = cleanMarkdownForSpeech(text);
  if (!cleaned) return [];

  const sentences = cleaned.split(/(?<=[.!?])\s+/);
  const chunks: string[] = [];
  let current = '';

  for (const sentence of sentences) {
    if (!sentence) continue;
    if ((current + ' ' + sentence).trim().length <= maxLen) {
      current = current ? `${current} ${sentence}` : sentence;
    } else {
      if (current) chunks.push(current);
      if (sentence.length <= maxLen) {
        current = sentence;
      } else {
        // Quebrar frases muito longas em partes seguras
        const words = sentence.split(' ');
        let part = '';
        for (const w of words) {
          if ((part + ' ' + w).trim().length <= maxLen) {
            part = part ? `${part} ${w}` : w;
          } else {
            if (part) chunks.push(part);
            part = w;
          }
        }
        current = part;
      }
    }
  }
  if (current) chunks.push(current);
  return chunks;
}

export function pickVoiceForLanguage(
  lang: AiLanguage | string = 'pt-PT',
): SpeechSynthesisVoice | null {
  if (!isSpeechSynthesisSupported()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const target = lang.toLowerCase();
  const base = target.split('-')[0];

  return (
    voices.find((v) => v.lang.toLowerCase() === target) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(`${base}-`)) ||
    voices.find((v) => v.lang.toLowerCase().startsWith(base)) ||
    null
  );
}

export function pickPortugueseVoice(): SpeechSynthesisVoice | null {
  return pickVoiceForLanguage('pt-PT');
}

export function speakTextBrowser(
  rawText: string,
  callbacks?: {
    lang?: AiLanguage | string;
    rate?: number;
    onStart?: () => void;
    onEnd?: () => void;
    onError?: (message: string) => void;
  },
): () => void {
  if (!isSpeechSynthesisSupported()) {
    callbacks?.onError?.('Síntese de voz não suportada neste browser.');
    return () => undefined;
  }

  const chunks = splitTextIntoSpeechChunks(rawText);
  if (chunks.length === 0) {
    callbacks?.onEnd?.();
    return () => undefined;
  }

  let cancelled = false;
  window.speechSynthesis.cancel();

  const targetLang = callbacks?.lang || 'pt-PT';
  const voice = pickVoiceForLanguage(targetLang);
  let index = 0;
  let started = false;

  const speakNext = () => {
    if (cancelled) return;
    if (index >= chunks.length) {
      callbacks?.onEnd?.();
      return;
    }

    const utterance = new SpeechSynthesisUtterance(chunks[index]);
    utterance.lang = voice?.lang || targetLang;
    if (voice) utterance.voice = voice;
    utterance.rate = callbacks?.rate ?? 1.02;
    utterance.pitch = 1.0;

    utterance.onstart = () => {
      if (!started && !cancelled) {
        started = true;
        callbacks?.onStart?.();
      }
    };

    utterance.onend = () => {
      if (cancelled) return;
      index += 1;
      speakNext();
    };

    utterance.onerror = (ev) => {
      if (cancelled) return;
      if (ev.error === 'interrupted' || ev.error === 'canceled') {
        return;
      }
      cancelled = true;
      callbacks?.onError?.('Falha ao reproduzir voz no browser.');
    };

    window.speechSynthesis.speak(utterance);
  };

  speakNext();

  return () => {
    cancelled = true;
    if (isSpeechSynthesisSupported()) {
      window.speechSynthesis.cancel();
    }
  };
}

export function mapSpeechErrorToPortuguese(errorCode: string): string {
  switch (errorCode) {
    case 'not-allowed':
    case 'service-not-allowed':
      return 'Permissão do microfone recusada. Autorize o acesso ao microfone no browser.';
    case 'no-speech':
      return 'Nenhuma fala detetada. Tente falar novamente mais perto do microfone.';
    case 'audio-capture':
      return 'Nenhum microfone funcional foi detetado neste dispositivo.';
    case 'network':
      return 'Erro de rede no reconhecimento de voz do browser.';
    case 'aborted':
      return '';
    default:
      return `Erro no reconhecimento de voz (${errorCode}).`;
  }
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = typeof reader.result === 'string' ? reader.result : '';
      const base64 = result.includes(',') ? result.split(',')[1] : result;
      resolve(base64);
    };
    reader.onerror = () => reject(new Error('Falha ao ler áudio gravado.'));
    reader.readAsDataURL(blob);
  });
}
