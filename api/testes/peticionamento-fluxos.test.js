// E08: aprovação da peça por advogado, travas de fase dos quadros, protocolo "por fora" e cadastro do processo pelo cartão.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { criarIndiceFicticio } from './amostras/legislacao/criar-indice.js';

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

const A = sessao(), B = sessao(), ADV = sessao(), ASS = sessao(), EST = sessao(), SEC = sessao();
const ctx = {};
async function ok(quem, metodo, rota, corpo) {
  const r = await quem(metodo, rota, corpo);
  assert.ok(r.status < 300, `${metodo} ${rota}: ${r.status} ${JSON.stringify(r.corpo)}`);
  return r.corpo;
}
const doc = (x) => ({ blocos: [{ t: 'p', c: [{ x }] }] });
const PDF = Buffer.from('%PDF-1.4 comprovante ficticio').toString('base64');

test('preparo: equipe, quadro com travas e cartão', async () => {
  await ok(A, 'POST', '/api/auth/cadastro', { escritorio: 'Escritório Exemplo A', nome: 'Dra. Ana Exemplo', email: 'ana@exemplo.test', senha: 'senha12345' });
  await ok(B, 'POST', '/api/auth/cadastro', { escritorio: 'Escritório Exemplo B', nome: 'Dr. Bruno Exemplo', email: 'bruno@exemplo.test', senha: 'senha12345' });
  for (const [quem, papel, email] of [[ADV, 'advogado', 'caio@exemplo.test'], [ASS, 'assistente', 'ariel@exemplo.test'], [EST, 'estagiario', 'edu@exemplo.test'], [SEC, 'secretaria', 'sara@exemplo.test']]) {
    const r = await ok(A, 'POST', '/api/equipe', { nome: `Pessoa ${papel}`, email, papel });
    await ok(quem, 'POST', '/api/auth/entrar', { email, senha: r.senha_provisoria });
  }
  assert.equal((await ok(ASS, 'GET', '/api/eu')).permissoes.aprova, false);
  ctx.cliente = (await ok(A, 'POST', '/api/clientes', { nome: 'Maria Exemplo' })).cliente.id;
  ctx.fluxo = (await ok(A, 'POST', '/api/fluxos', { nome: 'Produção', setor: 'juridico' })).fluxo.id;
  for (const [chave, nome, exige] of [['fila', 'Fila'], ['revisao', 'Revisão', 'peca'], ['pronto', 'Pronto', 'peca_aprovada'], ['feito', 'Protocolado', 'protocolo']]) {
    ctx[chave] = (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/fases`, { nome, exige })).fase.id;
  }
  assert.equal((await A('POST', `/api/fluxos/${ctx.fluxo}/fases`, { nome: 'X', exige: 'qualquer' })).status, 400);
  ctx.card = (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/cards`, { titulo: 'Ação de Maria', cliente_id: ctx.cliente })).card.id;
});

const mover = (quem, fase) => quem('POST', `/api/cards/${ctx.card}/mover`, { fase_id: fase });

test('travas: sem peça não revisa, sem aprovação não fica pronto, sem protocolo não conclui; nada nasce em fase travada', async () => {
  let r = await mover(A, ctx.revisao);
  assert.equal(r.status, 409);
  assert.match(r.corpo.erro, /Criar peça/);
  assert.equal((await mover(A, ctx.pronto)).status, 409);
  assert.equal((await mover(A, ctx.feito)).status, 409);
  assert.equal((await A('POST', `/api/fluxos/${ctx.fluxo}/cards`, { titulo: 'Atalho', fase_id: ctx.pronto })).status, 409);

  assert.equal((await SEC('POST', `/api/cards/${ctx.card}/pecas`, {})).status, 403);
  r = await ok(EST, 'POST', `/api/cards/${ctx.card}/pecas`, {});
  ctx.peca = r.peca_id;
  assert.equal(r.pecas[0].aprovada, false);
  await ok(EST, 'POST', `/api/cards/${ctx.card}/mover`, { fase_id: ctx.revisao });
  assert.equal((await mover(A, ctx.pronto)).status, 409, 'peça sem aprovação');
});

