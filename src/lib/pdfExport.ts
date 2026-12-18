import jsPDF, { GState } from 'jspdf';
import autoTable, { type CellInput, type RowInput, type UserOptions } from 'jspdf-autotable';
import type { Product, ServiceOrder, Transaction } from '../context/AppContext';
import {
  DAY_MS,
  SERIES_DARK,
  isBilledOS,
  osAmount,
  osBilledDate,
  parseDate,
  startOfDayAgo,
} from '../components/dashboard/utils';

// ---------------------------------------------------------------------------
// Base visual compartilhada por todos os relatórios (A4, mm) — estilo Glassmorphism + cabeçalho azul
// ---------------------------------------------------------------------------

type RGB = [number, number, number];

const C = {
  pageBg: [19, 22, 30] as RGB,        // fundo meio preto claro (grafite escuro)
  cardBg: [30, 36, 49] as RGB,        // base translúcida dos cartões/painéis de vidro
  tableRow: [28, 33, 45] as RGB,      // linha base da tabela
  zebra: [35, 42, 56] as RGB,         // linhas alternadas da tabela
  groupBg: [43, 55, 78] as RGB,       // linhas de agrupamento (categoria / dia)
  footBg: [27, 56, 114] as RGB,       // rodapé de totais das tabelas
  bg: [30, 36, 49] as RGB,            // caixas de aviso
  track: [52, 62, 82] as RGB,         // trilho de barras horizontais
  border: [74, 88, 114] as RGB,       // divisórias e bordas sutis
  heading: [255, 255, 255] as RGB,    // títulos e valores principais
  text: [241, 245, 249] as RGB,       // texto principal de alta leitura
  muted: [203, 213, 225] as RGB,      // rótulos, subtítulos e colunas secundárias
  faint: [156, 169, 189] as RGB,      // notas discretas e eixos
  headerBlue: [26, 70, 204] as RGB,   // faixa azul principal do cabeçalho
  headerAccent: [96, 165, 250] as RGB,// filete azul-claro luminoso abaixo do cabeçalho
  headerBox: [23, 62, 173] as RGB,    // base da caixa de emissão/filtro no cabeçalho
  headerLine: [125, 182, 255] as RGB, // borda luminosa no cabeçalho
  headerMuted: [219, 234, 254] as RGB,// rótulos claros sobre o azul
  blue: [96, 165, 250] as RGB,        // azul luminoso para gráficos e destaques
  brand: [52, 211, 153] as RGB,       // verde esmeralda de destaque
  green: [74, 222, 128] as RGB,       // entradas / normal / positivo
  red: [248, 113, 113] as RGB,        // alertas / esgotado / saídas
  amber: [251, 191, 36] as RGB,       // crítico / manutenção
  redBg: [64, 28, 38] as RGB,         // base escura avermelhada para vidro crítico
  redBorder: [248, 113, 113] as RGB,  // borda luminosa de alerta crítico
};

const M = 12; // margem lateral
const TOP_CONT = 20; // topo das páginas de continuação

export interface StoreInfo {
  storeName?: string;
  contactPhone?: string;
  contactEmail?: string;
  address?: string;
}

const brl = (val: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(val || 0);
const brlShort = (val: number) =>
  new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL', notation: 'compact', maximumFractionDigits: 1 }).format(val || 0);
const num = (val: number) => (val || 0).toLocaleString('pt-BR');

const dateTime = (ts: unknown) =>
  parseDate(ts)?.toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) ?? '-';

const hexToRgb = (hex: string): RGB => {
  const h = hex.replace('#', '');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
};

const setText = (doc: jsPDF, size: number, style: 'normal' | 'bold', color: RGB) => {
  doc.setFont('helvetica', style);
  doc.setFontSize(size);
  doc.setTextColor(...color);
};

/** Corta o texto com reticências para caber na largura. */
const fit = (doc: jsPDF, text: string, maxW: number) => {
  if (doc.getTextWidth(text) <= maxW) return text;
  let t = text;
  while (t.length > 1 && doc.getTextWidth(`${t}…`) > maxW) t = t.slice(0, -1);
  return `${t}…`;
};

const pageW = (doc: jsPDF) => doc.internal.pageSize.getWidth();
const pageH = (doc: jsPDF) => doc.internal.pageSize.getHeight();

/** Executa desenhos com opacidade de preenchimento e contorno no PDF e restaura para 1. */
const withAlpha = (doc: jsPDF, opacity: number, fn: () => void, strokeOpacity = opacity) => {
  doc.setGState(new GState({ opacity, 'stroke-opacity': strokeOpacity }));
  try {
    fn();
  } finally {
    doc.setGState(new GState({ opacity: 1, 'stroke-opacity': 1 }));
  }
};

/** Halo radial suave em 12 camadas para iluminar o fundo atrás dos cartões de vidro sem degraus visíveis. */
const drawGlow = (doc: jsPDF, cx: number, cy: number, maxR: number, color: RGB, peakOpacity = 0.14) => {
  const steps = 12;
  for (let i = steps; i >= 1; i--) {
    const r = (maxR * i) / steps;
    withAlpha(doc, peakOpacity / steps, () => {
      doc.setFillColor(...color);
      doc.circle(cx, cy, r, 'F');
    });
  }
};

/** Gradiente horizontal suave (24 fatias) sem degraus visíveis. */
const fillHorizontalGradient = (doc: jsPDF, x: number, y: number, w: number, h: number, from: RGB, to: RGB) => {
  const steps = 24;
  const sw = w / steps;
  for (let i = 0; i < steps; i++) {
    const t = i / (steps - 1);
    doc.setFillColor(
      Math.round(from[0] + (to[0] - from[0]) * t),
      Math.round(from[1] + (to[1] - from[1]) * t),
      Math.round(from[2] + (to[2] - from[2]) * t),
    );
    doc.rect(x + i * sw, y, sw + 0.3, h, 'F');
  }
};

/** Superfície Glassmorphism limpa: sombra difusa, vidro fosco translúcido, borda fina translúcida e brilho especular sutil no topo. */
const glassRect = (
  doc: jsPDF,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: number,
  opts?: {
    base?: RGB;
    baseOpacity?: number;
    tint?: RGB;
    tintOpacity?: number;
    border?: RGB;
    borderOpacity?: number;
    topGlowOpacity?: number;
    shadow?: boolean;
  },
) => {
  const base = opts?.base ?? C.cardBg;
  const tint = opts?.tint ?? [255, 255, 255];
  const border = opts?.border ?? [255, 255, 255];

  if (opts?.shadow !== false) {
    withAlpha(doc, 0.18, () => {
      doc.setFillColor(4, 6, 12);
      doc.roundedRect(x + 0.3, y + 0.9, w, h, radius, radius, 'F');
    });
  }

  // Base fosca translúcida (deixa os halos do fundo transparecerem de forma suave)
  withAlpha(doc, opts?.baseOpacity ?? 0.72, () => {
    doc.setFillColor(...base);
    doc.roundedRect(x, y, w, h, radius, radius, 'F');
  });

  // Véu vítreo uniforme (sem corte horizontal no meio do cartão)
  withAlpha(doc, opts?.tintOpacity ?? 0.045, () => {
    doc.setFillColor(...tint);
    doc.roundedRect(x, y, w, h, radius, radius, 'F');
  });

  // Borda fina translúcida de vidro
  withAlpha(doc, 1, () => {
    doc.setDrawColor(...border);
    doc.setLineWidth(0.22);
    doc.roundedRect(x, y, w, h, radius, radius, 'S');
  }, opts?.borderOpacity ?? 0.12);

  // Reflexo especular delicado apenas na aresta superior
  withAlpha(doc, 1, () => {
    doc.setDrawColor(255, 255, 255);
    doc.setLineWidth(0.22);
    doc.line(x + radius, y + 0.15, x + w - radius, y + 0.15);
  }, opts?.topGlowOpacity ?? 0.22);
};

