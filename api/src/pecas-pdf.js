// PDF de uma peça feito no servidor: o Rito monta uma página HTML a partir do documento (blocos e trechos, nunca HTML do
// navegador) e um Chromium sem tela imprime em PDF. Assim o timbrado sai em todas as páginas sem a pessoa marcar nada
// na janela de impressão ("Gráficos de segundo plano").
//
// Segurança: o HTML sai só do JSON já validado (tudo escapado; imagens só data:image/png|jpeg); a página proíbe script e rede
// (Content-Security-Policy) e o navegador não resolve nenhum endereço, numa pasta temporária que some no fim, uma peça por vez e com prazo.
//
// Configuração (api/.env): PDF_NAVEGADOR=/caminho/do/chrome-headless-shell (ou chromium). Sem isso, a rota responde 501 e o
// painel imprime pelo navegador da pessoa, como antes. PDF_NAVEGADOR_LIBS (LD_LIBRARY_PATH) e PDF_FONTCONFIG só para
// máquinas sem as bibliotecas e fontes do sistema (testes). PDF_SEM_PROTECAO=1 liga o --no-sandbox, só para testes.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { falha } from './http.js';
import { mesclarConfig } from './pecas-doc.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
const PRAZO_MS = 60 * 1000;
const LIMITE_PDF = 50 * 1024 * 1024;
const MAX_NA_FILA = 4;

export const pdfDisponivel = () => !!process.env.PDF_NAVEGADOR && fs.existsSync(process.env.PDF_NAVEGADOR);

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const DATA_IMG = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

function trechos(lista) {
  return lista.map((t) => {
    let h = String(t.x).split('\n').map(esc).join('<br>');
    if (t.s) h = `<u>${h}</u>`;
    if (t.i) h = `<i>${h}</i>`;
    if (t.n) h = `<b>${h}</b>`;
    return h;
  }).join('');
}

function blocoHtml(b) {
  switch (b.t) {
    case 'titulo': return `<h${b.nivel}>${trechos(b.c)}</h${b.nivel}>`;
    case 'citacao': return `<blockquote>${trechos(b.c)}</blockquote>`;
    case 'quebra': return '<div class="quebra"></div>';
    case 'lista': return `<${b.ordenada ? 'ol' : 'ul'}>${b.itens.map((i) => `<li>${trechos(i)}</li>`).join('')}</${b.ordenada ? 'ol' : 'ul'}>`;
    case 'imagem': {
      if (!DATA_IMG.test(b.src)) return '';
      const al = b.alinhar ? ` data-alinhar="${b.alinhar}"` : '';
      return `<figure class="imagem" style="width:${Number(b.largura) || 60}%"${al}><img src="${b.src}" alt="">${b.legenda ? `<figcaption>${esc(b.legenda)}</figcaption>` : ''}</figure>`;
    }
    default: {
      const cls = b.semRecuo ? ' class="sem-recuo"' : '';
      const al = b.alinhar && ['esquerda', 'centro', 'direita'].includes(b.alinhar) ? ` data-alinhar="${b.alinhar}"` : '';
      return `<p${cls}${al}>${trechos(b.c)}</p>`;
    }
  }
}

// fundo do timbrado na própria página impressa (o servidor imprime com os fundos ligados)
function fundosTimbrado(cfg, t) {
  const { sup, esq, inf } = cfg.margens;
  const url = (u) => (DATA_IMG.test(u || '') ? `url("${u}")` : null);
  if (t.modo === 'pagina') { const u = url(t.imagem_pagina); return u ? `${u} -${esq}cm -${sup}cm / 21cm 29.7cm no-repeat` : ''; }
  const partes = [];
  const topo = url(t.imagem_topo), rodape = url(t.imagem_rodape);
  if (topo) partes.push(`${topo} -${esq}cm -${sup}cm / 21cm auto no-repeat`);
  if (rodape) partes.push(`${rodape} left -${esq}cm bottom -${inf}cm / 21cm auto no-repeat`);
  return partes.join(', ');
}