test('aprovação: só advogado, com citações conferidas; mudar o texto derruba', async () => {
  let r = await ok(EST, 'PUT', `/api/pecas/${ctx.peca}`, { versao: 1, conteudo: doc('Nos termos do art. 99999 do Código Civil.') });
  const aprovar = (quem, extra = {}) => quem('POST', `/api/pecas/${ctx.peca}/aprovar`, { versao: r.versao, ...extra });
  for (const quem of [ASS, EST, SEC]) assert.equal((await aprovar(quem, { ciente_citacoes: true })).status, 403);
  // ninguém pinta "pronta" ou "protocolada" por fora da aprovação
  for (const situacao of ['pronta', 'protocolada']) {
    assert.equal((await A('PUT', `/api/pecas/${ctx.peca}`, { versao: r.versao, situacao })).status, 403);
  }
  const semCiencia = await aprovar(ADV);
  assert.equal(semCiencia.status, 409, JSON.stringify(semCiencia.corpo));
  assert.match(semCiencia.corpo.erro, /não verificada/);
  const feita = await aprovar(ADV, { ciente_citacoes: true });
  assert.equal(feita.status, 200, JSON.stringify(feita.corpo));
  assert.equal(feita.corpo.peca.situacao, 'pronta');
  assert.equal(feita.corpo.citacoes.nao_verificadas.length, 1);

  // salvar sem mudar nada mantém a aprovação; mudar o texto derruba
  r = await ok(EST, 'PUT', `/api/pecas/${ctx.peca}`, { versao: r.versao, situacao: 'pronta', conteudo: doc('Nos termos do art. 99999 do Código Civil.') });
  assert.equal((await ok(A, 'GET', `/api/cards/${ctx.card}/juridico`)).pecas[0].aprovada, true);
  r = await ok(EST, 'PUT', `/api/pecas/${ctx.peca}`, { versao: r.versao, situacao: 'pronta', conteudo: doc('Texto trocado.') });
  assert.equal(r.peca.situacao, 'revisao');
  assert.equal((await mover(A, ctx.pronto)).status, 409);
  assert.equal((await aprovar(A)).status, 200);
  assert.equal((await mover(EST, ctx.pronto)).status, 403, 'estagiário não finaliza nem com a peça aprovada');
  assert.equal((await mover(ASS, ctx.pronto)).status, 200);
});

test('assistente não tira a trava da fase, não assina como advogado e peça de outro cliente não destrava', async () => {
  assert.equal((await ASS('PATCH', `/api/fluxos/${ctx.fluxo}/fases/${ctx.pronto}`, { exige: null })).status, 403);
  assert.equal((await ASS('PATCH', `/api/fluxos/${ctx.fluxo}/fases/${ctx.pronto}`, { nome: 'Pronto', exige: 'peca_aprovada' })).status, 200);
  const gerada = await ok(ASS, 'POST', '/api/pecas', { modelo: 'padrao:manifestacao' });
  assert.ok(!JSON.stringify(gerada.peca.conteudo).includes('Pessoa assistente'));
  const outro = (await ok(A, 'POST', '/api/clientes', { nome: 'Outra Pessoa' })).cliente.id;
  const alheia = (await ok(A, 'POST', '/api/pecas', { cliente_id: outro })).peca.id;
  assert.equal((await A('POST', `/api/cards/${ctx.card}/pecas`, { peca_id: alheia })).status, 409);
});

