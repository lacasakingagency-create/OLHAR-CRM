import { jsPDF } from 'jspdf';
import type { BoardDocument, BoardElement } from '../types/board';

function getBoardBounds(elements: BoardElement[]) {
  if (elements.length === 0) {
    return { minX: 0, minY: 0, maxX: 1200, maxY: 720, width: 1200, height: 720 };
  }
  const pad = 80;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const el of elements) {
    minX = Math.min(minX, el.x);
    minY = Math.min(minY, el.y);
    maxX = Math.max(maxX, el.x + el.width);
    maxY = Math.max(maxY, el.y + el.height);
  }
  return {
    minX: minX - pad,
    minY: minY - pad,
    maxX: maxX + pad,
    maxY: maxY + pad,
    width: Math.max(800, maxX - minX + pad * 2),
    height: Math.max(520, maxY - minY + pad * 2),
  };
}

function escapeXml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const paragraphs = text.split('\n');
  const lines: string[] = [];
  for (const para of paragraphs) {
    const words = para.split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      lines.push('');
      continue;
    }
    let current = words[0];
    for (let i = 1; i < words.length; i++) {
      const next = `${current} ${words[i]}`;
      if (ctx.measureText(next).width <= maxWidth) {
        current = next;
      } else {
        lines.push(current);
        current = words[i];
      }
    }
    lines.push(current);
  }
  return lines;
}

