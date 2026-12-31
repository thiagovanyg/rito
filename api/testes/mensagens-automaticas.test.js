// WhatsApp › Mensagens automáticas: respostas a clientes (ligar, desligar, editar), lembretes, avisos, quem pode mudar e
// o que fica registrado. Dados fictícios. O que nunca sai pelo número pessoal e pelos extras está em wa-privacidade-pessoal
// e wa-varias-sessoes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco;
const ctx = {};

async function req(metodo, caminho, { corpo, cookie } = {}) {
  const res = await fetch(`${base}${caminho}`, {
    method: metodo,
    headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
    body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
  });
  const setCookie = res.headers.get('set-cookie');
  return { status: res.status, dados: await res.json().catch(() => null), cookie: setCookie ? setCookie.split(';')[0] : cookie };
}
const dona = (metodo, caminho, corpo) => req(metodo, caminho, { corpo, cookie: ctx.dona });
async function ok(metodo, caminho, corpo) {
  const r = await dona(metodo, caminho, corpo);
  assert.ok(r.status < 300, `${metodo} ${caminho}: ${r.status} ${JSON.stringify(r.dados)}`);
  return r.dados;
}
async function sql(comando, params) {
  await pglite.exec('RESET ROLE');
  try { return (await pglite.query(comando, params)).rows; } finally { await pglite.exec('SET ROLE rito_app'); }
}
const ESCRITORIO = 'Escritório Fictício';
const zap = async (numero, texto) => (await ok('POST', '/api/whatsapp/simulador/mensagem', { numero, texto }));
// cada passo recomeça com as conversas fora da fila e sem pausa, senão o assistente fica quieto
const recomecar = () => sql('UPDATE wa_conversas SET aguardando_equipe_desde = NULL, pausado_ate = NULL, ia_pausada = false');
let fones = 0;
async function novoCliente(nome) {
  const telefone = `2194444${String(++fones).padStart(4, '0')}`;
  const c = await ok('POST', '/api/clientes', { nome, telefone, whatsapp_autorizado: true });
  return { id: c.cliente.id, telefone, conversa: async () => (await sql('SELECT * FROM wa_conversas WHERE numero = $1', [`55${telefone}`]))[0] };
}
const auditoria = async (acao) => (await sql('SELECT usuario_nome, antes, depois FROM auditoria WHERE acao = $1 ORDER BY id', [acao]));

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1', DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app', PG_MAX_CONEXOES: '1', MONITOR: '0', WHATSAPP_PROVEDOR: 'simulador', WA_SIMULADOR_MS: '0', IA_PROVEDOR: 'nenhum',
    WA_RESPOSTAS_AUTO_HORA: '500',
    RITO_CHAVE_SEGREDOS: 'chave-mestra-de-teste-com-mais-de-32-caracteres-seguros', DATAJUD_URL: 'http://127.0.0.1:9', DATAJUD_TENTATIVAS: '1',
  });
  const db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  servidor = criarServidor();
  await new Promise((pronto) => servidor.listen(0, '127.0.0.1', pronto));
  base = `http://127.0.0.1:${servidor.address().port}`;

  const cad = await req('POST', '/api/auth/cadastro', { corpo: { escritorio: ESCRITORIO, nome: 'Dora Dona', email: 'dora@auto.test', senha: 'SenhaForte123' } });
  assert.equal(cad.status, 201, JSON.stringify(cad.dados));
  ctx.dona = cad.cookie;
  await ok('POST', '/api/whatsapp/qr/iniciar', {});
  await ok('POST', '/api/whatsapp/qr/consultar', {});
  for (const [papel, nome] of [['advogado', 'Abel Advogado'], ['secretaria', 'Sara Secretária']]) {
    const email = `${papel}@auto.test`;
    const eq = await ok('POST', '/api/equipe', { nome, email, papel });
    ctx[papel] = (await req('POST', '/api/auth/entrar', { corpo: { email, senha: eq.senha_provisoria } })).cookie;
  }
  // expediente o tempo todo: a frase de "fora do expediente" não entra nas comparações
  await ok('PATCH', '/api/whatsapp/config', { expediente: { dias: [0, 1, 2, 3, 4, 5, 6], ini: '00:00', fim: '23:59' }, janela: { ini: '00:00', fim: '23:59' } });
});

after(async () => {
  if (servidor) await new Promise((pronto) => servidor.close(pronto));
  if (fecharBanco) await fecharBanco();
  if (socket) await socket.stop();
  if (pglite) await pglite.close();
});