/** Pinta o fundo escuro (meio preto claro) com auras luminosas suaves para o efeito vidro. */
const paintPageBg = (doc: jsPDF) => {
  const W = pageW(doc);
  const H = pageH(doc);
  doc.setFillColor(...C.pageBg);
  doc.rect(0, 0, W, H, 'F');

  const scale = Math.min(W, H);
  drawGlow(doc, W * 0.12, H * 0.22, scale * 0.48, [37, 99, 235], 0.18);  // azul royal topo-esquerda
  drawGlow(doc, W * 0.88, H * 0.25, scale * 0.44, [99, 102, 241], 0.14); // índigo topo-direita
  drawGlow(doc, W * 0.50, H * 0.88, scale * 0.46, [14, 165, 233], 0.11); // ciano suave na base
};

/** Cria o documento já pintando o fundo escuro na 1ª página e em todas as próximas (inclusive quebras do autoTable). */
const newDoc = (orientation: 'landscape' | 'portrait' = 'landscape') => {
  const doc = new jsPDF({ orientation, unit: 'mm', format: 'a4' });
  paintPageBg(doc);
  const origAddPage = doc.addPage.bind(doc);
  doc.addPage = ((...args: Parameters<jsPDF['addPage']>) => {
    const res = origAddPage(...args);
    paintPageBg(doc);
    return res;
  }) as typeof doc.addPage;
  return doc;
};

// Logo LocAgora (1958×558). Aguarda o carregamento antes de montar o PDF para garantir a logo já no 1º clique.
const LOGO_RATIO = 1958 / 558;
const logoImg = typeof Image !== 'undefined' ? Object.assign(new Image(), { src: '/brand/locagora-logo.png' }) : null;

const ensureLogoLoaded = (): Promise<void> => {
  if (!logoImg || (logoImg.complete && logoImg.naturalWidth > 0)) return Promise.resolve();
  return new Promise(resolve => {
    const done = () => { clearTimeout(timer); resolve(); };
    const timer = setTimeout(done, 1500);
    logoImg.addEventListener('load', done, { once: true });
    logoImg.addEventListener('error', done, { once: true });
  });
};

/** Logo da LocAgora numa cápsula branca limpa, igual em todos os relatórios. */
const drawLogo = (doc: jsPDF, x: number, y: number, w: number, h: number) => {
  withAlpha(doc, 0.20, () => {
    doc.setFillColor(10, 20, 55);
    doc.roundedRect(x + 0.3, y + 0.7, w, h, 2.2, 2.2, 'F');
  });
  doc.setFillColor(255, 255, 255);
  doc.roundedRect(x, y, w, h, 2.2, 2.2, 'F');
  if (logoImg?.complete && logoImg.naturalWidth) {
    const lw = w - 6;
    const lh = lw / LOGO_RATIO;
    doc.addImage(logoImg, 'PNG', x + 3, y + (h - lh) / 2, lw, lh);
    return;
  }
  setText(doc, 12, 'bold', C.headerBlue);
  doc.text('LocAgora', x + w / 2, y + h / 2 + 0.6, { align: 'center' });
  setText(doc, 5.5, 'bold', [16, 163, 110]);
  doc.text('M E C Â N I C A', x + w / 2, y + h / 2 + 5, { align: 'center' });
};

/** Cabeçalho da primeira página: faixa azul em degradê suave com logo, título e caixa de vidro fosco. */
const drawHeader = (doc: jsPDF, store: StoreInfo, title: string, filterLabel?: string) => {
  const W = pageW(doc);
  const name = store.storeName || 'LocAgora Mecânica';
  const bandH = 31;

  // Degradê horizontal suave de azul profundo -> azul royal -> azul luminoso
  fillHorizontalGradient(doc, 0, 0, W, bandH, [20, 52, 164], [37, 99, 235]);

  // Filete fino luminoso na base do cabeçalho
  doc.setFillColor(...C.headerAccent);
  doc.rect(0, bandH, W, 0.7, 'F');

  drawLogo(doc, M, 6.5, 38, 18);

  // Caixa da direita em vidro fosco: emissão e filtro/base
  const boxW = 66;
  const boxX = W - M - boxW;
  glassRect(doc, boxX, 7, boxW, 17, 2.4, {
    base: [15, 38, 115],
    baseOpacity: 0.38,
    tint: [255, 255, 255],
    tintOpacity: 0.08,
    border: [255, 255, 255],
    borderOpacity: 0.22,
    topGlowOpacity: 0.30,
    shadow: false,
  });
  const now = new Date();
  const rows: [string, string][] = [
    [filterLabel ? 'FILTRO' : 'BASE', filterLabel || name],
    ['EMISSÃO', `${now.toLocaleDateString('pt-BR')}, ${now.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`],
  ];
  rows.forEach(([k, v], i) => {
    setText(doc, 6.3, 'bold', C.headerMuted);
    doc.text(k, boxX + 4, 13.5 + i * 6);
    setText(doc, 7.8, 'bold', [255, 255, 255]);
    doc.text(fit(doc, v, boxW - 26), boxX + 22, 13.5 + i * 6);
  });

  // Centro: sobretítulo azul-gelo, título branco e contatos
  const tx = M + 44;
  const tw = boxX - 6 - tx;
  setText(doc, 7, 'bold', C.headerMuted);
  doc.text(fit(doc, `${name.toUpperCase()}  |  RELATÓRIO`, tw), tx, 11.5);
  setText(doc, 14.5, 'bold', [255, 255, 255]);
  doc.text(fit(doc, title, tw), tx, 18.6);
  const contact = [store.address?.replace(/\s+/g, ' '), store.contactPhone, store.contactEmail].filter(Boolean).join('   |   ');
  if (contact) {
    setText(doc, 7.2, 'normal', [219, 234, 254]);
    doc.text(fit(doc, contact, tw), tx, 24.2);
  }
  return bandH + 9;
};

/** Cabeçalho reduzido das páginas seguintes: faixa fina azul em degradê com logo e título. */
const drawCompactHeader = (doc: jsPDF, store: StoreInfo, title: string) => {
  const W = pageW(doc);
  fillHorizontalGradient(doc, 0, 0, W, 12, [20, 52, 164], [37, 99, 235]);
  doc.setFillColor(...C.headerAccent);
  doc.rect(0, 12, W, 0.55, 'F');
  let textX = M;
  if (logoImg?.complete && logoImg.naturalWidth) {
    const lh = 5.4;
    const lw = lh * LOGO_RATIO;
    doc.setFillColor(255, 255, 255);
    doc.roundedRect(M, 2.2, lw + 3.2, 7.6, 1.4, 1.4, 'F');
    doc.addImage(logoImg, 'PNG', M + 1.6, 3.3, lw, lh);
    textX = M + lw + 6.5;
  }
  setText(doc, 8.5, 'bold', [255, 255, 255]);
  doc.text(store.storeName || 'LocAgora Mecânica', textX, 7.6);
  setText(doc, 8, 'normal', C.headerMuted);
  doc.text(title, W - M, 7.6, { align: 'right' });
};

