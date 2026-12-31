// Rotas das automações dos quadros. Configurar: responsável e advogado que veem todos os processos, só em quadros que veem. O que manda ou
// recebe dados de outro sistema (webhook) e a liberação de um número de WhatsApp para envio automático: só o
// responsável. Quem não vê valores em R$ não mexe em automação que cite campo de moeda.
// O motor está em src/automacoes.js e as regras em src/automacoes-regras.js.
import crypto from 'node:crypto';
import { linha, linhas, query, transacao, ctx } from './db.js';
import { booleano, falha, inteiro, opcao, texto } from './http.js';
import { exigirAdvogado, exigirDono, veTodosProcessos } from './auth.js';
import { registrarAuditoria } from './auditoria.js';
import { cifrar, CONTEXTO } from './segredos.js';
import { validarUrl } from './webhooks.js';
import { origemPublica } from './rotas-conexoes.js';
import { permissoesDe } from './rotas-cobranca.js';
import { calcularSemValores, podeVerFluxo } from './fluxos.js';
import { catalogo } from './rotas-fluxos.js';
import {
  ACOES, BUSCAR_POR, camposCitados, condicoesAtendidas, EM_BREVE, GATILHOS, lerAcoes, lerCondicoes, lerGatilho, OPERADORES_AUTO,
  preencher, valorDoModelo, VARIAVEIS,
} from './automacoes-regras.js';
import { provedorDaConta } from './whatsapp.js';
import { ambiente, despertar, hashDaEntrada, lerCard, novoTokenDeEntrada } from './automacoes.js';

const auditar = (u, req, acao, entidadeId, depois = null) => registrarAuditoria({ usuario: u, acao, entidade: 'automacao', entidadeId, depois, req });
const usaWebhook = (d) => d.gatilho?.tipo === 'webhook' || (d.acoes || []).some((a) => a.tipo === 'webhook');

async function contexto(u) {
  const fluxos = (await linhas('SELECT id, nome, ativo, config FROM fluxos ORDER BY posicao, id')).filter((f) => podeVerFluxo(u, f.config));
  const fases = await linhas('SELECT id, fluxo_id, nome, ativo FROM fluxo_fases ORDER BY posicao, id');
  const { modo } = await provedorDaConta(u.conta_id); // o provedor da Organização é o de Conexões
  return {
    fluxos: new Map(fluxos.map((f) => [f.id, { id: f.id, nome: f.nome, ativo: f.ativo,
      fases: fases.filter((x) => x.fluxo_id === f.id).map(({ id, nome, ativo }) => ({ id, nome, ativo })) }])),
    cat: await catalogo(),
    membros: new Set((await linhas('SELECT id FROM usuarios WHERE conta_id = $1 AND ativo', [u.conta_id])).map((x) => x.id)),
    numeros: new Map((await linhas(`SELECT id, nome, CASE WHEN principal THEN $1 ELSE provedor END AS provedor, ativo, envia_automacao, funcao
      FROM wa_numeros ORDER BY principal DESC, id`, [modo])).map((n) => [n.id, n])),
    oabs: new Set((await linhas('SELECT id FROM oabs_monitoradas')).map((o) => o.id)),
    agentes: new Map((await linhas(`SELECT a.id, a.nome, a.tipo FROM agentes a JOIN agentes_versoes v ON v.agente_id = a.id AND v.versao = a.versao_atual
      WHERE NOT a.arquivado AND v.config->>'tarefa' IS DISTINCT FROM 'relato_conversa' ORDER BY a.nome`)).map((g) => [g.id, g])),
  };
}

const citaMoeda = (def, cat) => [...camposCitados(def)].some((c) => cat.porChave.get(c)?.tipo === 'moeda');

