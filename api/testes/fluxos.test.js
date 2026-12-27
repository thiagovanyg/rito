// Testes dos quadros de trabalho (E03 do plano): configuração, cartões, formulário obrigatório, passagens restritas,
// envio para outro quadro, validação de CPF/moeda/data, filtros, duplicados, importação, papéis, cargos, anexos,
// tarefas, isolamento entre escritórios (RLS), processo restrito, LGPD e auditoria.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco, cnj, pastaDocs;

function sessao() {
  let cookie = null;
  return async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, {
      method: metodo,
      headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, corpo: await res.json().catch(() => null) };
  };
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  pastaDocs = fs.mkdtempSync(path.join(os.tmpdir(), 'rito-fluxos-'));
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1',
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app',
    PG_MAX_CONEXOES: '1',
    MONITOR: '0',
    WHATSAPP_PROVEDOR: 'simulador',
    IA_PROVEDOR: 'nenhum',
    DOCS_PASTA: pastaDocs,
  });
  delete process.env.DATAJUD_API_KEY;
  const db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { digitoVerificador } = await import('../src/cnj.js');
  cnj = (n) => `${n}-${digitoVerificador(n, '2026', '8', '26', '0100')}.2026.8.26.0100`;
  const { criarServidor } = await import('../server.js');
  servidor = criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok) => servidor?.close(ok));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
  if (pastaDocs) fs.rmSync(pastaDocs, { recursive: true, force: true });
});

const A = sessao(); // responsável do escritório A
const B = sessao(); // responsável do escritório B
const ADV = sessao();
const EST = sessao(); // estagiária que só vê processos liberados
const SEC = sessao();
const ctx = {};

// CPF e CNPJ fictícios com dígitos válidos
const CPF = '529.982.247-25';
const CNPJ = '11.222.333/0001-81';