/** Rodapé com "Página X de Y" em todas as páginas e salva o arquivo. */
const finalize = (doc: jsPDF, store: StoreInfo, label: string, filePrefix: string) => {
  const W = pageW(doc);
  const H = pageH(doc);
  const total = doc.getNumberOfPages();
  for (let i = 1; i <= total; i++) {
    doc.setPage(i);
    doc.setDrawColor(...C.border);
    doc.setLineWidth(0.25);
    doc.line(M, H - 10, W - M, H - 10);
    setText(doc, 7, 'normal', C.muted);
    doc.text(`${store.storeName || 'LocAgora Mecânica'}   |   ${label}   |   Documento gerado pelo sistema`, M, H - 6);
    setText(doc, 7, 'bold', C.text);
    doc.text(`Página ${i} de ${total}`, W - M, H - 6, { align: 'right' });
  }
  const slug = (store.storeName || 'munago').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_');
  doc.save(`${filePrefix}_${slug}_${new Date().toLocaleDateString('sv-SE')}.pdf`);
};

/** Estilo de tabela escuro com cabeçalho azul, linhas legíveis e zebra suave. */
const tableBase = (doc: jsPDF, store: StoreInfo, title: string): Partial<UserOptions> => ({
  theme: 'plain',
  styles: {
    font: 'helvetica',
    fontSize: 7.5,
    cellPadding: { top: 1.6, bottom: 1.6, left: 2, right: 2 },
    fillColor: C.tableRow,
    textColor: C.text,
    lineColor: C.border,
    lineWidth: 0.15,
    overflow: 'ellipsize',
  },
  headStyles: {
    fillColor: C.headerBlue,
    textColor: [255, 255, 255],
    fontStyle: 'bold',
    fontSize: 7.3,
    lineColor: C.headerLine,
    lineWidth: 0.15,
    cellPadding: { top: 2.5, bottom: 2.5, left: 2, right: 2 },
  },
  footStyles: { fillColor: C.footBg, textColor: [255, 255, 255], fontStyle: 'bold', lineWidth: 0.15, lineColor: C.headerLine },
  alternateRowStyles: { fillColor: C.zebra },
  margin: { left: M, right: M, top: TOP_CONT, bottom: 16 },
  showHead: 'everyPage',
  showFoot: 'lastPage',
  didDrawPage: () => {
    if (doc.getCurrentPageInfo().pageNumber > 1) drawCompactHeader(doc, store, title);
  },
});

/** O autotable não aplica o alinhamento da coluna ao cabeçalho/rodapé; copia aqui. */
const table = (doc: jsPDF, opts: UserOptions) => {
  const own = opts.didParseCell;
  autoTable(doc, {
    ...opts,
    didParseCell: data => {
      if (data.section !== 'body' && !(data.cell.raw && typeof data.cell.raw === 'object' && 'styles' in (data.cell.raw as object))) {
        const col = (opts.columnStyles as Record<number, { halign?: 'left' | 'center' | 'right' }> | undefined)?.[data.column.index];
        if (col?.halign) data.cell.styles.halign = col.halign;
      }
      own?.(data);
    },
  });
};