const FONTES_EMBUTIDAS = [['Regular', 400, 'normal'], ['Bold', 700, 'normal'], ['It', 400, 'italic'], ['BoldIt', 700, 'italic']];
function fontesCss() {
  return FONTES_EMBUTIDAS.map(([est, peso, estilo]) => {
    const arq = path.join(AQUI, '..', 'fontes', `SourceSerifPro-${est}.ttf`);
    return fs.existsSync(arq) ? `@font-face{font-family:'Source Serif Pro';src:url('${pathToFileURL(arq).href}') format('truetype');font-weight:${peso};font-style:${estilo}}` : '';
  }).join('');
}
const FAMILIA = {
  'Times New Roman': '"Times New Roman","Liberation Serif",Times,serif',
  Arial: 'Arial,"Liberation Sans",Helvetica,sans-serif',
  'Source Serif Pro': '"Source Serif Pro","Liberation Serif","Times New Roman",serif',
};

/** Página HTML pronta para imprimir (mesmas medidas, numeração dos títulos e margens da folha do painel). */
export function htmlDaPeca(doc, cfgSalva, timbrado = null, titulo = 'Peça') {
  const c = mesclarConfig(cfgSalva);
  const fundo = timbrado ? fundosTimbrado(c, timbrado) : '';
  const todas = fundo && timbrado.aparece !== 'primeira' ? `background:${fundo};` : '';
  const primeira = fundo && timbrado.aparece === 'primeira' ? `@page :first{background:${fundo}}` : '';
  const m = c.margens;
  const txt = (v) => JSON.stringify(String(v).replace(/[\u0000-\u001f]/g, ' '));
  const css = `${fontesCss()}${primeira}
@page{size:A4;margin:${m.sup}cm ${m.dir}cm ${m.inf}cm ${m.esq}cm;${todas}
${c.numerar_paginas ? '@top-right{content:counter(page);font:10pt sans-serif;color:#000}' : ''}
${c.cabecalho ? `@top-center{content:${txt(c.cabecalho)};font:9pt sans-serif;color:#555}` : ''}
${c.rodape ? `@bottom-center{content:${txt(c.rodape)};font:8pt sans-serif;color:#555}` : ''}}
html,body{margin:0;padding:0;background:#fff;color:#000;-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{font-family:${FAMILIA[c.fonte] || FAMILIA['Times New Roman']};font-size:${c.tamanho}pt;line-height:${c.entrelinha};counter-reset:t1 t2 t3}
p{margin:0 0 6pt;text-align:justify;text-indent:${c.recuo_cm}cm;min-height:1em}
p.sem-recuo,p[data-alinhar]{text-indent:0}
p[data-alinhar=esquerda]{text-align:left}p[data-alinhar=centro]{text-align:center}p[data-alinhar=direita]{text-align:right}
h1,h2,h3{font-size:${c.tamanho}pt;font-weight:700;margin:18pt 0 6pt;line-height:${c.entrelinha};break-after:avoid}
h1{text-transform:uppercase;counter-increment:t1;counter-reset:t2 t3}h2{counter-increment:t2;counter-reset:t3}h3{counter-increment:t3}
${c.numeracao_titulos === 'romanos' ? 'h1::before{content:counter(t1,upper-roman) " – "}h2::before{content:counter(t2) ". "}h3::before{content:counter(t2) "." counter(t3) ". "}' : ''}
${c.numeracao_titulos === 'arabicos' ? 'h1::before{content:counter(t1) ". "}h2::before{content:counter(t1) "." counter(t2) " "}h3::before{content:counter(t1) "." counter(t2) "." counter(t3) " "}' : ''}
blockquote{margin:6pt 0 12pt ${c.citacao.recuo_cm}cm;font-size:${c.citacao.tamanho}pt;line-height:1;text-align:justify}
ol,ul{margin:0 0 6pt;padding-left:${c.recuo_cm}cm;list-style:none;counter-reset:it}li{text-align:justify;margin-bottom:4pt}
ol>li{counter-increment:it}ol>li::before{content:counter(it,lower-alpha) ") "}ul>li::before{content:"• "}
.quebra{break-after:page;height:0;border:0;margin:0}
figure.imagem{display:block;margin:8pt auto;break-inside:avoid}figure.imagem[data-alinhar=esquerda]{margin-left:0}figure.imagem[data-alinhar=direita]{margin-right:0}
figure.imagem img{display:block;width:100%;height:auto}figcaption{margin-top:4pt;font-size:10pt;line-height:1.2;text-align:center}`;
  const corpo = (doc.blocos || []).map(blocoHtml).join('\n');
  return `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src file:"><title>${esc(titulo)}</title><style>${css}</style></head><body>${corpo}</body></html>`;
}

// uma impressão por vez (o Chromium usa algumas centenas de MB); quem chega com a fila cheia espera outra hora
let fila = Promise.resolve();
let naFila = 0;

// A proteção (sandbox) do navegador fica LIGADA. Só se desliga com PDF_SEM_PROTECAO=1, para uma máquina de teste sem ela
// (no Ubuntu 24.04 o navegador precisa de um perfil do AppArmor que o libere: o Google Chrome do apt já o tem).
export function argsDoNavegador(pasta, entrada, saida) {
  return [
    '--headless', '--disable-gpu', '--disable-dev-shm-usage', '--no-pdf-header-footer', '--no-first-run', '--disable-crash-reporter',
    ...(process.env.PDF_SEM_PROTECAO === '1' ? ['--no-sandbox'] : []),
    '--host-resolver-rules=MAP * ~NOTFOUND', `--user-data-dir=${path.join(pasta, 'perfil')}`,
    `--print-to-pdf=${saida}`, pathToFileURL(entrada).href,
  ];
}

function imprimir(html) {
  return new Promise((ok, erro) => {
    let pasta;
    try { pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-pdf-')); fs.chmodSync(pasta, 0o700); } catch (e) { return erro(e); }
    const limpar = () => fs.rm(pasta, { recursive: true, force: true }, () => {});
    const entrada = path.join(pasta, 'peca.html'), saida = path.join(pasta, 'peca.pdf');
    fs.writeFileSync(entrada, html, { mode: 0o600 });
    const env = { PATH: process.env.PATH, HOME: pasta, TMPDIR: pasta };
    if (process.env.PDF_NAVEGADOR_LIBS) env.LD_LIBRARY_PATH = process.env.PDF_NAVEGADOR_LIBS;
    if (process.env.PDF_FONTCONFIG) env.FONTCONFIG_FILE = process.env.PDF_FONTCONFIG;
    const filho = spawn(process.env.PDF_NAVEGADOR, argsDoNavegador(pasta, entrada, saida), { env, stdio: 'ignore' });
    const prazo = setTimeout(() => filho.kill('SIGKILL'), PRAZO_MS);
    filho.on('error', (e) => { clearTimeout(prazo); limpar(); erro(e); });
    filho.on('close', () => {
      clearTimeout(prazo);
      try {
        const st = fs.existsSync(saida) ? fs.statSync(saida) : null;
        if (!st || st.size < 100 || st.size > LIMITE_PDF) throw new Error('O navegador não gerou o PDF.');
        ok(fs.readFileSync(saida));
      } catch (e) { erro(e); } finally { limpar(); }
    });
  });
}

export async function gerarPdf(doc, cfg, { timbrado = null, titulo = 'Peça' } = {}) {
  if (!pdfDisponivel()) falha(501, 'O PDF feito pelo servidor não está ligado neste Rito. Use o botão de impressão do navegador.');
  if (naFila >= MAX_NA_FILA) falha(503, 'Muitos PDFs sendo gerados agora. Tente de novo em instantes.');
  const html = htmlDaPeca(doc, cfg, timbrado, titulo);
  naFila++;
  const minha = fila.then(() => imprimir(html));
  fila = minha.catch(() => {});
  try { return await minha; }
  catch (e) { if (e?.status) throw e; falha(500, 'Não foi possível gerar o PDF agora. Use a impressão do navegador.'); }
  finally { naFila--; }
}