function exigirPermissao(u, def, cat) {
  if (usaWebhook(def) && u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório cria ou altera automações que mandam ou recebem dados de outros sistemas.');
  if (u.__semValores && citaMoeda(def, cat)) falha(403, 'Seu acesso não vê valores em R$: esta automação usa um campo de valor.');
}

/** Confere a definição inteira (Quando, Se, Então) contra o que existe no escritório e o que a pessoa enxerga. */
function lerDefinicao(corpo, fluxoId, c, u) {
  const fluxo = c.fluxos.get(fluxoId);
  if (!fluxo) falha(404, 'Quadro não encontrado.');
  const ctxRegras = { ...c, fluxo };
  const def = { gatilho: lerGatilho(corpo.gatilho, ctxRegras), condicoes: lerCondicoes(corpo.condicoes, ctxRegras), acoes: lerAcoes(corpo.acoes, ctxRegras) };
  for (const a of def.acoes) if (a.tipo === 'webhook') a.url = validarUrl(a.url);
  exigirPermissao(u, def, c.cat);
  return def;
}

const apresentar = (a, u) => ({
  id: a.id, fluxo_id: a.fluxo_id, nome: a.nome, descricao: a.descricao, ativa: a.ativa, gatilho: a.gatilho, condicoes: a.condicoes,
  acoes: u.papel === 'dono' ? a.acoes : a.acoes.map((x) => (x.tipo === 'webhook' ? { ...x, url: '' } : x)),
  so_responsavel: usaWebhook(a), tem_endereco: a.gatilho.tipo === 'webhook',
  ...(a.ultima === undefined ? {} : { ultima_execucao: a.ultima, erros: a.erros }),
});

async function buscar(id, c, u) {
  const a = await linha('SELECT * FROM automacoes WHERE id = $1', [id]);
  if (!a || !c.fluxos.has(a.fluxo_id) || (u.__semValores && citaMoeda(a, c.cat))) falha(404, 'Automação não encontrada.');
  return a;
}

// endereço de entrada: o token só aparece agora (o banco guarda o hash)
async function criarEndereco(req, automacaoId, contaId) {
  const token = novoTokenDeEntrada();
  await query(`INSERT INTO automacao_entradas (token_hash, conta_id, automacao_id) VALUES ($1, $2, $3)
    ON CONFLICT (conta_id, automacao_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, criado_em = now()`, [hashDaEntrada(token), contaId, automacaoId]);
  return `${origemPublica(req)}/api/entrada/${token}`;
}

async function criarSegredo(automacaoId, contaId) {
  const segredo = `whsec_${crypto.randomBytes(24).toString('base64url')}`;
  await query('UPDATE automacoes SET segredo_cifrado = $2 WHERE id = $1', [automacaoId, cifrar(segredo, CONTEXTO.webhook(contaId))]);
  return segredo;
}

/** Depois de salvar: cria o que falta para o webhook (endereço de entrada, chave de assinatura) e apaga o que sobrou. */
async function arrumarWebhook(req, a, u) {
  const extra = {};
  if (a.gatilho.tipo === 'webhook') {
    if (!(await linha('SELECT 1 FROM automacao_entradas WHERE conta_id = $1 AND automacao_id = $2', [u.conta_id, a.id]))) {
      extra.endereco = await criarEndereco(req, a.id, u.conta_id);
    }
  } else {
    await query('DELETE FROM automacao_entradas WHERE conta_id = $1 AND automacao_id = $2', [u.conta_id, a.id]);
  }
  if (a.acoes.some((x) => x.tipo === 'webhook') && !a.segredo_cifrado) extra.segredo = await criarSegredo(a.id, u.conta_id);
  return extra;
}

// ---------- simular: conta o que faria com um cartão, sem gravar nada ----------
function descrever(a, amb, c) {
  const nomeFase = (id) => [...c.fluxos.values()].flatMap((f) => f.fases).find((f) => f.id === id)?.nome || '(fase)';
  const nomeFluxo = (id) => c.fluxos.get(id)?.nome || '(quadro)';
  const rotulo = (chave) => c.cat.porChave.get(chave)?.rotulo || ({ titulo: 'Título', tags: 'Etiquetas', prazo: 'Prazo' }[chave] ?? chave);
  const pessoa = (id) => amb.membros.get(id) || '(responsável do cartão)';
  const t = (modelo) => preencher(modelo, amb.resolver);
  switch (a.tipo) {
    case 'mover': return `Moveria o cartão para a fase "${nomeFase(a.fase_id)}".`;
    case 'enviar': return `Enviaria o cartão para o quadro "${nomeFluxo(a.fluxo_id)}".`;
    case 'atualizar_campo': return `Preencheria "${rotulo(a.campo)}" com "${String(valorDoModelo(a.valor, amb.resolver)).slice(0, 200)}".`;
    case 'atribuir': return a.usuarios.length === 1 ? `Definiria o responsável: ${pessoa(a.usuarios[0])}.` : `Dividiria o responsável entre: ${a.usuarios.map(pessoa).join(', ')}.`;
    case 'criar_card': return a.so_sem_cartao && amb.card?.fluxo_id === a.fluxo_id ? 'Não criaria outro cartão (já existe um).'
      : `Criaria o cartão "${t(a.titulo)}" no quadro "${nomeFluxo(a.fluxo_id)}"${a.so_sem_cartao ? ' (se ainda não houver um deste caso ou contato)' : ''}.`;
    case 'criar_tarefa': return `Criaria a tarefa "${t(a.titulo)}"${a.prazo_dias_uteis === null ? '' : `, com prazo de ${a.prazo_dias_uteis} dia(s) útil(eis)`}.`;
    case 'comentar': return `Escreveria o comentário: "${t(a.texto).slice(0, 500)}".`;
    case 'criar_compromisso': return `Marcaria na agenda "${t(a.titulo)}" às ${a.hora}, daqui a ${a.em_dias_uteis} dia(s) útil(eis).`;
    case 'whatsapp': return `Enviaria pelo número "${c.numeros.get(a.numero_id)?.nome}": "${t(a.texto).slice(0, 500)}" (se o contato já tiver escrito para ele).`;
    case 'ativar_cliente': return 'Cadastraria o cliente (sem repetir o CPF), abriria o caso e ligaria os dois ao cartão.';
    case 'pedir_documentos': return 'Anotaria no cartão os documentos que faltam para o tipo de ação.';
    case 'zapsign_contrato': return 'Geraria o contrato no ZapSign a partir do modelo e guardaria o link no cartão.';
    case 'webhook': return `Avisaria o outro sistema, mandando o cartão${a.campos.length ? ` e os campos ${a.campos.map(rotulo).join(', ')}` : ''}.`;
    default: return `Esperaria ${a.quantidade} ${a.unidade}.`;
  }
}

async function simular(corpo, c, u) {
  const fluxoId = inteiro(corpo.fluxo_id, { campo: 'o quadro', obrigatorio: true });
  const def = lerDefinicao(corpo, fluxoId, c, u);
  const card = await lerCard(inteiro(corpo.card_id, { campo: 'o cartão', obrigatorio: true }));
  if (!card || !c.fluxos.has(card.fluxo_id)) falha(404, 'Cartão não encontrado.');
  const amb = await ambiente({}, card);
  const atende = condicoesAtendidas(def.condicoes, amb.obter, amb.resolver);
  return [200, { cartao: { id: card.id, titulo: card.titulo }, atende, passos: atende ? def.acoes.map((a) => descrever(a, amb, c)) : [] }];
}

// ---------- roteador ----------
export async function rotasAutomacoes(req, caminho, corpo, u, params) {
  if (!/^\/api\/automacoes(\/|$)/.test(caminho)) return null;
  exigirAdvogado(u);
  // a automação roda enxergando o escritório inteiro: quem só vê alguns processos não pode escrever (nem ler) as regras
  if (!veTodosProcessos(u)) falha(403, 'Seu acesso é só a alguns processos. Como as automações enxergam o escritório inteiro, só quem vê todos os processos pode usá-las.');
  u.__semValores = calcularSemValores(u, await permissoesDe(u));
  const m = req.method;
  const c = await contexto(u);
  let r;

  if (caminho === '/api/automacoes/opcoes' && m === 'GET') {
    const equipe = await linhas('SELECT id, nome FROM usuarios WHERE conta_id = $1 AND ativo ORDER BY nome', [u.conta_id]);
    const oabs = await linhas('SELECT id, numero, uf FROM oabs_monitoradas ORDER BY uf, numero');
    return [200, {
      gatilhos: GATILHOS, acoes: ACOES, em_breve: EM_BREVE, operadores: OPERADORES_AUTO, buscar_por: BUSCAR_POR, variaveis: VARIAVEIS,
      fluxos: [...c.fluxos.values()],
      campos: c.cat.campos.filter((x) => x.ativo && !(u.__semValores && x.tipo === 'moeda')).map(({ id, chave, rotulo, tipo, opcoes }) => ({ id, chave, rotulo, tipo, opcoes })),
      membros: equipe, numeros: [...c.numeros.values()], oabs: oabs.map((o) => ({ id: o.id, nome: `OAB ${o.numero}/${o.uf}` })),
      agentes: [...c.agentes.values()], responsavel: u.papel === 'dono',
    }];
  }

  if ((r = caminho.match(/^\/api\/automacoes\/numeros\/(\d+)$/)) && m === 'PUT') {
    exigirDono(u);
    const liberado = booleano(corpo.envia_automacao, false);
    const alvo = liberado ? await linha('SELECT funcao, provedor, principal FROM wa_numeros WHERE id = $1', [Number(r[1])]) : null;
    if (alvo?.funcao === 'pessoal') falha(409, 'O número pessoal nunca envia por automação nem por IA. Troque a função do número antes.');
    if (alvo?.provedor === 'baileys' && !alvo.principal) falha(409, 'Por este número (QR Code) nada é enviado automaticamente.');
    const n = await linha('UPDATE wa_numeros SET envia_automacao = $2 WHERE id = $1 RETURNING id, nome, envia_automacao', [Number(r[1]), liberado]);
    if (!n) falha(404, 'Número não encontrado.');
    await registrarAuditoria({ usuario: u, acao: 'automacao.numero', entidade: 'wa_numero', entidadeId: n.id, depois: { envia_automacao: liberado }, req });
    return [200, { numero: n }];
  }

  if (caminho === '/api/automacoes/simular' && m === 'POST') return simular(corpo, c, u);

  if (caminho === '/api/automacoes/execucoes' && m === 'GET') {
    const vals = [[...c.fluxos.keys()]];
    const where = ['a.fluxo_id = ANY($1::int[])'];
    const p = (v) => { vals.push(v); return `$${vals.length}`; };
    const fluxo = inteiro(params.get('fluxo'), { campo: 'o quadro' });
    if (fluxo) where.push(`a.fluxo_id = ${p(fluxo)}`);
    const automacao = inteiro(params.get('automacao'), { campo: 'a automação' });
    if (automacao) where.push(`e.automacao_id = ${p(automacao)}`);
    const situacao = opcao(params.get('situacao'), ['pendente', 'aguardando', 'rodando', 'ok', 'erro', 'ignorada'], { campo: 'situação' });
    if (situacao) where.push(`e.situacao = ${p(situacao)}`);
    // o cartão pode ter ido para um quadro que a pessoa não vê: nesse caso o título não aparece
    const lista = await linhas(`SELECT e.id, e.automacao_id, a.nome AS automacao_nome, a.fluxo_id, e.card_id,
        CASE WHEN k.fluxo_id = ANY($1::int[]) THEN k.titulo END AS card_titulo,
        e.evento->>'tipo' AS gatilho, e.situacao, e.passos, e.erro, e.criado_em, e.terminou_em, e.rodar_em
      FROM automacao_execucoes e JOIN automacoes a ON a.id = e.automacao_id LEFT JOIN cards k ON k.id = e.card_id
      WHERE ${where.join(' AND ')} ORDER BY e.id DESC LIMIT 200`, vals);
    return [200, { execucoes: lista }];
  }

  if ((r = caminho.match(/^\/api\/automacoes\/execucoes\/(\d+)\/rodar$/)) && m === 'POST') {
    const e = await linha('SELECT * FROM automacao_execucoes WHERE id = $1', [Number(r[1])]);
    if (!e) falha(404, 'Registro não encontrado.');
    const a = await buscar(e.automacao_id, c, u);
    exigirPermissao(u, a, c.cat);
    exigirPermissao(u, { gatilho: a.gatilho, acoes: e.acoes }, c.cat);
    if (!a.ativa) falha(409, 'Ligue a automação antes de rodar de novo.');
    if (!['ok', 'erro', 'ignorada'].includes(e.situacao)) falha(409, 'Esta execução ainda está em andamento.');
    // com erro: continua do passo que falhou (não repete o que já deu certo); nos outros casos: começa de novo
    const continuar = e.situacao === 'erro';
    if (continuar && a.acoes.map((x) => x.tipo).join() !== e.acoes.map((x) => x.tipo).join()) {
      falha(409, 'A automação ganhou ou perdeu ações depois desta execução: continuar poderia repetir ou pular passos. Ajuste o cartão à mão.');
    }
    await query(`UPDATE automacao_execucoes SET situacao = 'pendente', erro = NULL, rodar_em = now(), terminou_em = NULL, acoes = $2,
        proximo_passo = CASE WHEN $3 THEN proximo_passo ELSE 0 END, passos = CASE WHEN $3 THEN passos ELSE '[]'::jsonb END WHERE id = $1`,
    [e.id, JSON.stringify(a.acoes), continuar]);
    await auditar(u, req, 'automacao.rodar_de_novo', a.id, { execucao_id: e.id });
    despertar(ctx().contaId);
    return [200, { ok: true }];
  }

  if (caminho === '/api/automacoes' && m === 'GET') {
    const fluxo = inteiro(params.get('fluxo'), { campo: 'o quadro' });
    const lista = await linhas(`SELECT a.*,
        (SELECT row_to_json(x) FROM (SELECT situacao, criado_em FROM automacao_execucoes e WHERE e.automacao_id = a.id ORDER BY e.id DESC LIMIT 1) x) AS ultima,
        (SELECT count(*)::int FROM automacao_execucoes e WHERE e.automacao_id = a.id AND e.situacao = 'erro' AND e.criado_em > now() - interval '7 days') AS erros
      FROM automacoes a WHERE ($1::int IS NULL OR a.fluxo_id = $1) ORDER BY a.fluxo_id, a.id`, [fluxo]);
    return [200, { automacoes: lista.filter((a) => c.fluxos.has(a.fluxo_id) && !(u.__semValores && citaMoeda(a, c.cat))).map((a) => apresentar(a, u)) }];
  }

  if (caminho === '/api/automacoes' && m === 'POST') {
    const fluxoId = inteiro(corpo.fluxo_id, { campo: 'o quadro', obrigatorio: true });
    const nome = texto(corpo.nome, { campo: 'o nome da automação', max: 120, obrigatorio: true });
    const descricao = texto(corpo.descricao, { campo: 'a descrição', max: 1000 });
    const def = lerDefinicao(corpo, fluxoId, c, u);
    if (Number((await linha('SELECT count(*)::int AS n FROM automacoes')).n) >= 200) falha(409, 'Limite de 200 automações por escritório.');
    const [a, extra] = await transacao(async () => {
      const nova = await linha(`INSERT INTO automacoes (fluxo_id, nome, descricao, ativa, gatilho, condicoes, acoes, criado_por)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING *`,
      [fluxoId, nome, descricao, booleano(corpo.ativa, false), JSON.stringify(def.gatilho), JSON.stringify(def.condicoes), JSON.stringify(def.acoes), u.id]);
      return [nova, await arrumarWebhook(req, nova, u)];
    });
    await auditar(u, req, 'automacao.criar', a.id, { nome, ativa: a.ativa, quando: a.gatilho.tipo, acoes: a.acoes.map((x) => x.tipo) });
    return [201, { automacao: apresentar(a, u), ...extra }];
  }

  r = caminho.match(/^\/api\/automacoes\/(\d+)(?:\/(endereco|segredo))?$/);
  if (!r) return null;
  const atual = await buscar(Number(r[1]), c, u);
  if (!r[2] && m === 'GET') return [200, { automacao: apresentar(atual, u) }];

  if (r[2] && m === 'POST') {
    exigirDono(u);
    if (r[2] === 'endereco') {
      if (atual.gatilho.tipo !== 'webhook') falha(409, 'Esta automação não recebe dados de outro sistema.');
      const endereco = await criarEndereco(req, atual.id, u.conta_id);
      await auditar(u, req, 'automacao.endereco_novo', atual.id);
      return [201, { endereco }];
    }
    if (!atual.acoes.some((x) => x.tipo === 'webhook')) falha(409, 'Esta automação não avisa outro sistema.');
    const segredo = await criarSegredo(atual.id, u.conta_id);
    await auditar(u, req, 'automacao.segredo_novo', atual.id);
    return [201, { segredo }];
  }

  if (!r[2] && m === 'PATCH') {
    exigirPermissao(u, atual, c.cat);
    const nome = corpo.nome === undefined ? atual.nome : texto(corpo.nome, { campo: 'o nome da automação', max: 120, obrigatorio: true });
    const descricao = corpo.descricao === undefined ? atual.descricao : texto(corpo.descricao, { campo: 'a descrição', max: 1000 });
    const ativa = booleano(corpo.ativa, atual.ativa);
    const mudouDefinicao = ['gatilho', 'condicoes', 'acoes'].some((k) => corpo[k] !== undefined);
    // desligar é sempre possível; salvar ou ligar confere tudo de novo (fase apagada, número que deixou de ser liberado...)
    const def = mudouDefinicao || (ativa && !atual.ativa)
      ? lerDefinicao({ gatilho: corpo.gatilho ?? atual.gatilho, condicoes: corpo.condicoes ?? atual.condicoes, acoes: corpo.acoes ?? atual.acoes }, atual.fluxo_id, c, u)
      : atual;
    const [a, extra] = await transacao(async () => {
      const nova = await linha(`UPDATE automacoes SET nome = $2, descricao = $3, ativa = $4, gatilho = $5, condicoes = $6, acoes = $7, atualizado_em = now()
        WHERE id = $1 RETURNING *`,
      [atual.id, nome, descricao, ativa, JSON.stringify(def.gatilho), JSON.stringify(def.condicoes), JSON.stringify(def.acoes)]);
      return [nova, await arrumarWebhook(req, nova, u)];
    });
    await auditar(u, req, 'automacao.editar', a.id, { nome, ativa: a.ativa, quando: a.gatilho.tipo, acoes: a.acoes.map((x) => x.tipo) });
    return [200, { automacao: apresentar(a, u), ...extra }];
  }

  if (!r[2] && m === 'DELETE') {
    exigirPermissao(u, atual, c.cat);
    await query('DELETE FROM automacoes WHERE id = $1', [atual.id]);
    await auditar(u, req, 'automacao.apagar', atual.id, { nome: atual.nome });
    return [200, { ok: true }];
  }
  return null;
}