const menu = (nome, abertura) => `${abertura ?? `Olá, ${nome}! Aqui é a secretaria virtual do ${ESCRITORIO}.\nPosso ajudar com:`}\n2 - Falar com a equipe\n3 - Seus próximos compromissos\nResponda com o número.`;

test('quem nunca editou recebe exatamente o texto de sempre', async () => {
  const c = await novoCliente('Maria Exemplo');
  const esperado = [
    ['oi', menu('Maria')],
    ['3', 'Não encontrei compromisso marcado para você. Se quiser marcar um atendimento, responda 2 que a equipe fala com você.'],
    ['1', 'A consulta do andamento por aqui não está liberada para o seu cadastro. Avisei a equipe, que vai responder por aqui.'],
    ['qual o horário do fórum', 'Recebi sua mensagem e passei para a equipe, que vai responder por aqui.'],
    ['atendente', 'Certo, Maria! Avisei a equipe, que vai responder por aqui assim que possível.'],
  ];
  for (const [manda, volta] of esperado) {
    await recomecar();
    assert.equal((await zap(c.telefone, manda)).resposta.texto, volta, manda);
  }
});

test('texto editado vale na resposta seguinte; restaurar volta ao padrão; variáveis e tamanho são conferidos', async () => {
  const textos = {
    cliente_menu: 'Oi, {nome}! {{escritorio}} por aqui.\n{opcoes}',
    cliente_atendente: '{nome}, já chamei alguém.',
    cliente_sem_consulta: 'Esse dado a equipe passa, {nome}.',
    cliente_sem_compromisso: 'Nada na agenda, {nome}.',
    cliente_recebida: 'Recebido no {escritorio}.',
  };
  await ok('PATCH', '/api/whatsapp/config', { modelos: textos });
  const c = await novoCliente('Nina Exemplo');
  const esperado = [
    ['oi', `Oi, Nina! ${ESCRITORIO} por aqui.\n2 - Falar com a equipe\n3 - Seus próximos compromissos`],
    ['3', 'Nada na agenda, Nina.'],
    ['1', 'Esse dado a equipe passa, Nina.'],
    ['qual o horário do fórum', `Recebido no ${ESCRITORIO}.`],
    ['atendente', 'Nina, já chamei alguém.'],
  ];
  for (const [manda, volta] of esperado) {
    await recomecar();
    assert.equal((await zap(c.telefone, manda)).resposta.texto, volta, manda);
  }
  // com processo liberado, o convite ao resumo continua sendo acrescentado sozinho
  await ok('POST', '/api/processos', { numero_cnj: '0000832-35.2018.4.01.3202', cliente_ids: [c.id], polo: 'ativo' });
  await ok('PATCH', '/api/whatsapp/config', { consulta_processos: 'todos' });
  await recomecar();
  assert.equal((await zap(c.telefone, 'preciso de uma coisa')).resposta.texto, `Recebido no ${ESCRITORIO}. Se quiser o resumo do andamento do seu processo, responda 1.`);
  await ok('PATCH', '/api/whatsapp/config', { consulta_processos: 'alguns' });

  for (const [chave, ruim] of [['cliente_recebida', ''], ['cliente_recebida', '   '], ['cliente_recebida', 'x'.repeat(1001)], ['cliente_recebida', 'Oi {cpf}'],
    ['cliente_atendente', 'Oi {opcoes}'], ['cliente_menu', 'Menu sem a lista']]) {
    const r = await dona('PATCH', '/api/whatsapp/config', { modelos: { [chave]: ruim } });
    assert.equal(r.status, 400, `${chave}: ${ruim.slice(0, 20)}`);
  }
  const antes = (await ok('GET', '/api/whatsapp/config')).config.modelos;
  assert.equal(antes.cliente_recebida, textos.cliente_recebida, 'o que foi recusado não mudou nada');

  const volta = await ok('PATCH', '/api/whatsapp/config', { modelos: Object.fromEntries(Object.keys(textos).map((k) => [k, null])) });
  const { padrao } = await ok('GET', '/api/whatsapp/config');
  for (const k of Object.keys(textos)) assert.equal(volta.config.modelos[k], padrao.modelos[k], k);
  await recomecar();
  assert.equal((await zap(c.telefone, 'atendente')).resposta.texto, 'Certo, Nina! Avisei a equipe, que vai responder por aqui assim que possível.');

  const reg = (await auditoria('whatsapp.config')).find((a) => a.depois.textos?.cliente_atendente === textos.cliente_atendente);
  assert.equal(reg.usuario_nome, 'Dora Dona');
  assert.equal(reg.antes.textos.cliente_atendente, padrao.modelos.cliente_atendente, 'fica o texto de antes e o de depois');
});

