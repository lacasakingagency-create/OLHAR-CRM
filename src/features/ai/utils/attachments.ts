import { ChatAttachment } from '../types/ai';

export const MAX_CHAT_ATTACHMENTS = 5;
export const MAX_IMAGE_SOURCE_BYTES = 8 * 1024 * 1024;
export const MAX_DOC_BYTES = 2.5 * 1024 * 1024;
export const MAX_TEXT_EXTRACT_CHARS = 40_000;
const COMPRESS_THRESHOLD_BYTES = 350 * 1024;
const MAX_IMAGE_DIMENSION = 1280;

const TEXT_EXTENSIONS = new Set([
  'txt',
  'csv',
  'md',
  'markdown',
  'json',
  'xml',
  'html',
  'htm',
  'rtf',
  'log',
]);

export function formatFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(kb >= 100 ? 0 : 1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

function getFileExtension(name: string): string {
  const parts = name.toLowerCase().split('.');
  return parts.length > 1 ? parts[parts.length - 1] : '';
}

function readFileAsDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') resolve(reader.result);
      else reject(new Error(`Não foi possível ler o ficheiro "${file.name}".`));
    };
    reader.onerror = () =>
      reject(new Error(`Erro ao ler o ficheiro "${file.name}".`));
    reader.readAsDataURL(file);
  });
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      resolve(typeof reader.result === 'string' ? reader.result : '');
    };
    reader.onerror = () =>
      reject(new Error(`Erro ao ler texto do ficheiro "${file.name}".`));
    reader.readAsText(file, 'utf-8');
  });
}

function compressImageDataUrl(dataUrl: string, targetMime: string): Promise<string> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const { width, height } = img;
      const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(width, height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(width * scale));
      canvas.height = Math.max(1, Math.round(height * scale));
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(dataUrl);
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      const outputMime = targetMime === 'image/png' ? 'image/jpeg' : targetMime;
      try {
        const compressed = canvas.toDataURL(outputMime, 0.8);
        resolve(compressed.length < dataUrl.length ? compressed : dataUrl);
      } catch {
        resolve(dataUrl);
      }
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

export function isImageFile(file: File): boolean {
  return file.type.startsWith('image/');
}

function isTextLikeFile(file: File): boolean {
  const ext = getFileExtension(file.name);
  return file.type.startsWith('text/') || file.type === 'application/json' || file.type === 'application/xml' || TEXT_EXTENSIONS.has(ext);
}

export async function processChatFile(file: File): Promise<ChatAttachment> {
  const id = `att-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  if (isImageFile(file)) {
    if (file.size > MAX_IMAGE_SOURCE_BYTES) {
      throw new Error(
        `A imagem "${file.name}" excede o limite de ${formatFileSize(MAX_IMAGE_SOURCE_BYTES)}.`,
      );
    }
    let dataUrl = await readFileAsDataUrl(file);
    let mimeType = file.type || 'image/jpeg';
    if (file.size > COMPRESS_THRESHOLD_BYTES && mimeType !== 'image/gif') {
      const compressed = await compressImageDataUrl(dataUrl, mimeType);
      dataUrl = compressed;
      const match = /^data:([^;,]+);/i.exec(compressed);
      if (match) mimeType = match[1];
    }
    return {
      id,
      kind: 'image',
      name: file.name || 'imagem.jpg',
      mimeType,
      sizeBytes: file.size,
      dataUrl,
    };
  }

  if (isTextLikeFile(file)) {
    if (file.size > MAX_DOC_BYTES) {
      throw new Error(
        `O ficheiro "${file.name}" excede o limite de ${formatFileSize(MAX_DOC_BYTES)}.`,
      );
    }
    const rawText = await readFileAsText(file);
    const textContent = rawText.slice(0, MAX_TEXT_EXTRACT_CHARS);
    const includeDataUrl = file.type === 'text/csv' || getFileExtension(file.name) === 'csv';
    const dataUrl = includeDataUrl ? await readFileAsDataUrl(file) : undefined;
    return {
      id,
      kind: 'file',
      name: file.name,
      mimeType: file.type || 'text/plain',
      sizeBytes: file.size,
      textContent,
      dataUrl,
    };
  }

  if (file.size > MAX_DOC_BYTES) {
    throw new Error(
      `O ficheiro "${file.name}" excede o limite de ${formatFileSize(MAX_DOC_BYTES)}.`,
    );
  }

  const isPdf =
    file.type === 'application/pdf' || getFileExtension(file.name) === 'pdf';
  const dataUrl = isPdf ? await readFileAsDataUrl(file) : undefined;

  return {
    id,
    kind: 'file',
    name: file.name,
    mimeType: file.type || 'application/octet-stream',
    sizeBytes: file.size,
    dataUrl,
  };
}