async function ok(sessaoDe, metodo, caminho, corpo, status) {
  const r = await sessaoDe(metodo, caminho, corpo);
  assert.equal(r.status, status ?? (metodo === 'POST' ? 201 : 200), `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}

test('preparação: dois escritórios, equipe, cliente e processo', async () => {
  await ok(A, 'POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' });
  await ok(B, 'POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' });
  for (const [s, papel, email] of [[ADV, 'advogado', 'adv@alfa.test'], [EST, 'estagiario', 'est@alfa.test'], [SEC, 'secretaria', 'sec@alfa.test']]) {
    const m = await ok(A, 'POST', '/api/equipe', { nome: `Pessoa ${papel}`, email, papel });
    ctx[papel] = m.usuario.id;
    await ok(s, 'POST', '/api/auth/entrar', { email, senha: m.senha_provisoria }, 200);
  }
  ctx.cliente = (await ok(A, 'POST', '/api/clientes', { nome: 'Cliente Fictício', tipo_pessoa: 'PF' })).cliente.id;
  ctx.processo = (await ok(A, 'POST', '/api/processos', { numero_cnj: cnj('0000201') })).processo.id;
});

test('configurar quadro: só responsável e advogado; campos, fases e formulários', async () => {
  for (const s of [SEC, EST]) assert.equal((await s('POST', '/api/fluxos', { nome: 'X' })).status, 403, 'não configura');
  assert.equal((await A('POST', '/api/fluxos', {})).status, 400, 'nome obrigatório');

  ctx.crm = (await ok(ADV, 'POST', '/api/fluxos', { nome: 'Comercial', setor: 'comercial', cor: '#1D3A33' })).fluxo.id;
  ctx.prod = (await ok(A, 'POST', '/api/fluxos', { nome: 'Produção', setor: 'juridico' })).fluxo.id;
  assert.equal((await A('POST', '/api/fluxos', { nome: 'comercial' })).status, 409, 'nome não repete');

  const campo = async (corpo) => (await ok(A, 'POST', '/api/fluxo-campos', corpo)).campo;
  ctx.f = {
    telefone: await campo({ rotulo: 'Telefone', tipo: 'telefone' }),
    cpf: await campo({ rotulo: 'CPF', tipo: 'cpf' }),
    valor: await campo({ rotulo: 'Honorários previstos', tipo: 'moeda' }),
    area: await campo({ rotulo: 'Área', tipo: 'selecao', opcoes: { lista: ['Trabalhista', 'Cível'] } }),
    empresa: await campo({ rotulo: 'Empresa', tipo: 'texto_curto' }),
    admissao: await campo({ rotulo: 'Data de admissão', tipo: 'data' }),
    relato: await campo({ rotulo: 'Relato', tipo: 'texto_longo' }),
    contrato: await campo({ rotulo: 'Contrato assinado', tipo: 'arquivo' }),
  };
  assert.equal(ctx.f.admissao.chave, 'data_de_admissao', 'chave gerada a partir do nome');
  assert.equal((await A('POST', '/api/fluxo-campos', { rotulo: 'Telefone', tipo: 'telefone' })).corpo.campo.chave, 'telefone_2');
  assert.equal((await A('POST', '/api/fluxo-campos', { rotulo: 'Outro', chave: 'cpf', tipo: 'cpf' })).status, 409);
  assert.equal((await A('POST', '/api/fluxo-campos', { rotulo: 'Lista', tipo: 'selecao' })).status, 400, 'lista sem opções');
  assert.equal((await A('PATCH', `/api/fluxo-campos/${ctx.f.cpf.id}`, { tipo: 'texto_curto' })).status, 400, 'tipo não muda');

  const fase = async (fluxo, corpo) => (await ok(A, 'POST', `/api/fluxos/${fluxo}/fases`, corpo)).fase.id;
  ctx.lead = await fase(ctx.crm, { nome: 'Lead' });
  ctx.reuniao = await fase(ctx.crm, { nome: 'Reunião', prazo_dias: 3 });
  ctx.ganho = await fase(ctx.crm, { nome: 'Fechou', conclusao: true });
  ctx.perda = await fase(ctx.crm, { nome: 'Perdido', conclusao: true });
  ctx.analise = await fase(ctx.prod, { nome: 'Análise' });
  ctx.redacao = await fase(ctx.prod, { nome: 'Redação' });

  const form = (fluxo, faseId, itens) => ok(A, 'PUT', `/api/fluxos/${fluxo}/formularios`, { fase_id: faseId, itens });
  await form(ctx.crm, null, [{ campo_id: ctx.f.telefone.id, obrigatorio: true }, { campo_id: ctx.f.area.id }]);
  await form(ctx.crm, ctx.lead, [
    { campo_id: ctx.f.area.id, obrigatorio: true },
    // só obrigatória quando a área é trabalhista
    { campo_id: ctx.f.empresa.id, obrigatorio: true, visivel_se: { campo_id: ctx.f.area.id, operador: 'igual', valor: 'Trabalhista' } },
  ]);
  await form(ctx.prod, null, [{ campo_id: ctx.f.relato.id, obrigatorio: true }]);

  await ok(A, 'PATCH', `/api/fluxos/${ctx.crm}`, { config: { fases_ganho: [ctx.ganho], fases_perda: [ctx.perda], motivos_de_perda: ['Preço', 'Sem retorno'], campo_valor: 'honorarios_previstos' } });
  assert.equal((await A('PATCH', `/api/fluxos/${ctx.crm}`, { config: { fases_ganho: [ctx.analise] } })).status, 400, 'fase de outro quadro');

  const d = await ok(SEC, 'GET', `/api/fluxos/${ctx.crm}`);
  assert.equal(d.fases.length, 4);
  assert.equal(d.formularios.length, 2);
  assert.equal(d.fluxo.cor, '#1d3a33');
});

test('criar cartão: formulário inicial, validação de CPF, telefone, moeda e data', async () => {
  const criar = (corpo, s = SEC) => s('POST', `/api/fluxos/${ctx.crm}/cards`, corpo);
  let r = await criar({ titulo: 'Maria Exemplo' });
  assert.equal(r.status, 400);
  assert.deepEqual(r.corpo.faltando, ['Telefone']);
  for (const [valores, motivo] of [
    [{ telefone: '123' }, /telefone inválido/i],
    [{ telefone: '(11) 98888-7777', cpf: '111.111.111-11' }, /CPF inválido/],
    [{ telefone: '(11) 98888-7777', honorarios_previstos: 'muito' }, /valor inválido/],
    [{ telefone: '(11) 98888-7777', data_de_admissao: '2026-02-30' }, /inválida/],
    [{ telefone: '(11) 98888-7777', area: 'Penal' }, /opções/],
    [{ telefone: '(11) 98888-7777', inventado: 1 }, /desconhecido/],
    [{ telefone: '(11) 98888-7777', contrato_assinado: [1] }, /depois de criar/],
  ]) {
    r = await criar({ titulo: 'Maria Exemplo', valores });
    assert.equal(r.status, 400, JSON.stringify(valores));
    assert.match(r.corpo.erro, motivo);
  }
  assert.equal((await criar({ titulo: 'Atalho', fase_id: ctx.ganho, valores: { telefone: '11988887777' } })).status, 403, 'secretaria começa na primeira fase');

  r = await criar({ titulo: 'Maria Exemplo', tags: ['indicação'], valores: { telefone: '(11) 98888-7777', cpf: CPF, honorarios_previstos: 'R$ 1.500,50', data_de_admissao: '2020-03-01' } });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  ctx.card = r.corpo.card.id;
  assert.deepEqual(r.corpo.card.valores, { telefone: '11988887777', cpf: '52998224725', data_de_admissao: '2020-03-01' }, 'sem permissão de valores, a moeda não volta');
  assert.equal((await ok(A, 'GET', `/api/cards/${r.corpo.card.id}`)).card.valores.honorarios_previstos, 150050, 'mas foi gravada');
  assert.equal(r.corpo.card.fase_nome, 'Lead');
  assert.deepEqual(r.corpo.possiveis_duplicados, []);
});

test('mover de fase: obrigatórios (inclusive condicionais), prazo da fase e motivo da perda', async () => {
  const mover = (corpo) => SEC('POST', `/api/cards/${ctx.card}/mover`, corpo);
  let r = await mover({ fase_id: ctx.reuniao });
  assert.equal(r.status, 400);
  assert.deepEqual(r.corpo.faltando, ['Área']);
  r = await mover({ fase_id: ctx.reuniao, valores: { area: 'Trabalhista' } });
  assert.deepEqual(r.corpo.faltando, ['Empresa'], 'campo que só aparece para trabalhista');
  const antes = (await ok(SEC, 'GET', `/api/cards/${ctx.card}`)).card;
  assert.equal(antes.fase_id, ctx.lead);
  assert.equal(antes.valores.area, undefined, 'recusado não grava nada');

  r = await mover({ fase_id: ctx.reuniao, valores: { area: 'Trabalhista', empresa: 'Empresa Fictícia' } });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.card.fase_nome, 'Reunião');
  assert.match(r.corpo.card.vence_na_fase_em, /^\d{4}-\d{2}-\d{2}$/);

  assert.equal((await mover({ fase_id: ctx.analise })).status, 400, 'fase de outro quadro');
  assert.equal((await mover({ fase_id: ctx.perda })).status, 400, 'perda pede o motivo');
  assert.equal((await mover({ fase_id: ctx.perda, motivo_perda: 'Qualquer' })).status, 400);
  r = await mover({ fase_id: ctx.perda, motivo_perda: 'Preço' });
  assert.equal(r.corpo.card.motivo_perda, 'Preço');
  r = await mover({ fase_id: ctx.reuniao });
  assert.equal(r.corpo.card.motivo_perda, null, 'voltou: some o motivo');
});

test('passagens restritas entre fases', async () => {
  await ok(A, 'PATCH', `/api/fluxos/${ctx.crm}`, { config: { restringir_movimento: true } });
  await ok(A, 'PUT', `/api/fluxos/${ctx.crm}/transicoes`, { transicoes: [{ de: ctx.reuniao, para: ctx.ganho }] });
  let r = await ADV('POST', `/api/cards/${ctx.card}/mover`, { fase_id: ctx.lead });
  assert.equal(r.status, 409);
  assert.match(r.corpo.erro, /não permite passar de "Reunião" para "Lead"/);
  r = await ADV('POST', `/api/cards/${ctx.card}/mover`, { fase_id: ctx.ganho });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
});

test('enviar para outro quadro: o mesmo cartão leva os valores e o histórico', async () => {
  const antes = await ok(A, 'GET', `/api/cards/${ctx.card}`);
  let r = await ADV('POST', `/api/cards/${ctx.card}/enviar`, { fluxo_id: ctx.prod });
  assert.equal(r.status, 400);
  assert.deepEqual(r.corpo.faltando, ['Relato'], 'formulário inicial do destino');
  r = await ADV('POST', `/api/cards/${ctx.card}/enviar`, { fluxo_id: ctx.prod, valores: { relato: 'Relato fictício do caso.' } });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.card.id, ctx.card, 'não é cópia');
  assert.equal(r.corpo.card.fluxo_nome, 'Produção');
  assert.equal(r.corpo.card.fase_nome, 'Análise');
  assert.equal(r.corpo.card.valores.cpf, '52998224725');

  const d = await ok(A, 'GET', `/api/cards/${ctx.card}`);
  assert.ok(d.eventos.length > antes.eventos.length);
  assert.deepEqual(d.eventos.filter((e) => e.tipo === 'moveu').map((e) => e.para), ['Reunião', 'Perdido', 'Reunião', 'Fechou']);
  const passagem = d.eventos.find((e) => e.tipo === 'fluxo');
  assert.equal(`${passagem.de} → ${passagem.para}`, 'Comercial → Produção');
  assert.equal((await A('GET', `/api/fluxos/${ctx.crm}/cards`)).corpo.quantidade, 0);
});

test('editar, comentar, tarefa, arquivar e anexo', async () => {
  let r = await ok(EST, 'PATCH', `/api/cards/${ctx.card}`, { titulo: 'Maria Exemplo (revisto)', responsavel_id: ctx.estagiario, cliente_id: ctx.cliente, valores: { empresa: 'Outra Fictícia' } });
  assert.equal(r.card.cliente_nome, 'Cliente Fictício');
  assert.equal((await A('PATCH', `/api/cards/${ctx.card}`, { cliente_id: 999999 })).status, 400);
  assert.equal((await A('PATCH', `/api/cards/${ctx.card}`, {})).status, 400);

  await ok(EST, 'POST', `/api/cards/${ctx.card}/comentarios`, { texto: 'Falta a carteira de trabalho.' });
  const t = (await ok(EST, 'POST', `/api/cards/${ctx.card}/tarefas`, { titulo: 'Pedir documentos' })).tarefa;
  assert.equal(t.card_id, ctx.card);
  await ok(EST, 'POST', `/api/tarefas/${t.id}/concluir`, {}, 200);

  const pdf = Buffer.from('%PDF-1.4 ficticio').toString('base64');
  const doc = (await ok(A, 'POST', '/api/documentos', { titulo: 'Contrato', nome_arquivo: 'c.pdf', conteudo_base64: pdf, card_id: ctx.card })).documento;
  ctx.doc = doc.id;
  assert.equal(doc.card_id, ctx.card);
  assert.equal(doc.cliente_id, ctx.cliente, 'herda o cliente do cartão');
  assert.equal((await A('PATCH', `/api/cards/${ctx.card}`, { valores: { contrato_assinado: [doc.id + 99] } })).status, 400);
  await ok(A, 'PATCH', `/api/cards/${ctx.card}`, { valores: { contrato_assinado: [doc.id] } });

  const d = await ok(A, 'GET', `/api/cards/${ctx.card}`);
  assert.equal(d.comentarios[0].texto, 'Falta a carteira de trabalho.');
  assert.equal(d.tarefas[0].situacao, 'concluida');
  assert.equal(d.anexos[0].id, doc.id);
  for (const tipo of ['criado', 'moveu', 'fluxo', 'campo', 'comentario', 'tarefa', 'arquivo']) assert.ok(d.eventos.some((e) => e.tipo === tipo), tipo);

  await ok(SEC, 'POST', `/api/cards/${ctx.card}/arquivar`, {}, 200);
  assert.equal((await A('PATCH', `/api/cards/${ctx.card}`, { titulo: 'X' })).status, 409, 'arquivado não se mexe');
  assert.equal((await A('GET', `/api/fluxos/${ctx.prod}/cards`)).corpo.quantidade, 0);
  assert.equal((await A('GET', `/api/fluxos/${ctx.prod}/cards?arquivados=1`)).corpo.quantidade, 1);
  await ok(SEC, 'POST', `/api/cards/${ctx.card}/desarquivar`, {}, 200);
});

test('filtros e duplicados', async () => {
  const c = await ok(A, 'POST', `/api/fluxos/${ctx.prod}/cards`, { titulo: 'João Teste', tags: ['urgente'], prazo: '2027-01-10', valores: { relato: '100% de horas extras', telefone: '11988887777', area: 'Cível' } });
  ctx.card2 = c.card.id;
  assert.deepEqual(c.possiveis_duplicados, [ctx.card], 'mesmo telefone');

  const ids = async (q, s = A) => (await ok(s, 'GET', `/api/fluxos/${ctx.prod}/cards?${q}`)).cards.map((x) => x.id).sort();
  assert.deepEqual(await ids(''), [ctx.card, ctx.card2].sort());
  assert.deepEqual(await ids(`fase=${ctx.analise}&responsavel=${ctx.estagiario}`), [ctx.card]);
  assert.deepEqual(await ids('tags=urgente'), [ctx.card2]);
  assert.deepEqual(await ids('texto=100%25'), [ctx.card2]);
  assert.deepEqual(await ids('prazo_de=2027-01-01&prazo_ate=2027-01-31'), [ctx.card2]);
  assert.deepEqual(await ids('criado_ate=2000-01-01'), []);
  assert.deepEqual(await ids(`campo.cpf=${encodeURIComponent(CPF)}`), [ctx.card]);
  assert.deepEqual(await ids('campo.area=Cível'), [ctx.card2]);
  assert.deepEqual(await ids('campo.honorarios_previstos=1.500,50'), [ctx.card]);
  assert.equal((await A('GET', `/api/fluxos/${ctx.prod}/cards?campo.nada=1`)).status, 400);

  const d = await ok(A, 'GET', `/api/fluxos/${ctx.prod}/duplicados`);
  assert.deepEqual(d.grupos.map((g) => g.por), ['telefone']);
});

test('importar planilha: só o responsável; tudo ou nada; simulação', async () => {
  const csv = `titulo;fase;Telefone;CPF;Honorários previstos;Data de admissão;responsavel\n"Ana; a primeira";Redação;(21) 97777-6666;;2.000,00;05/04/2021;adv@alfa.test\nBeto;;21966665555;${CPF};;;\n`;
  const importar = (s, corpo) => s('POST', `/api/fluxos/${ctx.prod}/importar`, corpo);
  assert.equal((await importar(ADV, { csv })).status, 403);

  let r = await importar(A, { csv: `${csv}Caio;Inexistente;abc;;;;\n` });
  assert.equal(r.status, 400, JSON.stringify(r.corpo));
  assert.equal(r.corpo.erros[0].linha, 4);
  assert.equal((await A('GET', `/api/fluxos/${ctx.prod}/cards`)).corpo.quantidade, 2, 'nada foi importado');
  assert.equal((await importar(A, { csv: 'titulo;Coluna estranha\nX;1\n' })).status, 400);

  r = await importar(A, { csv, simular: true });
  assert.equal(r.status, 200);
  assert.deepEqual([r.corpo.linhas, r.corpo.importados, r.corpo.possiveis_duplicados], [2, 0, 1]);
  r = await importar(A, { csv });
  assert.equal(r.status, 201, JSON.stringify(r.corpo));
  assert.equal(r.corpo.importados, 2);
  const [ana] = (await ok(A, 'GET', `/api/fluxos/${ctx.prod}/cards?texto=primeira`)).cards;
  assert.equal(ana.titulo, 'Ana; a primeira');
  assert.equal(ana.fase_nome, 'Redação');
  assert.equal(ana.responsavel_id, ctx.advogado);
  assert.equal(ana.valores.honorarios_previstos, 200000);
  assert.equal(ana.valores.data_de_admissao, '2021-04-05');
});

test('não apaga o que tem cartão; apaga o que está vazio', async () => {
  assert.equal((await A('DELETE', `/api/fluxos/${ctx.prod}`, {})).status, 409);
  assert.equal((await A('DELETE', `/api/fluxos/${ctx.prod}/fases/${ctx.analise}`, {})).status, 409);
  assert.equal((await A('PATCH', `/api/fluxos/${ctx.prod}/fases/${ctx.analise}`, { ativo: false })).status, 409);
  assert.equal((await A('DELETE', `/api/fluxo-campos/${ctx.f.relato.id}`, {})).status, 409, 'campo em uso');
  assert.equal((await SEC('DELETE', `/api/fluxos/${ctx.crm}`, {})).status, 403);

  await ok(A, 'DELETE', `/api/fluxos/${ctx.crm}/fases/${ctx.perda}`, {});
  const d = await ok(A, 'GET', `/api/fluxos/${ctx.crm}`);
  assert.deepEqual([d.fluxo.config.fases_perda, d.fluxo.config.fases_ganho], [[], [ctx.ganho]]);
  await ok(A, 'DELETE', `/api/fluxos/${ctx.crm}`, {});
  assert.equal((await A('GET', `/api/fluxos/${ctx.crm}`)).status, 404);
});

test('isolamento: o outro escritório não vê nem mexe em nada', async () => {
  assert.equal((await B('GET', '/api/fluxos')).corpo.fluxos.length, 0);
  assert.equal((await B('GET', '/api/fluxo-campos')).corpo.campos.length, 0);
  for (const [m, caminho, corpo] of [
    ['GET', `/api/fluxos/${ctx.prod}`], ['GET', `/api/fluxos/${ctx.prod}/cards`], ['POST', `/api/fluxos/${ctx.prod}/cards`, { titulo: 'x' }],
    ['GET', `/api/cards/${ctx.card}`], ['PATCH', `/api/cards/${ctx.card}`, { titulo: 'x' }], ['POST', `/api/cards/${ctx.card}/mover`, { fase_id: ctx.redacao }],
    ['POST', `/api/cards/${ctx.card}/comentarios`, { texto: 'x' }],
  ]) assert.equal((await B(m, caminho, corpo)).status, 404, `${m} ${caminho}`);
  assert.equal((await B('GET', `/api/documentos?cartao=${ctx.card}`)).corpo.documentos.length, 0);

  const meu = (await ok(B, 'POST', '/api/fluxos', { nome: 'Produção' })).fluxo.id;
  await ok(B, 'POST', `/api/fluxos/${meu}/fases`, { nome: 'Única' });
  assert.equal((await B('PUT', `/api/fluxos/${meu}/formularios`, { fase_id: null, itens: [{ campo_id: ctx.f.cpf.id }] })).status, 400, 'campo do outro escritório');
  const cartao = (await ok(B, 'POST', `/api/fluxos/${meu}/cards`, { titulo: 'Do Beta' })).card.id;
  assert.equal((await B('POST', `/api/cards/${cartao}/enviar`, { fluxo_id: ctx.prod })).status, 404);
  assert.equal((await B('PATCH', `/api/cards/${cartao}`, { cliente_id: ctx.cliente })).status, 400);
});

test('cartão ligado a processo segue quem pode ver o processo', async () => {
  await ok(A, 'PATCH', `/api/equipe/${ctx.estagiario}`, { acesso_processos: 'selecionados' });
  await ok(A, 'PATCH', `/api/cards/${ctx.card2}`, { processo_id: ctx.processo });
  assert.equal((await EST('GET', `/api/cards/${ctx.card2}`)).status, 404);
  assert.ok(!(await EST('GET', `/api/fluxos/${ctx.prod}/cards`)).corpo.cards.some((c) => c.id === ctx.card2));
  assert.equal((await ADV('GET', `/api/cards/${ctx.card2}`)).status, 200);
  await ok(A, 'PATCH', `/api/equipe/${ctx.estagiario}`, { acesso_processos: 'todos' });
});

test('revisão: secretaria sem conteúdo de processo, valores em R$ só com permissão, campo em uso', async () => {
  const proc = (await ok(A, 'POST', '/api/fluxo-campos', { rotulo: 'Processo vinculado', tipo: 'vinculo_processo' })).campo;
  // secretaria vê só a lista de processos: não lê cartão ligado a processo nem liga um
  assert.equal((await SEC('GET', `/api/cards/${ctx.card2}`)).status, 404);
  assert.ok(!(await SEC('GET', `/api/fluxos/${ctx.prod}/cards`)).corpo.cards.some((c) => c.id === ctx.card2));
  assert.equal((await SEC('PATCH', `/api/cards/${ctx.card}`, { processo_id: ctx.processo })).status, 403);
  assert.equal((await SEC('PATCH', `/api/cards/${ctx.card}`, { valores: { [proc.chave]: ctx.processo } })).status, 403);

  // sem cargo, valores em R$ só para o responsável e para quem tem faturar/gerir cobrança (regra do financeiro)
  for (const s of [EST, ADV]) {
    assert.equal((await ok(s, 'GET', `/api/cards/${ctx.card}`)).card.valores.honorarios_previstos, undefined);
    assert.equal((await s('GET', `/api/fluxos/${ctx.prod}/cards?campo.honorarios_previstos=1`)).status, 403);
    assert.equal((await s('PATCH', `/api/cards/${ctx.card}`, { valores: { honorarios_previstos: 1 } })).status, 403, 'não sobrescreve às cegas');
  }
  assert.equal((await ok(A, 'GET', `/api/cards/${ctx.card}`)).card.valores.honorarios_previstos, 150050);

  // campo em uso por cartão que quem apaga não enxerga: continua em uso
  const nota = (await ok(A, 'POST', '/api/fluxo-campos', { rotulo: 'Nota interna', tipo: 'texto_curto' })).campo;
  await ok(A, 'PATCH', `/api/cards/${ctx.card2}`, { valores: { [nota.chave]: 'x' } });
  await ok(A, 'PATCH', `/api/equipe/${ctx.advogado}`, { acesso_processos: 'selecionados' });
  assert.equal((await ADV('GET', `/api/cards/${ctx.card2}`)).status, 404, 'o advogado não enxerga este cartão');
  assert.equal((await ADV('DELETE', `/api/fluxo-campos/${nota.id}`, {})).status, 409);
  await ok(A, 'PATCH', `/api/equipe/${ctx.advogado}`, { acesso_processos: 'todos' });

  // configuração com tipo errado é recusada
  assert.equal((await A('PATCH', `/api/fluxos/${ctx.prod}`, { config: { campo_valor: ['x'] } })).status, 400);
  assert.equal((await A('PATCH', `/api/fluxos/${ctx.prod}`, { config: { layout_card: [1] } })).status, 400);
  assert.equal((await A('PATCH', `/api/fluxos/${ctx.prod}`, { config: { layout_card: null } })).status, 200);
});

test('quadro restrito a um cargo, e cargo sem valores', async () => {
  const perm = (modulos, especiais = []) => ({ modulos, especiais });
  const cargo = async (nome, papel, permissoes) => (await ok(A, 'POST', '/api/cargos', { nome, papel_base: papel, permissoes })).cargo.id;
  const recepcao = await cargo('Recepção', 'secretaria', perm({ fluxos: ['ver', 'criar', 'editar'], documentos: ['ver'], agenda: ['ver', 'editar'] }));
  const outro = await cargo('Outro', 'estagiario', perm({ agenda: ['ver'] }));
  await ok(A, 'POST', '/api/cargos/atribuir', { usuario_id: ctx.secretaria, cargo_id: recepcao }, 200);

  // sem cargo marcado no quadro: todos com acesso a quadros veem; sem ver valores, a moeda não sai
  let r = await ok(SEC, 'GET', `/api/cards/${ctx.card}`);
  assert.equal(r.card.valores.honorarios_previstos, undefined);
  assert.equal(r.card.valores.cpf, '52998224725');
  assert.ok(r.eventos.filter((e) => e.dados?.chave === 'honorarios_previstos').every((e) => e.de === null && e.para === null));
  assert.equal((await SEC('GET', `/api/fluxos/${ctx.prod}/cards?campo.honorarios_previstos=1`)).status, 403);
  assert.equal((await A('GET', `/api/fluxos/${ctx.prod}/cards?texto=150050`)).corpo.quantidade, 1, 'o responsável acha pelo valor');
  assert.equal((await SEC('GET', `/api/fluxos/${ctx.prod}/cards?texto=150050`)).corpo.quantidade, 0, 'a busca não entrega o valor');
  await ok(SEC, 'PATCH', `/api/cards/${ctx.card}`, { valores: { honorarios_previstos: null, empresa: 'Fictícia 3' } });
  assert.equal((await ok(A, 'GET', `/api/cards/${ctx.card}`)).card.valores.honorarios_previstos, 150050, 'não apaga o que não vê');
  assert.equal((await SEC('DELETE', `/api/fluxos/${ctx.prod}`, {})).status, 403);

  // quadro marcado só para outro cargo: some para a recepção e para quem não tem cargo (menos advogado)
  await ok(A, 'POST', `/api/cards/${ctx.card}/tarefas`, { titulo: 'Tarefa interna do quadro', responsavel_id: ctx.advogado });
  await ok(A, 'PATCH', `/api/fluxos/${ctx.prod}`, { config: { cargos: [outro] } });
  const tarefasDe = async (s) => (await ok(s, 'GET', '/api/tarefas?situacao=todas')).tarefas.map((t) => t.titulo);
  assert.ok(!(await tarefasDe(EST)).includes('Tarefa interna do quadro'), 'tarefa de quadro que não vê');
  assert.ok((await tarefasDe(ADV)).includes('Tarefa interna do quadro'));
  assert.equal((await SEC('GET', '/api/fluxos')).corpo.fluxos.length, 0);
  assert.equal((await SEC('GET', `/api/cards/${ctx.card}`)).status, 404);
  assert.equal((await SEC('GET', `/api/documentos?cartao=${ctx.card}`)).corpo.documentos.length, 0);
  assert.equal((await SEC('GET', `/api/documentos/${ctx.doc}/download`)).status, 404);
  assert.equal((await EST('GET', `/api/cards/${ctx.card}`)).status, 404);
  const achados = async (s) => (await s('GET', '/api/busca?q=Contrato')).corpo.grupos.find((g) => g.tipo === 'documentos')?.itens.length || 0;
  assert.equal(await achados(EST), 0, 'a busca geral não mostra anexo de quadro restrito');
  assert.equal(await achados(ADV), 1);
  assert.equal((await ADV('GET', `/api/cards/${ctx.card}`)).status, 200);
  assert.equal((await A('PATCH', `/api/fluxos/${ctx.prod}`, { config: { cargos: [999999] } })).status, 400);

  await ok(A, 'PATCH', `/api/fluxos/${ctx.prod}`, { config: { cargos: [recepcao] } });
  assert.equal((await SEC('GET', `/api/cards/${ctx.card}`)).status, 200);
  assert.equal((await SEC('GET', `/api/documentos?cartao=${ctx.card}`)).corpo.documentos.length, 1);

  // cargo sem o módulo de quadros não entra
  await ok(A, 'POST', '/api/cargos/atribuir', { usuario_id: ctx.estagiario, cargo_id: outro }, 200);
  assert.equal((await EST('GET', '/api/fluxos')).status, 403);
});

test('LGPD: exportar inclui os cartões e anonimizar limpa os dados', async () => {
  const exp = await ok(A, 'GET', `/api/clientes/${ctx.cliente}/exportar`);
  assert.equal(exp.cartoes.length, 1);
  assert.equal(exp.cartoes[0].valores.cpf, '52998224725');
  await ok(A, 'POST', `/api/clientes/${ctx.cliente}/anonimizar`, { confirmar: true }, 200);
  const d = await ok(A, 'GET', `/api/cards/${ctx.card}`);
  assert.deepEqual(d.card.valores, {});
  assert.match(d.card.titulo, /anonimizado/);
  assert.ok(!JSON.stringify([d.eventos, d.comentarios]).includes('52998224725'));
  assert.ok(!JSON.stringify(d.comentarios).includes('carteira'));
  assert.ok(d.tarefas.length >= 2 && d.tarefas.every((t) => t.titulo === '[anonimizado LGPD]'), 'tarefas do cartão anonimizadas');
});

test('chave de integração mexe em cartões, mas não configura nem importa', async () => {
  const { token } = await ok(A, 'POST', '/api/tokens', { nome: 'Integração', escopo: 'escrita', dias: 7 });
  const comChave = async (rota, corpo) => (await fetch(base + rota, { method: 'POST',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify(corpo) })).status;
  assert.equal(await comChave(`/api/fluxos/${ctx.prod}/cards`, { titulo: 'Criado pela integração', valores: { relato: 'x' } }), 201);
  for (const rota of ['/api/fluxos', `/api/fluxos/${ctx.prod}/fases`, '/api/fluxo-campos', `/api/fluxos/${ctx.prod}/importar`]) {
    assert.equal(await comChave(rota, { nome: 'x', csv: 'titulo\nx' }), 403, rota);
  }
});

test('auditoria registra a configuração', async () => {
  const { registros } = await ok(A, 'GET', '/api/auditoria?limite=500');
  const acoes = new Set(registros.map((x) => x.acao));
  for (const a of ['fluxo.criar', 'fluxo.editar', 'fluxo.apagar', 'fluxo.importar', 'fluxo.passagens', 'fase.criar', 'fase.apagar', 'campo.criar', 'formulario.salvar']) {
    assert.ok(acoes.has(a), a);
  }
});

test('regras puras: planilha e condições', async () => {
  const { lerCsv, chaveDe, visivel } = await import('../src/fluxos.js');
  assert.deepEqual(lerCsv('﻿a,b\r\n"x ""y""",2\r\n\r\n'), { cabecalho: ['a', 'b'], linhas: [['x "y"', '2']] });
  assert.equal(chaveDe('Número do processo'), 'numero_do_processo');
  const campos = new Map([[1, { chave: 'x', tipo: 'texto_curto' }]]);
  assert.equal(visivel({ visivel_se: { campo_id: 1, operador: 'contem', valor: 'ab' } }, { x: 'CABO' }, campos), true);
  assert.equal(visivel({ visivel_se: { campo_id: 1, operador: 'vazio' } }, { x: 'a' }, campos), false);
});

test('lista de cartões: soma do campo de valor e marca de formulário pendente (telas da E04)', async () => {
  const fluxo = (await ok(A, 'POST', '/api/fluxos', { nome: 'Somas', setor: 'comercial' })).fluxo.id;
  const fase = (await ok(A, 'POST', `/api/fluxos/${fluxo}/fases`, { nome: 'Única' })).fase.id;
  await ok(A, 'PUT', `/api/fluxos/${fluxo}/formularios`, { fase_id: fase, itens: [{ campo_id: ctx.f.empresa.id, obrigatorio: true }] });
  await ok(A, 'PATCH', `/api/fluxos/${fluxo}`, { config: { campo_valor: 'honorarios_previstos' } });
  await ok(A, 'POST', `/api/fluxos/${fluxo}/cards`, { titulo: 'Um', valores: { honorarios_previstos: '10,00', empresa: 'Fictícia' } });
  await ok(A, 'POST', `/api/fluxos/${fluxo}/cards`, { titulo: 'Dois', valores: { honorarios_previstos: '5,50' } });

  const r = await ok(A, 'GET', `/api/fluxos/${fluxo}/cards?fase=${fase}&limite=1`);
  assert.equal(r.soma, 1550, 'soma todos do filtro, não só a página');
  assert.equal(r.quantidade, 2);
  const todos = (await ok(A, 'GET', `/api/fluxos/${fluxo}/cards`)).cards;
  assert.deepEqual(Object.fromEntries(todos.map((c) => [c.titulo, c.formulario_pendente])), { Um: false, Dois: true });
  const sec = await ok(SEC, 'GET', `/api/fluxos/${fluxo}/cards`);
  assert.equal(sec.soma, undefined, 'quem não vê valores não recebe a soma');
  assert.equal((await B('GET', `/api/fluxos/${fluxo}/cards`)).status, 404, 'o outro escritório não vê');
});

test('grupo do formulário é guardado; a área do direito acompanha o tipo de ação', async () => {
  const { areaDoTipo } = await import('../src/fluxos.js');
  const area = { ativo: true, opcoes: { lista: ['Cível', 'Consumidor', 'Família e Sucessões', 'Outra', 'Outra coisa'] } };
  assert.equal(areaDoTipo('Família - Divórcio', area), 'Família e Sucessões');
  assert.equal(areaDoTipo('Consumidor - Aéreo', area), 'Consumidor');
  for (const t of ['Outro', 'Fam - X', 'Outra - X', 'Eleitoral - X']) assert.equal(areaDoTipo(t, area), null, t);
  assert.equal(areaDoTipo('Cível - Execução', undefined), null);

  const campo = async (chave, lista) => (await ok(A, 'POST', '/api/fluxo-campos', { rotulo: chave, chave, tipo: 'selecao', opcoes: { lista } })).campo;
  const cArea = await campo('area_direito', ['Cível', 'Família e Sucessões']);
  const cTipo = await campo('tipo_acao', ['Cível - Execução', 'Família - Divórcio', 'Outro']);
  const fluxo = (await ok(A, 'POST', '/api/fluxos', { nome: 'Grupos' })).fluxo.id;
  const fase = (await ok(A, 'POST', `/api/fluxos/${fluxo}/fases`, { nome: 'Única' })).fase.id;
  await ok(A, 'PUT', `/api/fluxos/${fluxo}/formularios`, { fase_id: fase, itens: [{ campo_id: cTipo.id, grupo: '  O caso ' }, { campo_id: cArea.id }] });
  const { itens } = (await ok(A, 'GET', `/api/fluxos/${fluxo}`)).formularios[0];
  assert.deepEqual(itens.map((i) => i.grupo), ['O caso', undefined]);
  assert.equal((await A('PUT', `/api/fluxos/${fluxo}/formularios`, { fase_id: fase, itens: [{ campo_id: cTipo.id, grupo: 'x'.repeat(61) }] })).status, 400);

  const { card } = await ok(A, 'POST', `/api/fluxos/${fluxo}/cards`, { titulo: 'Caso', valores: { tipo_acao: 'Família - Divórcio' } });
  assert.equal(card.valores.area_direito, 'Família e Sucessões');
  const editar = async (valores) => (await ok(A, 'PATCH', `/api/cards/${card.id}`, { valores })).card.valores.area_direito;
  assert.equal(await editar({ tipo_acao: 'Cível - Execução' }), 'Cível', 'trocou o tipo, trocou a área');
  assert.equal(await editar({ tipo_acao: 'Família - Divórcio', area_direito: null }), undefined, 'a escolha da pessoa vale');
  assert.equal(await editar({ area_direito: 'Cível' }), 'Cível', 'mexer só na área não é desfeito');
  assert.equal(await editar({ tipo_acao: 'Outro' }), 'Cível', 'tipo sem área conhecida não apaga nada');
});
