// Timbrado das peças (papel timbrado do escritório): API + .docx + importação + permissões + isolamento. Só dados fictícios.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { criarIndiceFicticio } from './amostras/legislacao/criar-indice.js';
import { gerarDocx, lerZip, zip, validarTimbrado, medidasImagem } from '../src/pecas-doc.js';
import { timbradoDoDocx } from '../src/pecas-importar.js';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, api, base;

async function comoDono(sql, params) {
  await pglite.exec('RESET ROLE');
  try { return (await pglite.query(sql, params)).rows; } finally { await pglite.exec('SET ROLE rito_app'); }
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', // os testes criam vários escritórios (sem a variável, só a primeira conta)
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`, DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0',
    DATAJUD_URL: 'http://127.0.0.1:9', DJEN_URL: 'http://127.0.0.1:9', IA_PROVEDOR: 'nenhum', WHATSAPP_PROVEDOR: 'simulador',
    LEGISLACAO_INDICE: criarIndiceFicticio(),
  });
  const { abrirBanco } = await import('../src/db.js');
  const { migrar } = await import('../src/migrar.js');
  abrirBanco();
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  api = criarServidor();
  await new Promise((ok) => api.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${api.address().port}`;
});

// cada passo protegido: se o preparo falhar no meio, o resto fecha mesmo assim (senão o socket prende o processo)
after(async () => {
  if (api) await new Promise((ok) => api.close(ok));
  await (await import('../src/legislacao.js')).fecharLegislacao().catch(() => {});
  await (await import('../src/db.js')).fecharBanco().catch(() => {});
  if (socket) await socket.stop().catch(() => {});
  if (pglite) await pglite.close().catch(() => {});
});