const lastY = (doc: jsPDF) => (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable?.finalY ?? 30;

/** Título de seção; quebra a página se não couber o título + algumas linhas. */
const sectionTitle = (doc: jsPDF, store: StoreInfo, reportTitle: string, y: number, title: string, subtitle?: string) => {
  if (y > pageH(doc) - 45) {
    doc.addPage();
    drawCompactHeader(doc, store, reportTitle);
    y = TOP_CONT;
  }
  doc.setFillColor(...C.blue);
  doc.roundedRect(M, y, 1.4, 6, 0.6, 0.6, 'F');
  setText(doc, 11, 'bold', C.heading);
  doc.text(title, M + 4, y + 4.6);
  if (subtitle) {
    const tw = doc.getTextWidth(title);
    setText(doc, 7.5, 'normal', C.muted);
    doc.text(fit(doc, subtitle, pageW(doc) - 2 * M - tw - 12), pageW(doc) - M, y + 4.6, { align: 'right' });
  }
  return y + 9;
};

const card = (
  doc: jsPDF, x: number, y: number, w: number, h: number,
  label: string, value: string, sub?: string, tone: 'default' | 'alert' = 'default', accent: RGB = C.blue,
) => {
  const alert = tone === 'alert';
  const dotColor = alert ? C.red : accent;

  glassRect(doc, x, y, w, h, 2.4, {
    base: alert ? C.redBg : C.cardBg,
    baseOpacity: alert ? 0.72 : 0.72,
    tint: alert ? C.red : [255, 255, 255],
    tintOpacity: alert ? 0.08 : 0.04,
    border: alert ? C.redBorder : [255, 255, 255],
    borderOpacity: alert ? 0.30 : 0.11,
    topGlowOpacity: alert ? 0.22 : 0.20,
  });

  // Ponto indicador limpo ao lado do rótulo
  doc.setFillColor(...dotColor);
  doc.circle(x + 4.8, y + 5.5, 0.85, 'F');

  setText(doc, 6.5, 'bold', alert ? C.red : C.muted);
  doc.text(fit(doc, label.toUpperCase(), w - 12), x + 7.4, y + 6.3);
  const big = h >= 18;
  setText(doc, big ? 14 : 10.5, 'bold', alert ? C.red : C.heading);
  doc.text(fit(doc, value, w - 8), x + 4.2, y + (big ? 13.4 : 11.2));
  if (sub && big) {
    setText(doc, 6.6, 'normal', C.muted);
    doc.text(fit(doc, sub, w - 8), x + 4.2, y + 18.2);
  }
};

/** Moldura de painel em estilo Glassmorphism. Devolve a área interna. */
const panel = (doc: jsPDF, x: number, y: number, w: number, h: number, title: string, subtitle?: string) => {
  glassRect(doc, x, y, w, h, 2.4, {
    base: C.cardBg,
    baseOpacity: 0.70,
    tint: [255, 255, 255],
    tintOpacity: 0.035,
    border: [255, 255, 255],
    borderOpacity: 0.10,
    topGlowOpacity: 0.18,
  });
  setText(doc, 8.5, 'bold', C.heading);
  doc.text(title, x + 4.2, y + 6.2);
  if (subtitle) {
    setText(doc, 6.8, 'normal', C.muted);
    doc.text(subtitle, x + w - 4.2, y + 6.2, { align: 'right' });
  }
  withAlpha(doc, 1, () => {
    doc.setDrawColor(255, 255, 255);
    doc.setLineWidth(0.18);
    doc.line(x + 3.5, y + 8.3, x + w - 3.5, y + 8.3);
  }, 0.07);
  return { x: x + 4.2, y: y + 10.5, w: w - 8.4, h: h - 13.5 };
};

const emptyNote = (doc: jsPDF, box: { x: number; y: number; w: number; h: number }, text: string) => {
  setText(doc, 7.5, 'normal', C.faint);
  doc.text(text, box.x + box.w / 2, box.y + box.h / 2, { align: 'center' });
};

/** Lista de barras horizontais: rótulo, valor à direita e barra proporcional. */
const hBars = (
  doc: jsPDF,
  box: { x: number; y: number; w: number; h: number },
  rows: { label: string; value: number; valueLabel: string; color?: RGB }[],
  emptyText: string,
) => {
  if (!rows.length || rows.every(r => r.value <= 0)) return emptyNote(doc, box, emptyText);
  const max = Math.max(...rows.map(r => r.value), 1);
  const rowH = Math.min(8, box.h / rows.length);
  rows.forEach((r, i) => {
    const y = box.y + i * rowH;
    setText(doc, 7, 'bold', C.text);
    const valW = doc.getTextWidth(r.valueLabel);
    doc.text(r.valueLabel, box.x + box.w, y + 3, { align: 'right' });
    setText(doc, 7, 'normal', C.text);
    doc.text(fit(doc, r.label, box.w - valW - 4), box.x, y + 3);
    doc.setFillColor(...C.track);
    doc.roundedRect(box.x, y + 4.4, box.w, 1.6, 0.8, 0.8, 'F');
    doc.setFillColor(...(r.color || C.blue));
    doc.roundedRect(box.x, y + 4.4, Math.max(1.6, (r.value / max) * box.w), 1.6, 0.8, 0.8, 'F');
  });
};

// ---------------------------------------------------------------------------
// Tabelas reutilizadas
// ---------------------------------------------------------------------------

const stockStatus = (p: Product) => ((p.quantity || 0) <= 0 ? 'Esgotado' : (p.quantity || 0) <= (p.minQuantity || 0) ? 'Crítico' : 'Normal');

const inventoryTable = (doc: jsPDF, store: StoreInfo, title: string, products: Product[], startY: number) => {
  // Agrupa por categoria: uma linha de título por grupo + itens em ordem alfabética
  const byCat = new Map<string, Product[]>();
  [...products]
    .sort((a, b) => (a.name || '').localeCompare(b.name || '', 'pt-BR'))
    .forEach(p => {
      const cat = p.category || 'Geral';
      byCat.set(cat, [...(byCat.get(cat) || []), p]);
    });

  const body: RowInput[] = [];
  let totalQty = 0;
  let totalValue = 0;
  Array.from(byCat.entries())
    .sort((a, b) => a[0].localeCompare(b[0], 'pt-BR'))
    .forEach(([cat, items]) => {
      const catValue = items.reduce((a, p) => a + (p.price || 0) * (p.quantity || 0), 0);
      body.push([
        { content: `${cat}  ·  ${items.length} ${items.length === 1 ? 'item' : 'itens'}`, colSpan: 6, styles: { fontStyle: 'bold', fillColor: C.groupBg, textColor: C.heading } },
        { content: brl(catValue), colSpan: 2, styles: { fontStyle: 'bold', halign: 'right', fillColor: C.groupBg, textColor: C.headerMuted } },
      ]);
      items.forEach(p => {
        const value = (p.price || 0) * (p.quantity || 0);
        totalQty += p.quantity || 0;
        totalValue += value;
        body.push([p.sku || '-', p.name || 'Sem nome', num(p.quantity), num(p.minQuantity), brl(p.price || 0), brl(value), stockStatus(p), p.supplier || '-']);
      });
    });

  table(doc, {
    ...tableBase(doc, store, title),
    startY,
    head: [['SKU', 'Produto', 'Qtd.', 'Mín.', 'Unitário', 'Valor em estoque', 'Situação', 'Fornecedor']],
    body,
    foot: [[
      { content: `${products.length} produtos`, colSpan: 2 },
      { content: num(totalQty), styles: { halign: 'right' } },
      '',
      '',
      { content: brl(totalValue), styles: { halign: 'right' } },
      { content: '', colSpan: 2 },
    ]],
    columnStyles: {
      0: { cellWidth: 26, textColor: C.muted },
      1: { cellWidth: 'auto', fontStyle: 'bold' },
      2: { cellWidth: 16, halign: 'right' },
      3: { cellWidth: 14, halign: 'right', textColor: C.muted },
      4: { cellWidth: 26, halign: 'right' },
      5: { cellWidth: 30, halign: 'right', fontStyle: 'bold' },
      6: { cellWidth: 20, halign: 'center' },
      7: { cellWidth: 38, textColor: C.muted },
    },
    didParseCell: data => {
      if (data.section !== 'body' || data.column.index !== 6) return;
      const v = String(data.cell.raw);
      if (v === 'Esgotado') { data.cell.styles.textColor = C.red; data.cell.styles.fontStyle = 'bold'; }
      else if (v === 'Crítico') { data.cell.styles.textColor = C.amber; data.cell.styles.fontStyle = 'bold'; }
      else if (v === 'Normal') data.cell.styles.textColor = C.green;
    },
  });
};

const transactionsTable = (doc: jsPDF, store: StoreInfo, title: string, transactions: Transaction[], startY: number) => {
  const sorted = [...transactions].sort((a, b) => (parseDate(b.timestamp)?.getTime() ?? 0) - (parseDate(a.timestamp)?.getTime() ?? 0));

  // Linha de título por dia, como na tela de Movimentações
  const body: RowInput[] = [];
  let currentDay = '';
  let inQty = 0;
  let outQty = 0;
  sorted.forEach(t => {
    const d = parseDate(t.timestamp);
    const day = d ? d.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }) : 'Sem data';
    if (day !== currentDay) {
      currentDay = day;
      const dayRows = sorted.filter(x => {
        const xd = parseDate(x.timestamp);
        return (xd ? xd.toLocaleDateString('pt-BR', { weekday: 'long', day: '2-digit', month: 'long', year: 'numeric' }) : 'Sem data') === day;
      });
      const dIn = dayRows.filter(x => x.type === 'in').reduce((a, x) => a + (x.quantity || 0), 0);
      const dOut = dayRows.filter(x => x.type === 'out').reduce((a, x) => a + (x.quantity || 0), 0);
      body.push([
        { content: day.charAt(0).toUpperCase() + day.slice(1), colSpan: 3, styles: { fontStyle: 'bold', fillColor: C.groupBg, textColor: C.heading } },
        { content: `+${num(dIn)} / -${num(dOut)}`, colSpan: 3, styles: { fontStyle: 'bold', halign: 'right', fillColor: C.groupBg, textColor: C.headerMuted } },
      ]);
    }
    const isIn = t.type === 'in';
    if (isIn) inQty += t.quantity || 0; else outQty += t.quantity || 0;
    body.push([
      d ? d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' }) : '--:--',
      t.productName || 'Item sem nome',
      isIn ? 'Entrada' : 'Saída',
      `${isIn ? '+' : '-'}${num(t.quantity)}`,
      t.userName || 'Sistema',
      t.reason || '-',
    ]);
  });

  table(doc, {
    ...tableBase(doc, store, title),
    startY,
    head: [['Hora', 'Produto', 'Tipo', 'Qtd.', 'Operador', 'Justificativa']],
    body,
    foot: [[
      { content: `${sorted.length} registros`, colSpan: 3 },
      { content: `+${num(inQty)} / -${num(outQty)}`, styles: { halign: 'right' } },
      { content: `Saldo ${inQty - outQty >= 0 ? '+' : ''}${num(inQty - outQty)}`, colSpan: 2 },
    ]],
    columnStyles: {
      0: { cellWidth: 16, textColor: C.muted },
      1: { cellWidth: 80, fontStyle: 'bold' },
      2: { cellWidth: 20 },
      3: { cellWidth: 20, halign: 'right', fontStyle: 'bold' },
      4: { cellWidth: 40 },
      5: { cellWidth: 'auto', textColor: C.muted },
    },
    didParseCell: data => {
      if (data.section !== 'body' || (data.column.index !== 2 && data.column.index !== 3)) return;
      const raw = String(data.cell.raw);
      if (raw === 'Entrada' || raw.startsWith('+')) data.cell.styles.textColor = C.green;
      else if (raw === 'Saída' || raw.startsWith('-')) data.cell.styles.textColor = C.red;
    },
  });
};