function renderBoardToCanvas(board: BoardDocument, scale = 1.5): HTMLCanvasElement {
  const bounds = getBoardBounds(board.elements);
  const canvas = document.createElement('canvas');
  canvas.width = Math.min(4096, Math.round(bounds.width * scale));
  canvas.height = Math.min(4096, Math.round(bounds.height * scale));
  const ctx = canvas.getContext('2d')!;
  const actualScale = canvas.width / bounds.width;

  ctx.scale(actualScale, actualScale);

  // Background
  ctx.fillStyle = '#FCFBF6';
  ctx.fillRect(0, 0, bounds.width, bounds.height);

  // Subtle dot grid
  ctx.fillStyle = '#D8CFC2';
  for (let gx = 20; gx < bounds.width; gx += 32) {
    for (let gy = 20; gy < bounds.height; gy += 32) {
      ctx.beginPath();
      ctx.arc(gx, gy, 1.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }

  ctx.save();
  ctx.translate(-bounds.minX, -bounds.minY);

  // Draw connectors
  for (const conn of board.connectors) {
    const from = board.elements.find((e) => e.id === conn.fromId);
    const to = board.elements.find((e) => e.id === conn.toId);
    if (!from || !to) continue;
    const x1 = from.x + from.width / 2;
    const y1 = from.y + from.height / 2;
    const x2 = to.x + to.width / 2;
    const y2 = to.y + to.height / 2;

    ctx.strokeStyle = conn.color || '#6A381F';
    ctx.lineWidth = 2.2;
    if (conn.dashed) ctx.setLineDash([7, 5]);
    else ctx.setLineDash([]);
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    if (conn.style === 'bezier') {
      const mx = (x1 + x2) / 2;
      ctx.bezierCurveTo(mx, y1, mx, y2, x2, y2);
    } else if (conn.style === 'orthogonal') {
      const my = (y1 + y2) / 2;
      ctx.lineTo(x1, my);
      ctx.lineTo(x2, my);
      ctx.lineTo(x2, y2);
    } else {
      ctx.lineTo(x2, y2);
    }
    ctx.stroke();
    ctx.setLineDash([]);

    if (conn.label) {
      const lx = (x1 + x2) / 2;
      const ly = (y1 + y2) / 2;
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(lx - 26, ly - 10, 52, 20);
      ctx.fillStyle = '#6A381F';
      ctx.font = '600 11px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(conn.label, lx, ly + 4);
      ctx.textAlign = 'left';
    }
  }

  // Draw elements sorted by zIndex
  const sorted = [...board.elements].sort((a, b) => a.zIndex - b.zIndex);
  for (const el of sorted) {
    const r = el.type === 'mindmap' ? 16 : 12;
    ctx.fillStyle = el.color || '#FFFFB3';
    ctx.strokeStyle = el.borderColor || 'rgba(106,56,31,0.28)';
    ctx.lineWidth = el.type === 'frame' ? 2 : 1.5;

    if (el.type === 'frame') {
      ctx.setLineDash([8, 6]);
    }
    ctx.beginPath();
    ctx.roundRect(el.x, el.y, el.width, el.height, r);
    ctx.fill();
    ctx.stroke();
    ctx.setLineDash([]);

    const fg = el.textColor || (el.color.toUpperCase() === '#6A381F' ? '#FFFFB3' : '#2D1A0E');
    ctx.fillStyle = fg;
    ctx.font = '700 14px sans-serif';
    const titleLines = wrapLines(ctx, el.title || '', el.width - 28).slice(0, 2);
    let ty = el.y + 26;
    for (const line of titleLines) {
      ctx.fillText(line, el.x + 14, ty);
      ty += 18;
    }

    ctx.font = '400 12px sans-serif';
    ctx.globalAlpha = 0.88;
    if (el.type === 'kanban' && el.meta?.columns) {
      const colW = (el.width - 28 - (el.meta.columns.length - 1) * 10) / Math.max(1, el.meta.columns.length);
      el.meta.columns.forEach((col, ci) => {
        const cx = el.x + 14 + ci * (colW + 10);
        const cy = ty + 8;
        ctx.fillStyle = col.color || '#F5EFE6';
        ctx.fillRect(cx, cy, colW, 24);
        ctx.fillStyle = '#2D1A0E';
        ctx.font = '700 11px sans-serif';
        ctx.fillText(col.title, cx + 8, cy + 16);
        let cardY = cy + 32;
        ctx.font = '400 11px sans-serif';
        col.cards.slice(0, 6).forEach((card) => {
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(cx, cardY, colW, 28);
          ctx.strokeStyle = 'rgba(0,0,0,0.1)';
          ctx.strokeRect(cx, cardY, colW, 28);
          ctx.fillStyle = '#2D1A0E';
          ctx.fillText(card.title.slice(0, 26), cx + 6, cardY + 18);
          cardY += 34;
        });
      });
    } else if (el.type === 'table' && el.meta?.headers && el.meta?.rows) {
      const cols = el.meta.headers.length;
      const cellW = (el.width - 28) / Math.max(1, cols);
      let rowY = ty + 10;
      ctx.fillStyle = '#6A381F';
      ctx.fillRect(el.x + 14, rowY, el.width - 28, 26);
      ctx.fillStyle = '#FFFFB3';
      ctx.font = '700 11px sans-serif';
      el.meta.headers.forEach((h, ci) => {
        ctx.fillText(h.slice(0, 18), el.x + 20 + ci * cellW, rowY + 17);
      });
      rowY += 26;
      ctx.font = '400 11px sans-serif';
      el.meta.rows.slice(0, 8).forEach((row, ri) => {
        ctx.fillStyle = ri % 2 === 0 ? '#FFFFFF' : '#F9F6F0';
        ctx.fillRect(el.x + 14, rowY, el.width - 28, 24);
        ctx.fillStyle = '#2D1A0E';
        row.forEach((cell, ci) => {
          ctx.fillText(String(cell).slice(0, 18), el.x + 20 + ci * cellW, rowY + 16);
        });
        rowY += 24;
      });
    } else if (el.type === 'timeline' && el.meta?.milestones) {
      let my = ty + 12;
      const barAreaX = el.x + 180;
      const barAreaW = Math.max(120, el.width - 205);
      el.meta.milestones.slice(0, 7).forEach((ms) => {
        ctx.fillStyle = '#2D1A0E';
        ctx.font = '600 11px sans-serif';
        ctx.fillText(ms.title.slice(0, 22), el.x + 14, my + 14);
        ctx.fillStyle = '#EDE7DF';
        ctx.fillRect(barAreaX, my, barAreaW, 20);
        const bx = barAreaX + (ms.startPct / 100) * barAreaW;
        const bw = Math.max(18, (ms.durationPct / 100) * barAreaW);
        ctx.fillStyle = ms.color || '#6A381F';
        ctx.fillRect(bx, my, Math.min(bw, barAreaX + barAreaW - bx), 20);
        my += 32;
      });
    } else {
      const contentLines = wrapLines(ctx, el.content || '', el.width - 28).slice(0, 8);
      for (const line of contentLines) {
        if (ty > el.y + el.height - 14) break;
        ctx.fillStyle = fg;
        ctx.fillText(line, el.x + 14, ty);
        ty += 16;
      }
    }
    ctx.globalAlpha = 1;
  }

  ctx.restore();

  // Footer attribution
  ctx.fillStyle = 'rgba(106,56,31,0.7)';
  ctx.font = '600 11px sans-serif';
  ctx.fillText(
    `ABIZMAR BOARD · ${board.title} · ${new Date().toLocaleDateString('pt-PT')}`,
    18,
    bounds.height - 14,
  );

  return canvas;
}

export function exportBoardAsPng(board: BoardDocument): void {
  const canvas = renderBoardToCanvas(board, 1.5);
  const link = document.createElement('a');
  link.download = `${slugify(board.title)}.png`;
  link.href = canvas.toDataURL('image/png');
  link.click();
}

export function exportBoardAsSvg(board: BoardDocument): void {
  const bounds = getBoardBounds(board.elements);
  const connectorSvg = board.connectors
    .map((c) => {
      const from = board.elements.find((e) => e.id === c.fromId);
      const to = board.elements.find((e) => e.id === c.toId);
      if (!from || !to) return '';
      const x1 = from.x + from.width / 2;
      const y1 = from.y + from.height / 2;
      const x2 = to.x + to.width / 2;
      const y2 = to.y + to.height / 2;
      return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" stroke="${escapeXml(c.color || '#6A381F')}" stroke-width="2" />`;
    })
    .join('\n');

  const elementsSvg = [...board.elements]
    .sort((a, b) => a.zIndex - b.zIndex)
    .map((el) => {
      const fg = el.textColor || (el.color.toUpperCase() === '#6A381F' ? '#FFFFB3' : '#2D1A0E');
      return `<g>
  <rect x="${el.x}" y="${el.y}" width="${el.width}" height="${el.height}" rx="12" fill="${escapeXml(el.color)}" stroke="#6A381F" stroke-opacity="0.28" stroke-width="1.5" />
  <text x="${el.x + 14}" y="${el.y + 26}" font-family="sans-serif" font-size="14" font-weight="700" fill="${escapeXml(fg)}">${escapeXml(el.title.split('\n')[0] || '')}</text>
  <text x="${el.x + 14}" y="${el.y + 48}" font-family="sans-serif" font-size="12" fill="${escapeXml(fg)}">${escapeXml((el.content || '').slice(0, 80))}</text>
</g>`;
    })
    .join('\n');

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="${bounds.minX} ${bounds.minY} ${bounds.width} ${bounds.height}" width="${bounds.width}" height="${bounds.height}">
  <rect x="${bounds.minX}" y="${bounds.minY}" width="${bounds.width}" height="${bounds.height}" fill="#FCFBF6" />
  ${connectorSvg}
  ${elementsSvg}
</svg>`;

  const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = `${slugify(board.title)}.svg`;
  link.href = url;
  link.click();
  URL.revokeObjectURL(url);
}

export function exportBoardAsPdf(board: BoardDocument): void {
  const canvas = renderBoardToCanvas(board, 1.4);
  const imgData = canvas.toDataURL('image/png');
  const isLandscape = canvas.width >= canvas.height;
  const pdf = new jsPDF({
    orientation: isLandscape ? 'landscape' : 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageW = pdf.internal.pageSize.getWidth();
  const pageH = pdf.internal.pageSize.getHeight();
  const margin = 28;
  const availW = pageW - margin * 2;
  const availH = pageH - margin * 2 - 28;

  pdf.setFontSize(13);
  pdf.setTextColor(106, 56, 31);
  pdf.text(`ABIZMAR BOARD — ${board.title}`, margin, margin + 10);

  const ratio = Math.min(availW / canvas.width, availH / canvas.height);
  const drawW = canvas.width * ratio;
  const drawH = canvas.height * ratio;
  pdf.addImage(imgData, 'PNG', margin, margin + 22, drawW, drawH);

  // Page 2: Element & comments summary
  pdf.addPage();
  pdf.setFontSize(14);
  pdf.setTextColor(106, 56, 31);
  pdf.text('Resumo de Elementos & Comentários', margin, margin + 12);

  let y = margin + 36;
  pdf.setFontSize(9.5);
  pdf.setTextColor(45, 26, 14);
  for (const el of board.elements.slice(0, 45)) {
    if (y > pageH - 40) {
      pdf.addPage();
      y = margin + 18;
    }
    const line = `[${el.type.toUpperCase()}] ${el.title.replace(/\n/g, ' ')} — ${(el.content || '').replace(/\n/g, ' ').slice(0, 95)}`;
    pdf.text(line, margin, y);
    y += 16;
  }

  if (board.comments.length > 0) {
    y += 12;
    pdf.setFontSize(12);
    pdf.setTextColor(106, 56, 31);
    pdf.text(`Comentários (${board.comments.length})`, margin, y);
    y += 18;
    pdf.setFontSize(9);
    pdf.setTextColor(45, 26, 14);
    for (const c of board.comments.slice(0, 30)) {
      if (y > pageH - 40) {
        pdf.addPage();
        y = margin + 18;
      }
      pdf.text(`${c.authorName}: ${c.text.slice(0, 110)}`, margin, y);
      y += 14;
    }
  }

  pdf.save(`${slugify(board.title)}.pdf`);
}

export function exportBoardAsJson(board: BoardDocument): void {
  const blob = new Blob([JSON.stringify(board, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.download = `${slugify(board.title)}.json`;
  link.href = url;
  link.click();
  URL.revokeObjectURL(url);
}

function slugify(input: string): string {
  return (
    input
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '') || 'abizmar-board'
  );
}
