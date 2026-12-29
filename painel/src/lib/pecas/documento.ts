/**
 * PEÇAS — o documento de uma peça (mesmo formato da API do Rito, src/pecas-doc.js) e a conversão de/para a folha
 * editável. A folha é um `contenteditable`; o que vai para a API é sempre este JSON (blocos e trechos), nunca HTML.
 */
/** f: o trecho é o valor de um campo já preenchido (aparece marcado na folha e pode ser trocado de novo) */
export type Trecho = { x: string; n?: true; i?: true; s?: true; f?: string };
export type Bloco =
  | { t: "p"; c: Trecho[]; alinhar?: "esquerda" | "centro" | "direita"; semRecuo?: true }
  | { t: "titulo"; nivel: 1 | 2 | 3; c: Trecho[] }
  | { t: "citacao"; c: Trecho[] }
  | { t: "lista"; ordenada: boolean; itens: Trecho[][] }
  | { t: "quebra" }
  | { t: "imagem"; src: string; largura: number; alinhar?: "esquerda" | "direita"; legenda?: string };
export type Documento = { versao: 1; blocos: Bloco[] };

export type ConfigPecas = {
  fonte: string; tamanho: number; entrelinha: number; recuo_cm: number;
  margens: { sup: number; esq: number; inf: number; dir: number };
  citacao: { recuo_cm: number; tamanho: number };
  numerar_paginas: boolean; numeracao_titulos: "romanos" | "arabicos" | "nenhuma";
  cabecalho: string; rodape: string; cidade: string;
};

/** Timbrado do escritório (papel timbrado): imagem da página inteira atrás do texto, ou faixas de topo e rodapé. */
export type Timbrado = {
  modo: "pagina" | "faixas";
  imagem_pagina: string | null; imagem_topo: string | null; imagem_rodape: string | null;
  aparece: "todas" | "primeira";
};

const CAMPO = /(\{\{\s*[a-z_]+(?:\.[a-z_]+)?\s*\}\})/g;
const EH_CAMPO = /^\{\{\s*[a-z_]+(?:\.[a-z_]+)?\s*\}\}$/;

function trechosParaNos(c: Trecho[]): Node[] {
  const out: Node[] = [];
  for (const t of c) {
    if (t.f) {
      const s = document.createElement("span");
      s.className = "preenchido";
      s.dataset.campo = t.f;
      s.contentEditable = "false"; // trocado pelo painel de campos ou clicando nele
      t.x.split("\n").forEach((linha, k) => { if (k) s.appendChild(document.createElement("br")); if (linha) s.appendChild(document.createTextNode(linha)); });
      let n: Node = s;
      const emb = (tag: string) => { const e = document.createElement(tag); e.appendChild(n); n = e; };
      if (t.s) emb("u");
      if (t.i) emb("i");
      if (t.n) emb("b");
      out.push(n);
      continue;
    }
    for (const parte of t.x.split(CAMPO)) {
      if (!parte) continue;
      let n: Node = document.createDocumentFragment();
      parte.split("\n").forEach((linha, k) => {
        if (k) n.appendChild(document.createElement("br"));
        if (linha) n.appendChild(document.createTextNode(linha));
      });
      const embrulhar = (tag: string, cls?: string) => {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        e.appendChild(n);
        n = e;
      };
      if (EH_CAMPO.test(parte)) embrulhar("mark", "preencher");
      if (t.s) embrulhar("u");
      if (t.i) embrulhar("i");
      if (t.n) embrulhar("b");
      out.push(n);
    }
  }
  return out;
}

/** Desenha o documento na folha (substitui o conteúdo). */
export function desenharDoc(folha: HTMLElement, doc: Documento): void {
  const filhos = doc.blocos.map((b): HTMLElement => {
    if (b.t === "quebra") {
      const q = document.createElement("div");
      q.className = "quebra";
      q.contentEditable = "false";
      return q;
    }
    if (b.t === "imagem") return figuraDeImagem(b.src, b.largura, b.alinhar, b.legenda);
    if (b.t === "lista") {
      const l = document.createElement(b.ordenada ? "ol" : "ul");
      for (const it of b.itens) {
        const li = document.createElement("li");
        li.append(...trechosParaNos(it));
        l.appendChild(li);
      }
      return l;
    }
    const e = document.createElement(b.t === "titulo" ? `h${b.nivel}` : b.t === "citacao" ? "blockquote" : "p");
    if (b.t === "p") {
      if (b.semRecuo) e.className = "sem-recuo";
      if (b.alinhar) e.dataset.alinhar = b.alinhar;
    }
    e.append(...trechosParaNos(b.c));
    return e;
  });
  folha.replaceChildren(...filhos);
  if (!folha.firstChild) folha.appendChild(document.createElement("p"));
}