// ---------------------------------------------------------------------------
// Relatório de estoque (tela Almoxarifado)
// ---------------------------------------------------------------------------

export interface ExportInventoryPdfOptions {
  storeName?: string;
  store?: StoreInfo;
  products: Product[];
  filterLabel?: string;
}

export const exportInventoryToPDF = async ({ storeName, store: storeInfo, products, filterLabel }: ExportInventoryPdfOptions) => {
  await ensureLogoLoaded();
  const store: StoreInfo = { ...storeInfo, storeName: storeInfo?.storeName || storeName || 'LocAgora Mecânica' };
  const title = 'Relatório de estoque';
  const doc = newDoc();
  const W = pageW(doc);
  let y = drawHeader(doc, store, title, filterLabel);

  const totalQty = products.reduce((a, p) => a + (p.quantity || 0), 0);
  const totalValue = products.reduce((a, p) => a + (p.price || 0) * (p.quantity || 0), 0);
  const low = products.filter(p => (p.quantity || 0) <= (p.minQuantity || 0));

  const cw = (W - 2 * M - 3 * 4) / 4;
  card(doc, M, y, cw, 21, 'Produtos', num(products.length), `${new Set(products.map(p => p.category || 'Geral')).size} categorias`);
  card(doc, M + (cw + 4), y, cw, 21, 'Unidades em estoque', `${num(totalQty)} un`);
  card(doc, M + 2 * (cw + 4), y, cw, 21, 'Valor em estoque', brl(totalValue), `Média ${brl(products.length ? totalValue / products.length : 0)} por item`);
  card(doc, M + 3 * (cw + 4), y, cw, 21, 'Abaixo do mínimo', `${num(low.length)} itens`, low.length ? 'Precisam de reposição' : 'Nenhuma ruptura', low.length ? 'alert' : 'default');
  y += 26;

  inventoryTable(doc, store, title, products, y);
  finalize(doc, store, title, 'relatorio_estoque');
};

// ---------------------------------------------------------------------------
// Relatório de movimentações (tela Movimentações)
// ---------------------------------------------------------------------------

export interface ExportTransactionsPdfOptions {
  storeName?: string;
  store?: StoreInfo;
  transactions: Transaction[];
  filterLabel?: string;
}

export const exportTransactionsToPDF = async ({ storeName, store: storeInfo, transactions, filterLabel }: ExportTransactionsPdfOptions) => {
  await ensureLogoLoaded();
  const store: StoreInfo = { ...storeInfo, storeName: storeInfo?.storeName || storeName || 'LocAgora Mecânica' };
  const title = 'Relatório de movimentações';
  const doc = newDoc();
  const W = pageW(doc);
  let y = drawHeader(doc, store, title, filterLabel);

  const ins = transactions.filter(t => t.type === 'in');
  const outs = transactions.filter(t => t.type === 'out');
  const inQty = ins.reduce((a, t) => a + (t.quantity || 0), 0);
  const outQty = outs.reduce((a, t) => a + (t.quantity || 0), 0);
  const dates = transactions.map(t => parseDate(t.timestamp)?.getTime()).filter((v): v is number => !!v);
  const period = dates.length
    ? `${new Date(Math.min(...dates)).toLocaleDateString('pt-BR')} a ${new Date(Math.max(...dates)).toLocaleDateString('pt-BR')}`
    : 'Sem registros';

  const cw = (W - 2 * M - 3 * 4) / 4;
  card(doc, M, y, cw, 21, 'Registros', num(transactions.length), period);
  card(doc, M + (cw + 4), y, cw, 21, 'Entradas', `+${num(inQty)} un`, `${ins.length} movimentações`, 'default', C.green);
  card(doc, M + 2 * (cw + 4), y, cw, 21, 'Saídas', `-${num(outQty)} un`, `${outs.length} movimentações`, 'default', C.red);
  card(doc, M + 3 * (cw + 4), y, cw, 21, 'Saldo', `${inQty - outQty >= 0 ? '+' : ''}${num(inQty - outQty)} un`, 'Entradas menos saídas');
  y += 26;

  transactionsTable(doc, store, title, transactions, y);
  finalize(doc, store, title, 'relatorio_movimentacoes');
};

// ---------------------------------------------------------------------------
// Relatório executivo (Monitoramento): 1ª página = painel, depois o detalhe
// ---------------------------------------------------------------------------

export interface ExportExecutivePdfOptions {
  store: StoreInfo;
  products: Product[];
  transactions: Transaction[];
  serviceOrders: ServiceOrder[];
}

const OS_STEPS: { value: ServiceOrder['status']; label: string; color: RGB }[] = [
  { value: 'draft', label: 'Orçamento', color: [180, 192, 208] },
  { value: 'in_progress', label: 'Em manutenção', color: C.amber },
  { value: 'completed', label: 'Aguardando retirada', color: C.blue },
  { value: 'paid', label: 'Pago', color: C.green },
];