test('respostas desligadas: nada sai sozinho, a conversa vai para a equipe e o SAIR continua valendo; religou, volta', async () => {
  const c = await novoCliente('Olga Exemplo');
  assert.deepEqual((await ok('PATCH', '/api/whatsapp', { ia_ligada: false })).assistente, { ligado: false });
  for (const texto of ['oi', '1', '2', '3', 'atendente', 'quero saber do processo']) {
    await recomecar();
    const r = await zap(c.telefone, texto);
    assert.equal(r.acao, 'equipe', texto);
    assert.equal(r.resposta, undefined, texto);
    assert.ok((await c.conversa()).aguardando_equipe_desde, `${texto}: espera a equipe`);
  }
  // o pedido de não receber mais lembretes é atendido do mesmo jeito
  assert.equal((await zap(c.telefone, 'SAIR')).acao, 'sair');
  assert.equal((await sql('SELECT whatsapp_autorizado AS a FROM clientes WHERE id = $1', [c.id]))[0].a, false);

  await ok('PATCH', '/api/whatsapp', { ia_ligada: true });
  await recomecar();
  assert.equal((await zap(c.telefone, 'oi')).acao, 'menu');
  const regs = await auditoria('whatsapp.respostas_clientes');
  assert.deepEqual(regs.map((a) => [a.usuario_nome, a.antes.ligadas, a.depois.ligadas]), [['Dora Dona', true, false], ['Dora Dona', false, true]]);
});

test('cada botão faz uma coisa: respostas a clientes desligadas não desligam o assistente de contatos novos', async () => {
  const { config } = await ok('GET', '/api/whatsapp/assistente');
  await ok('PUT', '/api/whatsapp/assistente', { ...config, ativo: true });
  await ok('PATCH', '/api/whatsapp', { ia_ligada: false });
  const r = await zap('21955550001', 'oi, preciso de um advogado');
  assert.equal(r.acao, 'triagem', JSON.stringify(r));
  await ok('PUT', '/api/whatsapp/assistente', { ...config, ativo: false });
  await ok('PATCH', '/api/whatsapp', { ia_ligada: true });
  const regs = await auditoria('whatsapp.assistente');
  assert.deepEqual(regs.map((a) => a.depois.ativo), [true, false]);
});

test('lembrete desligado depois de entrar na fila não sai; religado, volta para a fila; a resposta 1 vale sempre', async () => {
  const c = await novoCliente('Paula Exemplo');
  const inicio = new Date(Date.now() + 3 * 3600000).toISOString();
  const situacoes = () => sql('SELECT situacao, erro FROM wa_fila WHERE cliente_id = $1 ORDER BY id', [c.id]);
  await ok('POST', '/api/compromissos', { cliente_id: c.id, tipo: 'atendimento', inicio });
  assert.deepEqual((await situacoes()).map((x) => x.situacao), ['pendente']);
  await ok('PATCH', '/api/whatsapp/config', { confirmar_atendimento: { ativo: false } });
  await ok('POST', '/api/whatsapp/fila/enviar', {});
  assert.deepEqual(await situacoes(), [{ situacao: 'cancelada', erro: 'Este lembrete foi desligado pelo escritório.' }]);

  await ok('PATCH', '/api/whatsapp/config', { confirmar_atendimento: { ativo: true } });
  const { enfileirarLembretes } = await import('../src/secretaria.js');
  const { comConta } = await import('../src/db.js');
  await comConta(1, () => enfileirarLembretes());
  await ok('POST', '/api/whatsapp/fila/enviar', {});
  assert.deepEqual((await situacoes()).map((x) => x.situacao), ['cancelada', 'enviada']);

  await ok('PATCH', '/api/whatsapp', { ia_ligada: false });
  await recomecar();
  const r = await zap(c.telefone, '1');
  assert.equal(r.acao, 'confirmou');
  assert.match(r.resposta.texto, /Está confirmado/);
  await ok('PATCH', '/api/whatsapp', { ia_ligada: true });
});