/** Imagem na folha: <figure> que não se edita por dentro (só a legenda), com largura em % da linha de texto. */
export function figuraDeImagem(src: string, largura = 60, alinhar?: "esquerda" | "direita", legenda?: string): HTMLElement {
  const f = document.createElement("figure");
  f.className = "imagem";
  f.contentEditable = "false";
  f.dataset.largura = String(largura);
  if (alinhar) f.dataset.alinhar = alinhar;
  f.style.width = `${largura}%`;
  const img = document.createElement("img");
  img.src = src; // só data:image/png|jpeg (a API recusa o resto)
  img.alt = legenda ?? "";
  img.draggable = false;
  const cap = document.createElement("figcaption");
  cap.contentEditable = "true";
  cap.dataset.placeholder = "Legenda (opcional)";
  cap.textContent = legenda ?? "";
  f.append(img, cap);
  return f;
}

/** Lê os trechos (negrito/itálico/sublinhado) de dentro de um bloco; <br> vira \n. */
function lerTrechos(raiz: Node): Trecho[] {
  type M = { n?: true; i?: true; s?: true; f?: string };
  const out: Array<Trecho> = [];
  const andar = (no: Node, m: M) => {
    if (no.nodeType === Node.TEXT_NODE) {
      if (no.nodeValue) out.push({ x: no.nodeValue.replace(/ /g, " "), ...m });
      return;
    }
    if (!(no instanceof HTMLElement)) return;
    if (no.tagName === "BR") { out.push({ x: "\n", ...m }); return; }
    const st = no.style;
    const marca: M = { ...m };
    if (no.tagName === "B" || no.tagName === "STRONG" || Number(st.fontWeight) >= 600 || st.fontWeight === "bold") marca.n = true;
    if (no.tagName === "I" || no.tagName === "EM" || st.fontStyle === "italic") marca.i = true;
    if (no.tagName === "U" || /underline/.test(st.textDecoration)) marca.s = true;
    if (no.tagName === "SPAN" && no.classList.contains("preenchido") && /^[a-z_]+(?:\.[a-z_]+)?$/.test(no.dataset.campo ?? "")) marca.f = no.dataset.campo;
    no.childNodes.forEach((f) => andar(f, marca));
  };
  raiz.childNodes.forEach((f) => andar(f, {}));
  const juntos: Trecho[] = [];
  for (const t of out) {
    const ult = juntos.at(-1);
    if (ult && !!ult.n === !!t.n && !!ult.i === !!t.i && !!ult.s === !!t.s && ult.f === t.f) ult.x += t.x;
    else juntos.push({ ...t });
  }
  const ult = juntos.at(-1);
  if (ult?.x.endsWith("\n")) ult.x = ult.x.slice(0, -1); // o navegador põe <br> em parágrafo vazio
  return juntos.filter((t) => t.x);
}

/** Lê a folha de volta para o documento. */
export function lerDoc(folha: HTMLElement): Documento {
  const blocos: Bloco[] = [];
  folha.childNodes.forEach((no) => {
    if (no.nodeType === Node.TEXT_NODE) {
      if (no.nodeValue?.trim()) blocos.push({ t: "p", c: [{ x: no.nodeValue }] });
      return;
    }
    if (!(no instanceof HTMLElement)) return;
    const tag = no.tagName;
    if (no.classList.contains("quebra")) blocos.push({ t: "quebra" });
    else if (tag === "FIGURE" && no.classList.contains("imagem")) {
      const src = no.querySelector("img")?.getAttribute("src") ?? "";
      if (!/^data:image\/(png|jpeg);base64,/.test(src)) return;
      const b: Extract<Bloco, { t: "imagem" }> = { t: "imagem", src, largura: Math.min(100, Math.max(10, Number(no.dataset.largura) || 60)) };
      if (no.dataset.alinhar === "esquerda" || no.dataset.alinhar === "direita") b.alinhar = no.dataset.alinhar;
      const leg = no.querySelector("figcaption")?.textContent?.replace(/\s+/g, " ").trim();
      if (leg) b.legenda = leg.slice(0, 300);
      blocos.push(b);
    }
    else if (/^H[1-6]$/.test(tag)) blocos.push({ t: "titulo", nivel: Math.min(3, Number(tag[1])) as 1 | 2 | 3, c: lerTrechos(no) });
    else if (tag === "BLOCKQUOTE") blocos.push({ t: "citacao", c: lerTrechos(no) });
    else if (tag === "OL" || tag === "UL") blocos.push({ t: "lista", ordenada: tag === "OL", itens: Array.from(no.children).map(lerTrechos) });
    else {
      const b: Extract<Bloco, { t: "p" }> = { t: "p", c: lerTrechos(no) };
      const al = no.dataset.alinhar ?? ({ center: "centro", right: "direita", left: "esquerda" } as Record<string, string>)[no.style.textAlign];
      if (al === "esquerda" || al === "centro" || al === "direita") b.alinhar = al;
      if (no.classList.contains("sem-recuo")) b.semRecuo = true;
      blocos.push(b);
    }
  });
  return { versao: 1, blocos };
}