function sessao() {
  let cookie = '';
  return async (metodo, rota, corpo, { bruto = false } = {}) => {
    const r = await fetch(base + rota, {
      method: metodo,
      headers: { ...(metodo !== 'GET' ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: metodo !== 'GET' ? JSON.stringify(corpo ?? {}) : undefined,
    });
    const sc = r.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    if (bruto) return { status: r.status, headers: r.headers, buf: Buffer.from(await r.arrayBuffer()) };
    const t = await r.text();
    return { status: r.status, corpo: t ? JSON.parse(t) : null };
  };
}

const ctx = {};
const textoDe = (doc) => doc.blocos.flatMap((b) => [...(b.c ? [b.c] : []), ...(b.itens || [])]).map((c) => c.map((t) => t.x).join('')).join(' | ');

const A = sessao(), B = sessao(), SEC = sessao(), EST = sessao(), ADV = sessao(), ASS = sessao();

// PNG de 1x1 pixel (válido) e um JPEG mínimo; as medidas vêm dos bytes
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', 'base64');
const JPEG = Buffer.from('/9j/4AAQSkZJRgABAQEASABIAAD/wAARCAABAAEDASIAAhEBAxEB/9k=', 'base64');
const url = (buf, tipo = 'png') => `data:image/${tipo};base64,${buf.toString('base64')}`;
// PNG "A4" de mentira: só o cabeçalho (IHDR) com 2480x3508, para provar que as medidas vêm dos bytes
const PNG_A4 = (() => { const b = Buffer.from(PNG); b.writeUInt32BE(2480, 16); b.writeUInt32BE(3508, 20); return b; })();
const DOC = { versao: 1, blocos: [{ t: 'p', c: [{ x: 'Texto da peça fictícia.' }] }] };
const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"';
const REL = (itens) => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${itens}</Relationships>`;
const desenho = (cx, cy) => `<w:drawing><wp:anchor><wp:extent cx="${cx}" cy="${cy}"/><a:graphic><a:graphicData><a:blip r:embed="rId1"/></a:graphicData></a:graphic></wp:anchor></w:drawing>`;
function docxComCabecalho({ cx, cy, titlePg = false, imagem = PNG_A4, semImagem = false }) {
  return zip([
    ['word/document.xml', Buffer.from(`<w:document ${W}><w:body><w:p><w:r><w:t>Corpo</w:t></w:r></w:p>${titlePg ? '<w:sectPr><w:titlePg/></w:sectPr>' : ''}</w:body></w:document>`)],
    ['word/header1.xml', Buffer.from(`<w:hdr ${W}><w:p><w:r>${semImagem ? '' : desenho(cx, cy)}<w:t>Cabeçalho</w:t></w:r></w:p></w:hdr>`)],
    ['word/_rels/header1.xml.rels', Buffer.from(REL('<Relationship Id="rId1" Type="x" Target="media/image1.png"/>'))],
    ['word/media/image1.png', imagem],
  ]);
}

test('preparo: dois escritórios e equipe fictícios', async () => {
  let r = await A('POST', '/api/auth/cadastro', { escritorio: 'Escritório Exemplo A', nome: 'Dra. Ana Exemplo', email: 'ana@exemplo.test', senha: 'senha12345', oab: '000001/SP' });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.equal((await B('POST', '/api/auth/cadastro', { escritorio: 'Escritório Exemplo B', nome: 'Dr. Bruno Exemplo', email: 'bruno@exemplo.test', senha: 'senha12345' })).status, 201);
  for (const [quem, papel, email] of [[SEC, 'secretaria', 'sara@exemplo.test'], [EST, 'estagiario', 'edu@exemplo.test'], [ADV, 'advogado', 'caio@exemplo.test'], [ASS, 'assistente', 'lia@exemplo.test']]) {
    r = await A('POST', '/api/equipe', { nome: `Pessoa ${papel}`, email, papel });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.equal((await quem('POST', '/api/auth/entrar', { email, senha: r.corpo.senha_provisoria })).status, 200);
  }
});

test('timbrado: sem timbrado, o .docx sai igual ao de sempre (sem imagem, sem primeira página diferente)', () => {
  const z = lerZip(gerarDocx(DOC, {}));
  assert.ok(!Object.keys(z).some((n) => /timbrado|header2|footer2|header1\.xml\.rels/.test(n)), Object.keys(z).join(','));
  assert.ok(!/titlePg|rIdPrim/.test(z['word/document.xml']));
  assert.ok(!/<wp:anchor/.test(z['word/header1.xml'] + z['word/footer1.xml']));
  assert.deepEqual(Object.keys(z).sort(), Object.keys(lerZip(gerarDocx(DOC, {}, { timbrado: null }))).sort());
});

test('timbrado: .docx com página inteira atrás do texto em todas as páginas', () => {
  const t = validarTimbrado({ modo: 'pagina', imagem_pagina: url(PNG_A4), aparece: 'todas' });
  const z = lerZip(gerarDocx(DOC, {}, { timbrado: t }));
  assert.match(z['word/header1.xml'], /behindDoc="1"[\s\S]*relativeFrom="page"[\s\S]*cy="10692000"/, 'fundo da altura da folha (29,7 cm)');
  assert.match(z['word/header1.xml'], /r:embed="rIdTim1"/);
  assert.match(z['word/_rels/header1.xml.rels'], /Id="rIdTim1"[^>]*Target="media\/timbrado1\.png"/);
  assert.ok(z['word/media/timbrado1.png'], 'imagem dentro do arquivo');
  assert.match(z['[Content_Types].xml'], /Extension="png"/);
  assert.ok(!/titlePg/.test(z['word/document.xml']));
  assert.ok(!/<wp:anchor/.test(z['word/footer1.xml']));
});

test('timbrado: só na primeira página usa cabeçalho e rodapé próprios; faixas de topo e rodapé', () => {
  const t = validarTimbrado({ modo: 'faixas', imagem_topo: url(PNG_A4), imagem_rodape: url(JPEG, 'jpeg'), aparece: 'primeira' });
  const z = lerZip(gerarDocx(DOC, { numerar_paginas: true }, { timbrado: t }));
  assert.match(z['word/document.xml'], /<w:headerReference w:type="first" r:id="rIdPrimCab"\/>[\s\S]*<w:titlePg\/>/);
  assert.match(z['word/header2.xml'], /<wp:anchor/);
  assert.match(z['word/footer2.xml'], /<wp:anchor/);
  assert.ok(!/<wp:anchor/.test(z['word/header1.xml'] + z['word/footer1.xml']), 'nas demais páginas, sem imagem');
  assert.match(z['word/header1.xml'], /PAGE/, 'a numeração continua');
  assert.match(z['[Content_Types].xml'], /header2\.xml/);
  assert.match(z['word/_rels/document.xml.rels'], /rIdPrimRod/);
  assert.match(z['word/_rels/footer2.xml.rels'], /timbrado2\.jpeg/);
});

test('timbrado: imagem inválida é recusada (pelos bytes, não pelo nome)', () => {
  assert.throws(() => validarTimbrado({ modo: 'pagina', imagem_pagina: 'data:image/png;base64,QUJD' }), /PNG ou JPEG válida/);
  assert.throws(() => validarTimbrado({ modo: 'pagina', imagem_pagina: url(JPEG, 'png') }), /PNG ou JPEG válida/, 'JPEG disfarçado de PNG');
  assert.throws(() => validarTimbrado({ modo: 'pagina', imagem_pagina: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=' }), /PNG ou JPEG/);
  assert.throws(() => validarTimbrado({ modo: 'pagina', imagem_pagina: url(Buffer.concat([PNG, Buffer.alloc(3.2 * 1024 * 1024)])) }), /grande demais/);
  assert.throws(() => validarTimbrado({ modo: 'pagina' }), /página inteira/);
  assert.throws(() => validarTimbrado({ modo: 'faixas' }), /topo ou a do rodapé/);
  assert.throws(() => validarTimbrado({ modo: 'tela', imagem_pagina: url(PNG) }), /modo/);
  assert.ok(medidasImagem(PNG_A4).w === 2480);
});

test('timbrado: importar do .docx tira a imagem do cabeçalho; sem imagem, avisa', () => {
  const inteira = timbradoDoDocx(docxComCabecalho({ cx: 7559675, cy: 10929620, titlePg: true }));
  assert.equal(inteira.modo, 'pagina');
  assert.equal(inteira.aparece, 'primeira');
  assert.equal(inteira.imagem_pagina, url(PNG_A4));
  const faixa = timbradoDoDocx(docxComCabecalho({ cx: 7559675, cy: 900000 }));
  assert.equal(faixa.modo, 'faixas');
  assert.equal(faixa.imagem_topo, url(PNG_A4));
  assert.equal(faixa.aparece, 'todas');
  const vazio = timbradoDoDocx(docxComCabecalho({ semImagem: true }));
  assert.equal(vazio.modo, null);
  assert.match(vazio.avisos.join(' '), /Não achei imagem no cabeçalho nem no rodapé/);
  const bmp = timbradoDoDocx(docxComCabecalho({ cx: 7559675, cy: 10929620, imagem: Buffer.from('BM-nao-e-png-nem-jpeg-0123456789') }));
  assert.equal(bmp.modo, null);
  assert.match(bmp.avisos.join(' '), /só PNG e JPEG/);
  assert.throws(() => timbradoDoDocx(Buffer.from('isto não é um docx')), /Envie o timbrado/);
});

test('timbrado: rotas, permissões, auditoria e isolamento entre escritórios', async () => {
  assert.equal((await A('GET', '/api/pecas/timbrado')).corpo.timbrado, null, 'começa sem timbrado');
  const corpo = { modo: 'pagina', imagem_pagina: url(PNG_A4), aparece: 'todas' };
  // quem muda: dono e advogado
  for (const quem of [EST, SEC, ASS]) assert.equal((await quem('PUT', '/api/pecas/timbrado', corpo)).status, 403);
  assert.equal((await EST('DELETE', '/api/pecas/timbrado')).status, 403);
  assert.equal((await EST('POST', '/api/pecas/timbrado/importar', { conteudo_base64: PNG.toString('base64') })).status, 403);
  assert.equal((await A('PUT', '/api/pecas/timbrado', { ...corpo, imagem_pagina: 'data:image/png;base64,QUJD' })).status, 400);
  assert.equal((await A('PUT', '/api/pecas/timbrado', corpo)).status, 200);
  assert.equal((await ADV('PUT', '/api/pecas/timbrado', { ...corpo, aparece: 'primeira' })).status, 200);
  // quem usa vê: estagiário e assistente; secretaria não entra em peças
  for (const quem of [A, ADV, EST, ASS]) { const r = await quem('GET', '/api/pecas/timbrado'); assert.equal(r.status, 200); assert.equal(r.corpo.timbrado.modo, 'pagina'); }
  assert.equal((await EST('GET', '/api/pecas/timbrado')).corpo.pode_mudar, false);
  assert.equal((await A('GET', '/api/pecas/timbrado')).corpo.pode_mudar, true);
  assert.equal((await SEC('GET', '/api/pecas/timbrado')).status, 403);
  // o outro escritório não vê nem herda
  assert.equal((await B('GET', '/api/pecas/timbrado')).corpo.timbrado, null);
  assert.equal((await B('PUT', '/api/pecas/timbrado', { modo: 'faixas', imagem_topo: url(PNG) })).status, 200);
  assert.equal((await A('GET', '/api/pecas/timbrado')).corpo.timbrado.aparece, 'primeira', 'o de A não mudou');
  assert.equal((await A('GET', '/api/pecas/timbrado')).corpo.timbrado.imagem_topo, null);
  const linhas = await comoDono("SELECT conta_id FROM pecas_timbrado");
  assert.equal(linhas.length, 2, 'uma linha por escritório');
  // importar pela rota (corpo grande passa do limite comum)
  const docx = docxComCabecalho({ cx: 7559675, cy: 10929620 });
  const imp = await A('POST', '/api/pecas/timbrado/importar', { conteudo_base64: docx.toString('base64') });
  assert.equal(imp.status, 200, JSON.stringify(imp.corpo).slice(0, 200));
  assert.equal(imp.corpo.modo, 'pagina');
  assert.equal((await A('POST', '/api/pecas/timbrado/importar', { conteudo_base64: '***' })).status, 400);
  // auditoria de quem mudou
  const aud = await comoDono("SELECT acao FROM auditoria WHERE acao LIKE 'peca.timbrado%' ORDER BY id");
  assert.ok(aud.length >= 3 && aud.every((l) => l.acao === 'peca.timbrado_salvar'), JSON.stringify(aud));
});

test('timbrado: vale para toda peça (.docx pela rota), de quem escreve; remover volta ao que era', async () => {
  const nova = await EST('POST', '/api/pecas', { titulo: 'Peça de teste' });
  assert.equal(nova.status, 201, JSON.stringify(nova.corpo));
  const base = await EST('GET', `/api/pecas/${nova.corpo.peca.id}/docx`, undefined, { bruto: true });
  assert.equal(base.status, 200);
  const z = lerZip(base.buf);
  assert.match(z['word/header2.xml'], /<wp:anchor/, 'estagiário baixa a peça já com o timbrado do escritório (primeira página)');
  assert.equal((await EST('DELETE', '/api/pecas/timbrado')).status, 403);
  assert.equal((await A('DELETE', '/api/pecas/timbrado')).status, 200);
  assert.equal((await A('GET', '/api/pecas/timbrado')).corpo.timbrado, null);
  const sem = lerZip((await EST('GET', `/api/pecas/${nova.corpo.peca.id}/docx`, undefined, { bruto: true })).buf);
  assert.ok(!/<wp:anchor/.test(sem['word/header1.xml']) && !sem['word/header2.xml']);
  const aud = await comoDono("SELECT acao FROM auditoria WHERE acao = 'peca.timbrado_remover'");
  assert.equal(aud.length, 1);
});

test('fonte: Source Serif Pro é aceita, vai embutida no .docx e o arquivo da fonte volta ao original', async () => {
  const { ofuscarFonte } = await import('../src/pecas-doc.js');
  assert.equal((await A('PUT', '/api/pecas/config', { fonte: 'Source Serif Pro' })).status, 200);
  assert.equal((await A('PUT', '/api/pecas/config', { fonte: 'Comic Sans' })).status, 400);
  const z = lerZip(gerarDocx(DOC, { fonte: 'Source Serif Pro' }));
  assert.match(z['word/styles.xml'], /w:ascii="Source Serif Pro"/);
  assert.match(z['word/fontTable.xml'], /w:embedRegular[\s\S]*w:embedBold [\s\S]*w:embedItalic[\s\S]*w:embedBoldItalic/);
  assert.match(z['word/_rels/fontTable.xml.rels'], /fonts\/font4\.odttf/);
  assert.match(z['[Content_Types].xml'], /obfuscatedFont/);
  assert.match(z['word/_rels/document.xml.rels'], /rIdFontes/);
  assert.ok(z['word/fonts/font1.odttf'] && z['word/fonts/font4.odttf']);
  // a ofuscação é um XOR: aplicar de novo devolve a fonte (um TTF começa com 00 01 00 00)
  const guid = '{5A1D1E10-6B0A-4C57-8E31-0A5E5E7A0001}';
  const f1 = Buffer.from(z['word/fonts/font1.odttf'], 'latin1');
  assert.notDeepEqual([...f1.subarray(0, 4)], [0, 1, 0, 0], 'está ofuscada');
  assert.ok(ofuscarFonte(Buffer.from(Buffer.alloc(40, 9)), guid).subarray(0, 32).some((b) => b !== 9));
  assert.deepEqual([...ofuscarFonte(ofuscarFonte(Buffer.alloc(40, 9), guid), guid)], [...Buffer.alloc(40, 9)]);
  // outras fontes e a opção de não embutir: sem nada embutido
  assert.ok(!lerZip(gerarDocx(DOC, { fonte: 'Arial' }))['word/fontTable.xml']);
  assert.ok(!lerZip(gerarDocx(DOC, { fonte: 'Source Serif Pro' }, { embutirFonte: false }))['word/fontTable.xml']);
});

test('PDF pelo servidor: a página HTML é escapada, leva o timbrado e a numeração', async () => {
  const { htmlDaPeca } = await import('../src/pecas-pdf.js');
  const doc = { versao: 1, blocos: [{ t: 'titulo', nivel: 1, c: [{ x: 'Dos fatos' }] },
    { t: 'p', c: [{ x: '<script>alert(1)</script> & "aspas"', n: true }] },
    { t: 'imagem', src: 'data:image/svg+xml;base64,PHN2Zz48L3N2Zz4=', largura: 50 }, { t: 'imagem', src: url(PNG), largura: 50, legenda: 'Foto <b>' }] };
  const sem = htmlDaPeca(doc, { numerar_paginas: true });
  assert.ok(!sem.includes('<script>alert'), 'nada de script vindo do texto');
  assert.match(sem, /&lt;script&gt;alert\(1\)&lt;\/script&gt; &amp; &quot;aspas&quot;/);
  assert.ok(!sem.includes('svg+xml'), 'só PNG e JPEG entram');
  assert.match(sem, /Foto &lt;b&gt;/);
  assert.match(sem, /@top-right\{content:counter\(page\)/);
  assert.ok(!/background:url/.test(sem), 'sem timbrado, sem fundo');
  const todas = htmlDaPeca(doc, { margens: { sup: 4.25, esq: 3, inf: 2.5, dir: 2.5 } }, validarTimbrado({ modo: 'pagina', imagem_pagina: url(PNG_A4), aparece: 'todas' }));
  assert.match(todas, /@page\{size:A4;margin:4\.25cm 2\.5cm 2\.5cm 3cm;background:url\("data:image\/png;base64,[^"]+"\) -3cm -4\.25cm \/ 21cm 29\.7cm no-repeat;/);
  const prim = htmlDaPeca(doc, {}, validarTimbrado({ modo: 'faixas', imagem_topo: url(PNG_A4), imagem_rodape: url(JPEG, 'jpeg'), aparece: 'primeira' }));
  assert.match(prim, /@page :first\{background:url\([^)]*\) -3cm -3cm \/ 21cm auto no-repeat, url\([^)]*\) left -3cm bottom -2cm/);
  assert.match(htmlDaPeca(doc, { fonte: 'Source Serif Pro' }), /font-family:"Source Serif Pro"/);
  assert.match(htmlDaPeca(doc, { fonte: 'Source Serif Pro' }), /@font-face\{font-family:'Source Serif Pro';src:url\('file:\/\//);
});

test('PDF pelo servidor: sem navegador configurado a rota diz 501; quem não vê a peça não baixa', async () => {
  const guardado = process.env.PDF_NAVEGADOR;
  delete process.env.PDF_NAVEGADOR;
  try {
    const nova = await A('POST', '/api/pecas', { titulo: 'Peça para PDF' });
    const id = nova.corpo.peca.id;
    const r = await A('GET', `/api/pecas/${id}/pdf`);
    assert.equal(r.status, 501, JSON.stringify(r.corpo));
    assert.match(r.corpo.erro, /impressão do navegador/);
    assert.equal((await SEC('GET', `/api/pecas/${id}/pdf`)).status, 403);
    assert.equal((await B('GET', `/api/pecas/${id}/pdf`)).status, 404, 'outro escritório não baixa');
    assert.equal((await A('GET', '/api/pecas/timbrado')).corpo.pdf_servidor, false);
  } finally { if (guardado) process.env.PDF_NAVEGADOR = guardado; }
});

// com um Chromium de verdade (variável do teste); sem ele, este passo é pulado
test('PDF pelo servidor: PDF de verdade com timbrado em todas as páginas', { skip: !process.env.RITO_TESTE_NAVEGADOR && 'sem RITO_TESTE_NAVEGADOR' }, async () => {
  Object.assign(process.env, { PDF_NAVEGADOR: process.env.RITO_TESTE_NAVEGADOR, PDF_SEM_PROTECAO: '1', ...(process.env.RITO_TESTE_LIBS ? { PDF_NAVEGADOR_LIBS: process.env.RITO_TESTE_LIBS } : {}), ...(process.env.RITO_TESTE_FONTCONFIG ? { PDF_FONTCONFIG: process.env.RITO_TESTE_FONTCONFIG } : {}) });
  try {
    assert.equal((await A('PUT', '/api/pecas/timbrado', { modo: 'pagina', imagem_pagina: url(PNG_A4), aparece: 'todas' })).status, 200);
    assert.equal((await A('GET', '/api/pecas/timbrado')).corpo.pdf_servidor, true);
    const par = (i) => ({ t: 'p', c: [{ x: `Parágrafo fictício ${i}. `.repeat(25) }] });
    const nova = await A('POST', '/api/pecas', { titulo: 'Peça longa' });
    const up = await A('PUT', `/api/pecas/${nova.corpo.peca.id}`, { versao: nova.corpo.peca.versao, conteudo: { versao: 1, blocos: Array.from({ length: 30 }, (_, i) => par(i + 1)) } });
    assert.equal(up.status, 200);
    const r = await A('GET', `/api/pecas/${nova.corpo.peca.id}/pdf`, undefined, { bruto: true });
    assert.equal(r.status, 200);
    assert.equal(r.headers.get('content-type'), 'application/pdf');
    assert.match(r.headers.get('content-disposition'), /Peca-longa\.pdf/);
    assert.equal(r.buf.subarray(0, 5).toString(), '%PDF-');
    const paginas = (r.buf.toString('latin1').match(/\/Type\s*\/Page[^s]/g) || []).length;
    assert.ok(paginas >= 3, `esperava várias páginas, veio ${paginas}`);
  } finally { delete process.env.PDF_NAVEGADOR; delete process.env.PDF_SEM_PROTECAO; }
});

test('PDF pelo servidor: o navegador roda com a proteção ligada (sem --no-sandbox) e só desliga de propósito', async () => {
  const { argsDoNavegador } = await import('../src/pecas-pdf.js');
  const guardado = process.env.PDF_SEM_PROTECAO;
  delete process.env.PDF_SEM_PROTECAO;
  try {
    assert.ok(!argsDoNavegador('/tmp/x', '/tmp/x/a.html', '/tmp/x/a.pdf').includes('--no-sandbox'));
    process.env.PDF_SEM_PROTECAO = '1';
    assert.ok(argsDoNavegador('/tmp/x', '/tmp/x/a.html', '/tmp/x/a.pdf').includes('--no-sandbox'));
  } finally { if (guardado === undefined) delete process.env.PDF_SEM_PROTECAO; else process.env.PDF_SEM_PROTECAO = guardado; }
});