test('aviso do processo que já estava na fila: desligado cancela, "revisar antes" segura para o advogado', async () => {
  const c = await novoCliente('Rita Exemplo');
  const proc = (await sql('SELECT id FROM processos LIMIT 1'))[0].id;
  // cliente vinculado e com a consulta liberada: sem as travas do escritório, este aviso SAIRIA
  await ok('POST', `/api/processos/${proc}/clientes`, { cliente_id: c.id });
  await ok('PATCH', '/api/whatsapp/config', { consulta_processos: 'todos' });
  const enfileirar = () => sql(`INSERT INTO wa_fila (conta_id, tipo, cliente_id, processo_id, jid, texto) VALUES (1, 'atualizacao', $1, $2, $3, 'Aviso fictício') RETURNING id`,
    [c.id, proc, `55${c.telefone}@s.whatsapp.net`]).then((x) => x[0].id);
  const item = async (id) => (await sql('SELECT situacao, erro FROM wa_fila WHERE id = $1', [id]))[0];

  await ok('PATCH', '/api/whatsapp/config', { atualizar_cliente: { modo: 'revisar' } });
  const segurado = await enfileirar();
  await ok('POST', '/api/whatsapp/fila/enviar', {});
  assert.equal((await item(segurado)).situacao, 'revisao');
  await ok('PATCH', '/api/whatsapp/config', { atualizar_cliente: { modo: 'desligado' } });
  const cancelado = await enfileirar();
  await ok('POST', '/api/whatsapp/fila/enviar', {});
  assert.deepEqual(await item(cancelado), { situacao: 'cancelada', erro: 'Os avisos ao cliente foram desligados pelo escritório.' });

  // desligados, o aviso que esperava revisão não pode ser aprovado (seria cancelado sem ninguém saber); descartar pode
  const aprovar = await dona('POST', `/api/whatsapp/avisos/${segurado}/aprovar`, {});
  assert.equal(aprovar.status, 409, JSON.stringify(aprovar.dados));
  assert.match(aprovar.dados.erro, /desligados/);
  assert.equal((await item(segurado)).situacao, 'revisao');
  assert.equal((await sql('SELECT count(*)::int AS n FROM wa_mensagens WHERE texto = $1', ['Aviso fictício']))[0].n, 0, 'nada saiu');
  await ok('POST', `/api/whatsapp/avisos/${segurado}/descartar`, {});
  await ok('PATCH', '/api/whatsapp/config', { atualizar_cliente: { modo: 'automatico' } });
});

test('"Enviar lembrete agora" (clique de uma pessoa) sai mesmo com o lembrete automático desligado', async () => {
  await ok('PATCH', '/api/whatsapp/config', { confirmar_atendimento: { ativo: false }, instrucoes_audiencia: { ativo: false } });
  for (const [tipo, naFila] of [['atendimento', 'confirmacao'], ['audiencia', 'instrucoes']]) {
    const c = await novoCliente('Rita Exemplo');
    const inicio = new Date(Date.now() + 3 * 3600000).toISOString();
    const { compromisso } = await ok('POST', '/api/compromissos', { cliente_id: c.id, tipo, inicio });
    const r = await dona('POST', `/api/compromissos/${compromisso.id}/lembrete`, {});
    assert.equal(r.status, 202, JSON.stringify(r.dados));
    await ok('POST', '/api/whatsapp/fila/enviar', {});
    assert.deepEqual(await sql('SELECT tipo, situacao, erro FROM wa_fila WHERE cliente_id = $1', [c.id]), [{ tipo: naFila, situacao: 'enviada', erro: null }]);
  }
  await ok('PATCH', '/api/whatsapp/config', { confirmar_atendimento: { ativo: true }, instrucoes_audiencia: { ativo: true } });
});

test('só o dono liga, desliga e edita; a bolinha da aba apaga quando tudo está desligado', async () => {
  for (const papel of ['advogado', 'secretaria']) {
    for (const [metodo, caminho, corpo] of [['PATCH', '/api/whatsapp', { ia_ligada: false }], ['PATCH', '/api/whatsapp/config', { modelos: { cliente_recebida: 'Outro' } }],
      ['PATCH', '/api/whatsapp/config', { confirmar_atendimento: { ativo: false } }], ['PUT', '/api/whatsapp/assistente', { ativo: true }]]) {
      assert.equal((await req(metodo, caminho, { cookie: ctx[papel], corpo })).status, 403, `${papel} ${caminho}`);
    }
  }
  assert.equal((await ok('GET', '/api/whatsapp')).automaticas_ligadas, true);
  await ok('PATCH', '/api/whatsapp', { ia_ligada: false });
  await ok('PATCH', '/api/whatsapp/config', { saudacao_lead: { ativo: false }, confirmar_atendimento: { ativo: false }, instrucoes_audiencia: { ativo: false }, atualizar_cliente: { modo: 'desligado' } });
  assert.equal((await ok('GET', '/api/whatsapp')).automaticas_ligadas, false);
});