/** Família CSS de cada fonte da lista; a Source Serif Pro vem dos arquivos do próprio painel (pages/pecas.css). */
export function familiaDaFonte(fonte: string): string {
  if (fonte === "Arial") return "Arial, sans-serif";
  if (fonte === "Source Serif Pro") return '"Source Serif Pro", "Times New Roman", Times, serif';
  return '"Times New Roman", Times, serif';
}

/** Fundo do timbrado: como o papel é desenhado a partir do canto da página, desloca-se pela margem (a área do texto começa dentro dela). */
function fundosDoTimbrado(c: ConfigPecas, t: Timbrado): string {
  const { sup, esq, inf } = c.margens;
  const url = (u: string) => `url("${u}")`;
  if (t.modo === "pagina" && t.imagem_pagina) return `${url(t.imagem_pagina)} -${esq}cm -${sup}cm / 21cm 29.7cm no-repeat`;
  const partes: string[] = [];
  if (t.imagem_topo) partes.push(`${url(t.imagem_topo)} -${esq}cm -${sup}cm / 21cm auto no-repeat`);
  if (t.imagem_rodape) partes.push(`${url(t.imagem_rodape)} left -${esq}cm bottom -${inf}cm / 21cm auto no-repeat`);
  return partes.join(", ");
}

/** CSS do timbrado na folha da tela: a imagem se repete a cada 29,7 cm (a tela é uma folha contínua; o PDF é a referência). */
export function timbradoNaTela(t: Timbrado | null): string {
  if (!t) return "";
  if (t.modo === "pagina" && t.imagem_pagina)
    return `@media screen { .rito-pecas .folha { background-image: url("${t.imagem_pagina}"); background-size: 21cm 29.7cm; background-repeat: ${t.aparece === "primeira" ? "no-repeat" : "repeat-y"}; background-position: 0 0; } }`;
  const fundos: string[] = [], tam: string[] = [], pos: string[] = [];
  if (t.imagem_topo) { fundos.push(`url("${t.imagem_topo}")`); tam.push("21cm auto"); pos.push("left top"); }
  if (t.imagem_rodape) { fundos.push(`url("${t.imagem_rodape}")`); tam.push("21cm auto"); pos.push("left bottom"); }
  if (!fundos.length) return "";
  return `@media screen { .rito-pecas .folha { background-image: ${fundos.join(", ")}; background-size: ${tam.join(", ")}; background-repeat: no-repeat; background-position: ${pos.join(", ")}; } }`;
}

/** Variáveis CSS da folha a partir da formatação do escritório. */
export function estiloDaFolha(c: ConfigPecas): Record<string, string> {
  return {
    "--f-fonte": familiaDaFonte(c.fonte),
    "--f-tam": `${c.tamanho}pt`, "--f-linha": String(c.entrelinha), "--f-recuo": `${c.recuo_cm}cm`,
    "--m-sup": `${c.margens.sup}cm`, "--m-esq": `${c.margens.esq}cm`, "--m-inf": `${c.margens.inf}cm`, "--m-dir": `${c.margens.dir}cm`,
    "--c-recuo": `${c.citacao.recuo_cm}cm`, "--c-tam": `${c.citacao.tamanho}pt`,
  };
}

/** @page da impressão (PDF): margens do escritório e número da página no canto superior direito. */
export function paginaImpressa(c: ConfigPecas, t: Timbrado | null = null): string {
  const txt = (v: string) => JSON.stringify(v);
  const fundo = t ? fundosDoTimbrado(c, t) : "";
  // timbrado como fundo da própria página impressa: repete em todas as folhas (ou só na primeira) e respeita as margens do texto
  const todas = fundo && t?.aparece !== "primeira" ? `background: ${fundo};` : "";
  const primeira = fundo && t?.aparece === "primeira" ? `@page :first { background: ${fundo}; }` : "";
  return `${primeira} @page { size: A4; margin: ${c.margens.sup}cm ${c.margens.dir}cm ${c.margens.inf}cm ${c.margens.esq}cm; ${todas}
    ${c.numerar_paginas ? "@top-right { content: counter(page); font: 10pt sans-serif; color: #000; }" : ""}
    ${c.cabecalho ? `@top-center { content: ${txt(c.cabecalho)}; font: 9pt sans-serif; color: #555; }` : ""}
    ${c.rodape ? `@bottom-center { content: ${txt(c.rodape)}; font: 8pt sans-serif; color: #555; }` : ""} }`;
}