test('automação não atravessa a trava', async () => {
  const a = (await ok(A, 'POST', '/api/automacoes', { nome: 'Pular', fluxo_id: ctx.fluxo,
    gatilho: { tipo: 'card_criado' }, acoes: [{ tipo: 'mover', fase_id: ctx.pronto }] })).automacao;
  await ok(A, 'PATCH', `/api/automacoes/${a.id}`, { ativa: true });
  const card = (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/cards`, { titulo: 'Outro' })).card.id;
  await (await import('../src/automacoes.js')).rodadaAutomacoes();
  assert.equal((await ok(A, 'GET', `/api/cards/${card}`)).card.fase_id, ctx.fila, 'ficou onde estava');
  const x = (await ok(A, 'GET', `/api/automacoes/execucoes?automacao=${a.id}`)).execucoes;
  assert.match(JSON.stringify(x), /precisa aprovar/);
});

test('por fora: número e comprovante, só com peça aprovada; depois o cartão conclui', async () => {
  const anexo = (await ok(A, 'POST', '/api/documentos', { titulo: 'Comprovante', nome_arquivo: 'c.pdf', conteudo_base64: PDF, card_id: ctx.card })).documento.id;
  const registrar = (quem, corpo) => quem('POST', `/api/cards/${ctx.card}/protocolo`, corpo);
  assert.equal((await registrar(EST, { numero: '123', anexo_id: anexo })).status, 403);
  assert.equal((await registrar(SEC, { numero: '123', anexo_id: anexo })).status, 403);
  assert.equal((await registrar(ASS, { numero: '123' })).status, 400, 'sem comprovante');
  assert.equal((await registrar(ASS, { numero: '', anexo_id: anexo })).status, 400, 'sem número');
  assert.equal((await registrar(ASS, { numero: 'X', anexo_id: anexo, data_protocolo: '2999-01-01' })).status, 400, 'data futura');
  const feito = await registrar(ASS, { numero: 'PROT-123', anexo_id: anexo, data_protocolo: '2026-03-10' });
  assert.equal(feito.status, 201);
  assert.deepEqual([feito.corpo.protocolos[0].data_protocolo, feito.corpo.protocolos[0].acao_nova], ['2026-03-10', true], 'cartão sem processo: ação nova');
  const painel = await ok(A, 'GET', '/api/paineis/contratos?ano=2026&mes=3');
  assert.deepEqual(painel.protocolos.map((p) => [p.numero, p.data, p.cliente]), [['PROT-123', '2026-03-10', 'Maria Exemplo']]);
  await ok(ASS, 'POST', `/api/cards/${ctx.card}/mover`, { fase_id: ctx.feito });
});

test('cadastrar o processo a partir do cartão liga cartão, processo e peça', async () => {
  const cadastrar = (quem, corpo) => quem('POST', `/api/cards/${ctx.card}/processo`, corpo);
  assert.equal((await cadastrar(EST, {})).status, 403);
  assert.equal((await cadastrar(A, {})).status, 400, 'sem número');
  const r = await cadastrar(A, { numero_cnj: '0000832-35.2018.4.01.3202', orgao_julgador: '1ª Vara', area: 'Cível', tipo_acao: 'Cobrança', valor_causa: 1500 });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  const [p] = await comoDono('SELECT orgao_julgador, area, tipo_acao, valor_causa::int AS v FROM processos WHERE id = $1', [r.corpo.processo_id]);
  assert.deepEqual(p, { orgao_julgador: '1ª Vara', area: 'Cível', tipo_acao: 'Cobrança', v: 1500 });
  const j = await ok(A, 'GET', `/api/cards/${ctx.card}/juridico`);
  assert.equal(j.processo_id, r.corpo.processo_id);
  assert.equal((await ok(A, 'GET', `/api/pecas/${ctx.peca}`)).peca.processo_id, r.corpo.processo_id);
});

test('petição criada pelo cartão usa a qualificação, a parte contrária, o relato e o valor da causa', async () => {
  for (const [chave, tipo] of [['parte_contraria', 'texto_curto'], ['relato_fatos', 'texto_longo'], ['valor_causa', 'moeda']]) {
    await ok(A, 'POST', '/api/fluxo-campos', { rotulo: chave, chave, tipo });
  }
  const cliente = (await ok(A, 'POST', '/api/clientes', { nome: 'Joana Exemplo', cpf_cnpj: '11144477735', endereco: 'Rua do Exemplo, 100, Manaus/AM',
    nacionalidade: 'Brasileira', estado_civil: 'solteira', profissao: 'aposentada', rg: '0000000-0 SSP/AM' })).cliente.id;
  const novo = async (valores) => (await ok(A, 'POST', `/api/fluxos/${ctx.fluxo}/cards`, { titulo: 'Caso com dados', cliente_id: cliente, valores })).card.id;
  const criar = async (card) => {
    const { peca_id: id } = await ok(A, 'POST', `/api/cards/${card}/pecas`, { modelo: 'padrao:inicial' });
    const r = await ok(A, 'GET', `/api/pecas/${id}`);
    return { ...r, texto: r.peca.conteudo.blocos.map((b) => (b.c || []).map((t) => t.x).join('')).join('\n') };
  };
  const card = await novo({ parte_contraria: 'Banco Fictício S.A.', relato_fatos: 'Descontos desde março.', valor_causa: 1234550 });
  const cheia = await criar(card);
  assert.match(cheia.texto, /JOANA EXEMPLO, brasileira, solteira, aposentada, portador\(a\) do RG nº 0000000-0 SSP\/AM, inscrito\(a\) no CPF sob o nº 111\.444\.777-35, residente e domiciliado\(a\) em Rua do Exemplo/);
  assert.match(cheia.texto, /em face de BANCO FICTÍCIO S\.A\./);
  assert.match(cheia.texto, /Descontos desde março\./);
  assert.match(cheia.texto, /R\$ 12\.345,50/);
  assert.ok(!cheia.pendentes.some((p) => ['parte_contraria', 'valor_causa', 'caso.relato'].includes(p)));

  // sem os dados no cartão: a parte contrária fica marcada para preencher e o relato não vira pendência
  const vazia = await criar(await novo({}));
  assert.ok(vazia.pendentes.includes('parte_contraria') && !vazia.pendentes.includes('caso.relato'));

  // o número do cartão não entra pelo corpo do pedido
  const avulsa = await ok(A, 'POST', '/api/pecas', { modelo: 'padrao:inicial', cliente_id: cliente, card_id: card, cardId: card });
  assert.ok(avulsa.pendentes.includes('parte_contraria'));

  // valor da causa do cartão (centavos) chega em reais ao processo
  const r = await ok(A, 'POST', `/api/cards/${card}/processo`, { numero_cnj: '0000001-57.2024.8.04.0001' }, 200);
  assert.equal((await comoDono('SELECT valor_causa::text AS v FROM processos WHERE id = $1', [r.processo_id]))[0].v, '12345.50');
});

test('auditoria de quem gerou, editou, aprovou e protocolou; e o outro escritório não alcança nada', async () => {
  const aud = await comoDono("SELECT acao FROM auditoria WHERE acao LIKE 'peca.%'");
  for (const a of ['peca.gerar', 'peca.editar', 'peca.aprovar', 'peca.protocolar_por_fora']) assert.ok(aud.some((x) => x.acao === a), a);
  assert.equal((await B('GET', `/api/cards/${ctx.card}/juridico`)).status, 404);
  assert.equal((await B('POST', `/api/pecas/${ctx.peca}/aprovar`, { versao: 1 })).status, 404);
});