export const exportExecutiveReportToPDF = async ({ store, products, transactions, serviceOrders }: ExportExecutivePdfOptions) => {
  await ensureLogoLoaded();
  const title = 'Relatório executivo';
  const doc = newDoc();
  const W = pageW(doc);
  const inner = W - 2 * M;

  // ----- Números -----
  const start30 = startOfDayAgo(29);
  const start60 = startOfDayAgo(59);

  const totalUnits = products.reduce((a, p) => a + (p.quantity || 0), 0);
  const stockValue = products.reduce((a, p) => a + (p.price || 0) * (p.quantity || 0), 0);
  const low = products
    .filter(p => (p.quantity || 0) <= (p.minQuantity || 0))
    .sort((a, b) => ((b.minQuantity || 0) - (b.quantity || 0)) - ((a.minQuantity || 0) - (a.quantity || 0)));
  const healthy = products.length ? Math.round(((products.length - low.length) / products.length) * 100) : 100;

  const revenueDaily = Array(30).fill(0) as number[];
  let revenue = 0;
  let revenuePrev = 0;
  let billedCount = 0;
  serviceOrders.filter(isBilledOS).forEach(os => {
    const d = osBilledDate(os);
    if (!d) return;
    if (d >= start30) {
      const idx = Math.floor((d.getTime() - start30.getTime()) / DAY_MS);
      if (idx >= 0 && idx < 30) revenueDaily[idx] += osAmount(os);
      revenue += osAmount(os);
      billedCount += 1;
    } else if (d >= start60) {
      revenuePrev += osAmount(os);
    }
  });
  const revenueDelta = revenuePrev > 0 ? Math.round(((revenue - revenuePrev) / revenuePrev) * 100) : null;

  const osByStatus = OS_STEPS.map(s => {
    const list = serviceOrders.filter(os => os.status === s.value);
    return { ...s, count: list.length, amount: list.reduce((a, os) => a + osAmount(os), 0) };
  });
  const openOS = serviceOrders.filter(os => os.status === 'draft' || os.status === 'in_progress');
  const openValue = openOS.reduce((a, os) => a + osAmount(os), 0);

  const tx30 = transactions.filter(t => { const d = parseDate(t.timestamp); return d && d >= start30; });
  const in30 = tx30.filter(t => t.type === 'in').reduce((a, t) => a + (t.quantity || 0), 0);
  const out30 = tx30.filter(t => t.type === 'out').reduce((a, t) => a + (t.quantity || 0), 0);

  const consumed = new Map<string, { name: string; qty: number }>();
  tx30.filter(t => t.type === 'out').forEach(t => {
    const e = consumed.get(t.productId) || { name: t.productName, qty: 0 };
    e.qty += t.quantity || 0;
    consumed.set(t.productId, e);
  });
  const topConsumed = Array.from(consumed.values()).sort((a, b) => b.qty - a.qty).slice(0, 6);

  const catMap = new Map<string, number>();
  products.forEach(p => catMap.set(p.category || 'Geral', (catMap.get(p.category || 'Geral') || 0) + (p.price || 0) * (p.quantity || 0)));
  const cats = Array.from(catMap.entries()).sort((a, b) => b[1] - a[1]);
  const catRows = cats.slice(0, 5).map(([name, value], i) => ({ name, value, color: hexToRgb(SERIES_DARK[i]) }));
  if (cats.length > 5) catRows.push({ name: `Outras (${cats.length - 5})`, value: cats.slice(5).reduce((a, c) => a + c[1], 0), color: C.faint });

  const coverage = products
    .map(p => {
      const out = consumed.get(p.id)?.qty || 0;
      if (out <= 0) return null;
      const days = (p.quantity || 0) / (out / 30);
      return { name: p.name, days, qty: p.quantity || 0 };
    })
    .filter((r): r is { name: string; days: number; qty: number } => !!r)
    .sort((a, b) => a.days - b.days)
    .slice(0, 6);

  // ----- Página 1: painel -----
  let y = drawHeader(doc, store, `${title} · últimos 30 dias`);

  const cw = (inner - 3 * 4) / 4;
  card(doc, M, y, cw, 21, 'Patrimônio em estoque', brl(stockValue), `${num(products.length)} produtos · ${num(totalUnits)} un`);
  card(
    doc, M + (cw + 4), y, cw, 21, 'Faturamento 30 dias', brl(revenue),
    `${billedCount} OS · ticket ${brl(billedCount ? revenue / billedCount : 0)}${revenueDelta !== null ? ` · ${revenueDelta >= 0 ? '+' : ''}${revenueDelta}% vs. 30 dias antes` : ''}`,
    'default', C.green,
  );
  card(doc, M + 2 * (cw + 4), y, cw, 21, 'Disponibilidade', `${healthy}%`, `${num(products.length - low.length)} de ${num(products.length)} itens acima do mínimo`);
  card(doc, M + 3 * (cw + 4), y, cw, 21, 'Risco de ruptura', `${num(low.length)} itens`, low.length ? 'Abaixo do estoque mínimo' : 'Nenhum item abaixo do mínimo', low.length ? 'alert' : 'default');
  y += 24;

  const balance = in30 - out30;
  card(doc, M, y, cw, 14, `OS em aberto · ${openOS.length}`, brl(openValue));
  card(doc, M + (cw + 4), y, cw, 14, 'Entradas 30 dias', `+${num(in30)} un`, undefined, 'default', C.green);
  card(doc, M + 2 * (cw + 4), y, cw, 14, 'Saídas 30 dias', `-${num(out30)} un`, undefined, 'default', C.red);
  card(doc, M + 3 * (cw + 4), y, cw, 14, 'Saldo 30 dias', `${balance >= 0 ? '+' : ''}${num(balance)} un`);
  y += 18;

  // Faturamento diário (colunas) + pipeline de OS
  const leftW = inner * 0.6 - 2;
  const rightW = inner - leftW - 4;
  const rowAH = 54;
  {
    const box = panel(doc, M, y, leftW, rowAH, 'Faturamento de OS por dia', `Total ${brl(revenue)}`);
    const max = Math.max(...revenueDaily);
    if (max <= 0) {
      emptyNote(doc, box, 'Nenhuma OS concluída nos últimos 30 dias.');
    } else {
      const chartH = box.h - 6;
      const base = box.y + chartH;
      const slot = box.w / 30;
      doc.setDrawColor(...C.border);
      doc.setLineWidth(0.15);
      [0.5, 1].forEach(f => doc.line(box.x, base - chartH * f, box.x + box.w, base - chartH * f));
      setText(doc, 6, 'normal', C.faint);
      doc.text(brlShort(max), box.x, base - chartH + 2.5);
      revenueDaily.forEach((v, i) => {
        if (v <= 0) return;
        const h = Math.max(0.6, (v / max) * (chartH - 4));
        doc.setFillColor(...C.blue);
        doc.rect(box.x + i * slot + slot * 0.18, base - h, slot * 0.64, h, 'F');
      });
      doc.setDrawColor(...C.faint);
      doc.line(box.x, base, box.x + box.w, base);
      setText(doc, 6, 'normal', C.muted);
      [0, 7, 14, 21, 29].forEach(i => {
        const d = startOfDayAgo(29 - i);
        doc.text(d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' }), box.x + i * slot + slot / 2, base + 4, { align: 'center' });
      });
    }
  }
  {
    const box = panel(doc, M + leftW + 4, y, rightW, rowAH, 'Ordens de serviço por etapa', `${num(serviceOrders.length)} no total`);
    hBars(
      doc, box,
      osByStatus.map(s => ({ label: `${s.label} · ${s.count}`, value: s.count, valueLabel: brl(s.amount), color: s.color })),
      'Nenhuma ordem de serviço cadastrada.',
    );
  }
  y += rowAH + 4;

  // Peças mais consumidas, valor por categoria, cobertura
  const rowBH = pageH(doc) - 14 - y;
  const tw = (inner - 2 * 4) / 3;
  {
    const box = panel(doc, M, y, tw, rowBH, 'Peças mais consumidas', 'Saídas em 30 dias');
    hBars(doc, box, topConsumed.map(r => ({ label: r.name, value: r.qty, valueLabel: `${num(r.qty)} un` })), 'Nenhuma saída nos últimos 30 dias.');
  }
  {
    const box = panel(doc, M + tw + 4, y, tw, rowBH, 'Valor parado por categoria', brl(stockValue));
    hBars(
      doc, box,
      catRows.map(r => ({ label: r.name, value: r.value, valueLabel: `${brlShort(r.value)} · ${stockValue ? Math.round((r.value / stockValue) * 100) : 0}%`, color: r.color })),
      'Cadastre preços para ver a distribuição.',
    );
  }
  {
    const box = panel(doc, M + 2 * (tw + 4), y, tw, rowBH, 'Cobertura de estoque', 'Dias até acabar');
    hBars(
      doc, box,
      coverage.map(r => ({
        label: r.name,
        // barra maior = mais perto de acabar
        value: Math.max(0.5, 30 - Math.min(30, r.days)),
        valueLabel: r.qty === 0 ? 'Zerado' : r.days < 1 ? '< 1 dia' : `${Math.floor(r.days)} dias`,
        color: r.days <= 7 ? C.red : r.days <= 15 ? C.amber : C.green,
      })),
      'Sem consumo recente para calcular.',
    );
  }

  // ----- Página 2 em diante: detalhe -----
  doc.addPage();
  drawCompactHeader(doc, store, title);
  y = TOP_CONT;

  if (low.length) {
    y = sectionTitle(doc, store, title, y, 'Itens abaixo do mínimo', `${low.length} itens · custo estimado para repor até o mínimo`);
    const replenish = low.reduce((a, p) => a + Math.max(0, (p.minQuantity || 0) - (p.quantity || 0)) * (p.price || 0), 0);
    table(doc, {
      ...tableBase(doc, store, title),
      startY: y,
      head: [['SKU', 'Produto', 'Categoria', 'Qtd.', 'Mín.', 'Repor', 'Unitário', 'Custo da reposição']],
      body: low.map(p => {
        const deficit = Math.max(0, (p.minQuantity || 0) - (p.quantity || 0));
        return [p.sku || '-', p.name, p.category || 'Geral', num(p.quantity), num(p.minQuantity), num(deficit), brl(p.price || 0), brl(deficit * (p.price || 0))] as CellInput[];
      }),
      foot: [[{ content: 'Total para repor', colSpan: 7 }, { content: brl(replenish), styles: { halign: 'right' } }]],
      columnStyles: {
        0: { cellWidth: 26, textColor: C.muted },
        1: { cellWidth: 'auto', fontStyle: 'bold' },
        2: { cellWidth: 36 },
        3: { cellWidth: 14, halign: 'right', textColor: C.red, fontStyle: 'bold' },
        4: { cellWidth: 14, halign: 'right' },
        5: { cellWidth: 16, halign: 'right', fontStyle: 'bold' },
        6: { cellWidth: 26, halign: 'right' },
        7: { cellWidth: 32, halign: 'right', fontStyle: 'bold' },
      },
    });
    y = lastY(doc) + 8;
  }

  if (openOS.length) {
    const preventivas = openOS.filter(os => os.maintenanceType === 'preventiva').length;
    y = sectionTitle(doc, store, title, y, 'Ordens de serviço em aberto', `${openOS.length} OS · ${openOS.length - preventivas} corretivas · ${preventivas} preventivas · ${brl(openValue)}`);
    table(doc, {
      ...tableBase(doc, store, title),
      startY: y,
      head: [['OS', 'Cliente', 'Veículo', 'Placa', 'Tipo', 'Etapa', 'Entrada', 'Itens', 'Total']],
      body: [...openOS]
        .sort((a, b) => (b.scheduledDate || '').localeCompare(a.scheduledDate || ''))
        .map(os => [
          `#${os.id.slice(-6).toUpperCase()}`,
          os.customerName || '-',
          os.vehicleModel || '-',
          os.vehiclePlate || '-',
          os.maintenanceType === 'preventiva' ? 'Preventiva' : 'Corretiva',
          OS_STEPS.find(s => s.value === os.status)?.label || os.status,
          dateTime(os.scheduledDate),
          String(os.items?.length || 0),
          brl(osAmount(os)),
        ]),
      columnStyles: {
        0: { cellWidth: 20, textColor: C.muted },
        1: { cellWidth: 'auto', fontStyle: 'bold' },
        2: { cellWidth: 36 },
        3: { cellWidth: 22 },
        4: { cellWidth: 22 },
        5: { cellWidth: 28 },
        6: { cellWidth: 30 },
        7: { cellWidth: 14, halign: 'right' },
        8: { cellWidth: 28, halign: 'right', fontStyle: 'bold' },
      },
    });
    y = lastY(doc) + 8;
  }

  y = sectionTitle(doc, store, title, y, 'Inventário completo', `${num(products.length)} produtos · ${brl(stockValue)}`);
  inventoryTable(doc, store, title, products, y);
  y = lastY(doc) + 8;

  if (tx30.length) {
    y = sectionTitle(doc, store, title, y, 'Movimentações dos últimos 30 dias', `+${num(in30)} / -${num(out30)} un`);
    transactionsTable(doc, store, title, tx30, y);
  }

  finalize(doc, store, title, 'relatorio_executivo');
};

// ---------------------------------------------------------------------------
// Diagnóstico da IA (texto em markdown simples, A4 retrato)
// ---------------------------------------------------------------------------

export interface ExportDiagnosticPdfOptions {
  store: StoreInfo;
  text: string;
  products?: Product[];
}

export const exportDiagnosticToPDF = async ({ store, text, products = [] }: ExportDiagnosticPdfOptions) => {
  await ensureLogoLoaded();
  const doc = newDoc('portrait');
  const title = 'Diagnóstico de estoque';
  const W = pageW(doc) - 2 * M;
  const bottom = pageH(doc) - 16;
  const LH = 4.6; // altura da linha do corpo
  const plain = (s: string) => s.replace(/`/g, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/\*([^*\s][^*]*)\*/g, '$1');
  let y = drawHeader(doc, store, title) + 2;

  const ensure = (h: number) => {
    if (y + h <= bottom) return;
    doc.addPage();
    drawCompactHeader(doc, store, title);
    y = TOP_CONT + 4;
  };

  // Faixa de indicadores calculada dos dados reais, não do texto da IA
  if (products.length) {
    const out = products.filter(p => (p.quantity || 0) <= 0).length;
    const risk = products.filter(p => (p.quantity || 0) <= (p.minQuantity || 0)).length;
    const restock = products.reduce((s, p) => s + Math.max(0, (p.minQuantity || 0) - (p.quantity || 0)) * (p.price || 0), 0);
    const cw = (W - 8) / 3;
    card(doc, M, y, cw, 20, 'Esgotados', num(out), 'itens sem saldo', out ? 'alert' : 'default');
    card(doc, M + cw + 4, y, cw, 20, 'Risco de ruptura', num(risk), `de ${num(products.length)} itens cadastrados`, 'default', C.amber);
    card(doc, M + 2 * (cw + 4), y, cw, 20, 'Custo para repor', brl(restock), 'até o estoque mínimo', 'default', C.green);
    y += 28;
  } else {
    y += 4;
  }

  let kind: 'critical' | 'action' | 'default' = 'default';

  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line) continue;
    // a IA alterna entre "**1. TÍTULO**", "## Título" e "1. TÍTULO" (só maiúsculas)
    const caps = plain(line);
    const heading = line.match(/^\*\*([^*]+)\*\*:?$/) ?? line.match(/^#{1,4}\s+(.*)$/)
      ?? (/\p{Lu}{3}/u.test(caps) && caps === caps.toUpperCase() ? [line, caps] : null);
    const bullet = line.match(/^(?:[-*•]|\d+[.)])\s+(.*)$/);

    if (heading) {
      const h = plain(heading[1]).replace(/:$/, '');
      const [, n, t] = h.match(/^(\d+)[.)]\s*(.*)$/) ?? [, '', h];
      kind = /CR[IÍ]TIC|RUPTURA|REPOSI/i.test(t) ? 'critical' : /RECOMENDA|A[CÇ][AÃ]O|PLANO/i.test(t) ? 'action' : 'default';
      y += 3;
      ensure(22);
      let x = M;
      if (n) {
        doc.setFillColor(...C.headerBlue);
        doc.circle(M + 2.8, y - 1.3, 2.8, 'F');
        setText(doc, 8, 'bold', [255, 255, 255]);
        doc.text(n, M + 2.8, y - 0.2, { align: 'center' });
        x = M + 8;
      }
      setText(doc, 10.5, 'bold', C.heading);
      // IA costuma mandar o título todo em maiúsculas: vira frase normal
      const label = t === t.toUpperCase() ? t.charAt(0) + t.slice(1).toLowerCase() : t;
      doc.text(fit(doc, label, M + W - x), x, y);
      doc.setDrawColor(...C.border);
      doc.setLineWidth(0.3);
      doc.line(M, y + 2.5, M + W, y + 2.5);
      y += 8.5;
    } else if (bullet) {
      // "**Rótulo:** texto" vira o rótulo em negrito e o texto logo abaixo
      const label = bullet[1].match(/^\*\*([^*]+)\*\*:?\s*(.*)$/)
        ?? (kind === 'critical' ? bullet[1].match(/^([^:]{3,60}):\s+(.*)$/) : null);
      const tw = W - 12;
      setText(doc, 9.5, 'bold', C.text);
      const hl = label ? (doc.splitTextToSize(plain(label[1]).replace(/:$/, ''), tw) as string[]) : [];
      setText(doc, 9, 'normal', C.muted);
      const body = plain(label ? label[2] : bullet[1]);
      const bl = body ? (doc.splitTextToSize(body, tw) as string[]) : [];
      const h = (hl.length + bl.length) * LH + 2;
      ensure(h + 2);

      if (kind === 'critical') {
        glassRect(doc, M, y - 4.2, W, h + 1.5, 2.2, {
          base: C.redBg,
          baseOpacity: 0.72,
          tint: C.red,
          tintOpacity: 0.11,
          border: C.redBorder,
          borderOpacity: 0.38,
        });
        doc.setFillColor(...C.red);
        doc.roundedRect(M + 1.2, y - 2.6, 1.1, h - 1.6, 0.5, 0.5, 'F');
      } else if (kind === 'action') {
        // caixinha para marcar no papel o que já foi feito
        doc.setDrawColor(...C.blue);
        doc.setLineWidth(0.35);
        doc.roundedRect(M + 2, y - 3, 3.2, 3.2, 0.5, 0.5, 'S');
      } else {
        doc.setFillColor(...C.blue);
        doc.circle(M + 3.5, y - 1.3, 0.8, 'F');
      }

      let ly = y;
      setText(doc, 9.5, 'bold', kind === 'critical' ? C.red : C.heading);
      for (const l of hl) { doc.text(l, M + 8, ly); ly += LH; }
      setText(doc, 9, 'normal', hl.length ? C.muted : C.text);
      for (const l of bl) { doc.text(l, M + 8, ly); ly += LH; }
      y += h + (kind === 'critical' ? 3.5 : 1.5);
    } else {
      setText(doc, 9.5, 'normal', C.text);
      for (const l of doc.splitTextToSize(plain(line), W) as string[]) {
        ensure(LH);
        doc.text(l, M, y);
        y += LH;
      }
      y += 1.5;
    }
  }

  // Lista de compras com os números reais (a IA cita poucos itens e em texto corrido)
  const buy = products.filter(p => (p.quantity || 0) <= (p.minQuantity || 0))
    .map(p => ({ p, qty: Math.max(0, (p.minQuantity || 0) - (p.quantity || 0)) }))
    .sort((a, b) => Number((b.p.quantity || 0) <= 0) - Number((a.p.quantity || 0) <= 0) || b.qty * (b.p.price || 0) - a.qty * (a.p.price || 0));
  if (buy.length) {
    y = sectionTitle(doc, store, title, y + 4, 'Lista de compras', `${num(buy.length)} ${buy.length === 1 ? 'item' : 'itens'} no mínimo ou abaixo · quantidade para voltar ao estoque mínimo`);
    const total = buy.reduce((s, b) => s + b.qty * (b.p.price || 0), 0);
    table(doc, {
      ...tableBase(doc, store, title),
      startY: y,
      head: [['Código', 'Peça', 'Estoque', 'Mín.', 'Comprar', 'Unitário', 'Custo', 'Fornecedor']],
      body: buy.map(({ p, qty }) => [p.sku || '-', p.name || 'Sem nome', num(p.quantity), num(p.minQuantity), qty ? num(qty) : '-', brl(p.price || 0), qty ? brl(qty * (p.price || 0)) : '-', p.supplier || '-']),
      foot: [[{ content: 'Total para repor', colSpan: 6 }, { content: brl(total), styles: { halign: 'right' } }, '']],
      columnStyles: {
        0: { cellWidth: 22, textColor: C.muted },
        1: { cellWidth: 'auto', fontStyle: 'bold', overflow: 'linebreak' },
        2: { cellWidth: 14, halign: 'right' },
        3: { cellWidth: 11, halign: 'right', textColor: C.muted },
        4: { cellWidth: 15, halign: 'right', fontStyle: 'bold' },
        5: { cellWidth: 22, halign: 'right' },
        6: { cellWidth: 24, halign: 'right', fontStyle: 'bold' },
        7: { cellWidth: 30, textColor: C.muted },
      },
      didParseCell: data => {
        if (data.section === 'body' && data.column.index === 2 && data.cell.raw === '0') { data.cell.styles.textColor = C.red; data.cell.styles.fontStyle = 'bold'; }
      },
    });
    y = lastY(doc) + 4;
  }

  const note = 'Análise gerada por IA a partir dos dados do estoque. Confira antes de tomar decisões de compra.';
  y += 2;
  ensure(12);
  glassRect(doc, M, y, W, 9.2, 2.2, {
    base: C.cardBg,
    baseOpacity: 0.62,
    tint: [255, 255, 255],
    tintOpacity: 0.055,
    border: [255, 255, 255],
    borderOpacity: 0.16,
    shadow: false,
  });
  setText(doc, 7.5, 'normal', C.muted);
  doc.text(note, M + 4.2, y + 5.7);
  finalize(doc, store, 'Diagnóstico de estoque', 'diagnostico_estoque');
};
