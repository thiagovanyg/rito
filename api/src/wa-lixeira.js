// Excluir conversa do WhatsApp (etapa 4). Regras decididas pelo escritório em 30/12/2026:
//   • Excluir tira do Rito, NUNCA do celular: este arquivo não conhece nenhuma função de envio (nem importa src/whatsapp.js).
//   • A conversa fica 30 dias na lixeira. Quem a esconde de todo mundo é o banco (migração 837); depois do prazo a rotina apaga de vez.
//   • Números do escritório: excluem dono, advogado e assistente; só o dono vê a lixeira, restaura e apaga. Número pessoal: tudo só
//     a própria pessoa, qualquer que seja o cargo.
//   • Conversa que virou cartão só vai para a lixeira depois que o histórico foi gravado no cartão (src/wa-historico.js). Isso demora
//     (PDF), então vira um pedido (exclusao_pedida_em) que a rotina atende, um por vez, e que sobrevive a um reinício do servidor.
//   • Contato que escreve de novo: a conversa volta (gatilho da migração 837), até com mensagem escrita ANTES da exclusão que o Rito
//     ainda não tinha. A conversa já apagada de vez não é recriada por mensagem antiga.
//   • Ignorar contato: por número do escritório; guarda só quantas mensagens chegaram e quando foi a última.
//   • Quem sai do escritório: o número pessoal dela é desligado e as conversas vão para a lixeira; se voltar no prazo, ela restaura.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { banco, comConta, comLixeira, comoRotina, foraDoContexto, linha, linhas, query, transacao } from './db.js';
import { registrarAuditoria } from './auditoria.js';
import { numeroPessoal } from './wa-pessoal.js';
import { idPrincipal } from './wa-principal.js';
import { caminhoArquivo } from './wa-midia.js';
import { LEMBRETE_EXCLUIDO } from './secretaria.js';
import { chaveTelefone, acharCliente } from './atendimento.js';
import { anexarAosCartoes, apagarDoDisco, cartoesDaConversa, gravarArquivosDoHistorico, historicoDisponivel, lerHistorico, pdfsDoHistorico } from './wa-historico.js';

export const DIAS_NA_LIXEIRA = 30;
const DIA = 86400000;
const GUARDAR_CODIGOS = "interval '31 days'"; // o WhatsApp entrega mensagem atrasada por até 30 dias

// ---------- códigos do contato ----------
const codigo = (contaId, valor) => crypto.createHash('sha256').update(`${contaId}:${valor}`).digest('hex');
const codigoFone = (contaId, numero) => (numero ? codigo(contaId, `fone:${chaveTelefone(numero) || numero}`) : null);
const contaAtual = async () => (await linha('SELECT conta_atual() AS id')).id;

/**
 * Já houve conversa deste contato, apagada de vez, neste número? Devolve { antiga, lead_id, ultima_em } ou null.
 * antiga: a mensagem é de antes da exclusão (ou é repetição de uma que estava lá): não pode recriar a conversa.
 */
export async function conversaApagada({ numeroId, jid, numero = null, waId = null, quando = null }) {
  return comoRotina(async () => {
    const conta = await contaAtual();
    if (waId && await linha('SELECT 1 FROM wa_conversas_apagadas WHERE numero_id IS NOT DISTINCT FROM $1::int AND $2 = ANY(mensagens) LIMIT 1', [numeroId, codigo(conta, waId)])) return { antiga: true };
    return linha(`SELECT lead_id, ultima_em, ($4::timestamptz IS NOT NULL AND $4::timestamptz < date_trunc('second', excluida_em)) AS antiga FROM wa_conversas_apagadas
      WHERE numero_id IS NOT DISTINCT FROM $1::int AND (contato_jid = $2 OR contato_fone = $3) ORDER BY excluida_em DESC, id DESC LIMIT 1`,
    [numeroId, codigo(conta, jid), codigoFone(conta, numero), quando]);
  });
}

// ---------- contatos ignorados ----------
const temLead = async (numero) => {
  const chave = chaveTelefone(numero);
  if (!chave) return false;
  return (await linhas(`SELECT telefone FROM leads WHERE telefone IS NOT NULL AND right(regexp_replace(telefone, '\\D', '', 'g'), 8) = $1`, [chave.slice(2)]))
    .some((l) => chaveTelefone(l.telefone) === chave);
};
// cliente pelo telefone, ainda que dois clientes o dividam: nesse caso também não se ignora
const temCliente = async (numero) => {
  const chave = chaveTelefone(numero);
  if (!chave) return false;
  if (await acharCliente(numero)) return true;
  return (await linhas(`SELECT telefone FROM clientes WHERE ativo AND telefone IS NOT NULL AND right(regexp_replace(telefone, '\\D', '', 'g'), 8) = $1`, [chave.slice(2)]))
    .some((c) => chaveTelefone(c.telefone) === chave);
};
const ehClienteOuLead = async (numero) => !!numero && (await temCliente(numero) || await temLead(numero));

/** Este contato está sendo ignorado neste número? contar: soma a mensagem (só quantas e quando). Virou cliente ou lead: deixa de ser. */
export async function contatoIgnorado({ numeroId, jid, numero = null, quando = null, contar = true }) {
  if (!numeroId) return false;
  return comoRotina(async () => {
    const i = await linha('SELECT id, numero FROM wa_ignorados WHERE numero_id = $1 AND (jid = $2 OR ($3::text IS NOT NULL AND numero = $3)) LIMIT 1', [numeroId, jid, numero]);
    if (!i) return false;
    if (await ehClienteOuLead(numero || i.numero)) { await query('DELETE FROM wa_ignorados WHERE id = $1', [i.id]); return false; }
    if (contar) {
      await query(`UPDATE wa_ignorados SET mensagens = mensagens + 1, numero = COALESCE(numero, $3),
        ultima_em = GREATEST(ultima_em, LEAST(COALESCE($2::timestamptz, now()), now())) WHERE id = $1`, [i.id, quando, numero]);
    }
    return true;
  });
}

/** Dá para oferecer "Ignorar este contato"? Não para cliente, lead, conversa com cartão nem Instagram. */
export async function podeIgnorar(conv) {
  if (conv.canal !== 'whatsapp' || !conv.numero_id || conv.cliente_id || conv.lead_id) return false;
  return comoRotina(async () => !(await ehClienteOuLead(conv.numero)) && !(await cartoesDaConversa(conv)).length);
}
async function ignorar(conv, usuarioId) {
  await query(`INSERT INTO wa_ignorados (numero_id, jid, numero, nome, criado_por) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (conta_id, numero_id, jid) DO NOTHING`,
    [conv.numero_id, conv.jid, conv.numero, conv.nome, usuarioId]);
}
const deixarDeIgnorar = (conv) => query('DELETE FROM wa_ignorados WHERE numero_id = $1 AND (jid = $2 OR ($3::text IS NOT NULL AND numero = $3))', [conv.numero_id, conv.jid, conv.numero]);

// ---------- lembretes de agenda ----------
// Saem sempre pela Organização: só a exclusão da conversa DELA mexe na fila. O lembrete cancelado aqui não é recriado pela rotina
// (src/secretaria.js); se a conversa voltar, a marca sai e ele pode ser recriado. Aviso de processo já aprovado não é lembrete: continua.
async function lembretesDaConversa(conv, situacao, erro = null) {
  if (conv.canal !== 'whatsapp' || conv.numero_id !== await idPrincipal()) return [];
  const chave = chaveTelefone(conv.numero);
  return (await linhas(`SELECT id, jid FROM wa_fila WHERE situacao = $1 AND tipo <> 'atualizacao' AND ($2::text IS NULL OR erro = $2)`, [situacao, erro]))
    .filter((f) => f.jid === conv.jid || (chave && chaveTelefone(f.jid.split('@')[0]) === chave)).map((f) => f.id);
}
export const lembretesPendentes = (conv) => lembretesDaConversa(conv, 'pendente');
export async function lembretesDeVolta(conv) {
  const ids = await lembretesDaConversa(conv, 'cancelada', LEMBRETE_EXCLUIDO);
  if (ids.length) await query('UPDATE wa_fila SET erro = $2 WHERE id = ANY($1::int[])', [ids, 'A conversa tinha sido excluída e voltou.']);
}

// ---------- mandar para a lixeira ----------
/** Dentro de transacao() e comLixeira(). Devolve false se chegou mensagem enquanto a pessoa confirmava. */
async function porNaLixeira(id, usuarioId, { ignorarContato = false, ateMensagem = null } = {}) {
  const conv = await linha('SELECT * FROM wa_conversas WHERE id = $1 AND excluida_em IS NULL FOR UPDATE', [id]);
  if (!conv) return false;
  // com a conversa travada: o que chegou depois do começo desta transação ninguém viu ainda
  if (await linha('SELECT 1 FROM wa_mensagens WHERE conversa_id = $1 AND (criado_em > now() OR id > $2::int) LIMIT 1', [id, ateMensagem])) return false;
  const lembretes = await lembretesPendentes(conv);
  if (lembretes.length) await query(`UPDATE wa_fila SET situacao = 'cancelada', erro = $2 WHERE id = ANY($1::int[]) AND situacao = 'pendente'`, [lembretes, LEMBRETE_EXCLUIDO]);
  if (ignorarContato) await ignorar(conv, usuarioId);
  await query(`UPDATE wa_conversas SET excluida_em = clock_timestamp(), excluida_por = $2, exclusao_pedida_em = NULL, exclusao_pedida_por = NULL, exclusao_ate_mensagem = NULL, exclusao_tentar_em = NULL, exclusao_aviso = NULL
    WHERE id = $1`, [id, usuarioId]);
  return true;
}

// Auditoria: quem, quando, por qual número do escritório e quantas. Sem o contato e sem conteúdo.
export const auditar = (usuario, acao, numeroId, conversas, { req = null, ...extra } = {}) => registrarAuditoria({ usuario, acao: `whatsapp.${acao}`,
  entidade: numeroId ? 'wa_numero' : 'wa_conexao', entidadeId: numeroId, depois: { conversas, ...(numeroId ? {} : { canal: 'instagram' }), ...extra }, req });
const porNumero = (convs) => convs.reduce((m, c) => m.set(c.numero_id, (m.get(c.numero_id) || 0) + 1), new Map());

/**
 * Exclui conversas já conferidas (alcance e cargo: src/rotas-lixeira.js). Sem cartão: vai na hora. Com cartão: vira pedido.
 * ateMensagem: a última mensagem que existia quando a janela de confirmação abriu; conversa com mensagem mais nova não sai.
 * Devolve { excluidas, em_andamento, recusadas: [{ id, motivo }] }.
 */
export async function excluirConversas(convs, u, { ignorarContato = false, ateMensagem = null, req } = {}) {
  const foram = []; const recusadas = []; let emAndamento = 0;
  const CHEGOU = 'Chegou mensagem nova enquanto você confirmava. Confira a conversa antes de excluir.';
  for (const conv of convs) {
    if (ateMensagem && await linha('SELECT 1 FROM wa_mensagens WHERE conversa_id = $1 AND id > $2 LIMIT 1', [conv.id, ateMensagem])) { recusadas.push({ id: conv.id, motivo: CHEGOU }); continue; }
    const comCartao = (await comoRotina(() => cartoesDaConversa(conv))).length > 0;
    if (!comCartao) {
      const quer = ignorarContato && await podeIgnorar(conv);
      if (await comLixeira(() => transacao(() => porNaLixeira(conv.id, u.id, { ignorarContato: quer, ateMensagem })))) foram.push(conv);
      else recusadas.push({ id: conv.id, motivo: CHEGOU });
    } else if (!historicoDisponivel()) {
      recusadas.push({ id: conv.id, motivo: 'Esta conversa virou cartão e o histórico precisa ser guardado nele antes, em PDF, mas o servidor não está conseguindo gerar PDF. Nada foi excluído.' });
    } else {
      await query(`UPDATE wa_conversas SET exclusao_pedida_em = now(), exclusao_pedida_por = $2, exclusao_tentar_em = NULL, exclusao_aviso = NULL,
        exclusao_ate_mensagem = COALESCE($3::int, (SELECT max(id) FROM wa_mensagens WHERE conversa_id = $1), 0) WHERE id = $1`, [conv.id, u.id, ateMensagem]);
      emAndamento++;
    }
  }
  for (const [numeroId, n] of porNumero(foram)) await auditar(u, 'lixeira_excluir', numeroId, n, { req });
  if (emAndamento) despertarLixeira(u.conta_id);
  return { excluidas: foram.length, em_andamento: emAndamento, recusadas };
}

export async function restaurarConversa(conv, u, { req } = {}) {
  await comLixeira(() => transacao(async () => {
    await query('UPDATE wa_conversas SET excluida_em = NULL, excluida_por = NULL WHERE id = $1', [conv.id]);
    await deixarDeIgnorar(conv);
    await lembretesDeVolta(conv);
  }));
  await auditar(u, 'lixeira_restaurar', conv.numero_id, 1, { req });
}

/** O escritório vai escrever para o contato (resumo do processo, aviso, lembrete): a conversa sai da lixeira antes. */
export async function voltarParaEscrever(conv) {
  if (!conv?.excluida_em) return conv;
  const nova = await linha('UPDATE wa_conversas SET excluida_em = NULL, excluida_por = NULL WHERE id = $1 RETURNING *', [conv.id]);
  await lembretesDeVolta(nova);
  return nova;
}

// ---------- pedidos de exclusão com histórico ----------
const AVISO_NOVA = 'Chegou mensagem nova enquanto o histórico era guardado no cartão. A conversa não foi excluída: confira e, se ainda quiser, exclua de novo.';
const AVISO_FALHOU = 'Não foi possível guardar o histórico desta conversa no cartão. Nada foi excluído. Tente de novo mais tarde.';

// quem pediu fica sabendo e decide; na saída de uma pessoa (sem quem pediu), a rotina insiste
async function adiarOuDesistir(contaId, conv, aviso, esperaMin) {
  await comConta(contaId, () => query(conv.exclusao_pedida_por
    ? `UPDATE wa_conversas SET exclusao_pedida_em = NULL, exclusao_pedida_por = NULL, exclusao_ate_mensagem = NULL, exclusao_tentar_em = NULL, exclusao_aviso = $2 WHERE id = $1 AND exclusao_pedida_em IS NOT NULL AND $3::int IS NOT NULL`
    : `UPDATE wa_conversas SET exclusao_tentar_em = now() + make_interval(mins => $3), exclusao_aviso = $2 WHERE id = $1 AND exclusao_pedida_em IS NOT NULL`,
  [conv.id, aviso, esperaMin]));
}

async function atenderPedido(contaId, id) {
  const conv = await comConta(contaId, () => linha('SELECT * FROM wa_conversas WHERE id = $1 AND exclusao_pedida_em IS NOT NULL AND excluida_em IS NULL', [id]));
  if (!conv) return;
  // o que entrou depois do pedido a pessoa ainda não viu, mesmo que tenha sido escrito antes (recuperado pelo WhatsApp): vale a ordem de chegada
  if (conv.exclusao_pedida_por && await comConta(contaId, () => linha('SELECT 1 FROM wa_mensagens WHERE conversa_id = $1 AND id > $2 LIMIT 1', [id, conv.exclusao_ate_mensagem]))) {
    return adiarOuDesistir(contaId, conv, AVISO_NOVA, 5);
  }
  const escritos = [];
  let feito = null;
  try {
    const antes = await comConta(contaId, () => lerHistorico(conv));
    let docs = [];
    if (antes.cartoes.length) { // o cartão pode ter sido apagado depois do pedido: aí não há onde guardar
      const pdfs = await pdfsDoHistorico(conv, antes);
      docs = await gravarArquivosDoHistorico(contaId, antes, pdfs, escritos);
    }
    feito = await comConta(contaId, () => transacao(async () => {
      const agora = await linha('SELECT * FROM wa_conversas WHERE id = $1 FOR UPDATE', [id]);
      if (!agora?.exclusao_pedida_em || agora.excluida_em) return { motivo: 'cancelado' }; // a pessoa voltou, ou outra rodada já fez
      if ((await lerHistorico(agora)).codigo !== antes.codigo) return { motivo: 'mudou' };
      const sobraram = await anexarAosCartoes(docs, agora.exclusao_pedida_por);
      if (!(await porNaLixeira(id, agora.exclusao_pedida_por, { ateMensagem: agora.exclusao_ate_mensagem }))) throw Object.assign(new Error('mudou'), { mudou: true });
      return { ok: true, sobraram, por: agora.exclusao_pedida_por };
    }));
  } catch (e) {
    await apagarDoDisco(escritos).catch(() => {});
    if (e.mudou) return adiarOuDesistir(contaId, conv, AVISO_NOVA, 5);
    // fila de impressão cheia: não é falha, só espera a vez
    if (e.status === 503) return comConta(contaId, () => query(`UPDATE wa_conversas SET exclusao_tentar_em = now() + interval '1 minute' WHERE id = $1`, [id]));
    console.error(`WhatsApp (histórico da conversa ${id}):`, e.message);
    return adiarOuDesistir(contaId, conv, AVISO_FALHOU, 60);
  }
  if (!feito.ok) {
    await apagarDoDisco(escritos).catch(() => {});
    if (feito.motivo === 'mudou') await adiarOuDesistir(contaId, conv, AVISO_NOVA, 5);
    return;
  }
  await apagarDoDisco(feito.sobraram).catch(() => {});
  await comConta(contaId, async () => {
    const quem = feito.por ? await linha('SELECT id, nome FROM usuarios WHERE id = $1', [feito.por]) : null;
    await auditar(quem || { id: null, nome: 'Rito (saída da pessoa)' }, 'lixeira_excluir', conv.numero_id, 1, { com_historico: true });
  });
}

export async function atenderPedidos(contaId) {
  const ids = (await comConta(contaId, () => linhas(`SELECT id FROM wa_conversas WHERE exclusao_pedida_em IS NOT NULL AND excluida_em IS NULL
    AND (exclusao_tentar_em IS NULL OR exclusao_tentar_em <= now()) ORDER BY exclusao_pedida_em, id LIMIT 200`))).map((c) => c.id);
  for (const id of ids) await atenderPedido(contaId, id);
}

// ---------- apagar de vez ----------
/**
 * Apaga do banco e do disco uma conversa que está na lixeira. O que já foi para o cartão, para o Google Drive ou para um backup não é daqui.
 * O contato (lead) continua na lista, sem o que ele escreveu.
 */
export async function apagarDeVez(id) {
  return comoRotina(async () => {
    const marca = await transacao(async () => {
      const conv = await linha('SELECT * FROM wa_conversas WHERE id = $1 AND excluida_em IS NOT NULL FOR UPDATE', [id]);
      if (!conv) return null;
      const conta = await contaAtual();
      const arquivos = (await linhas('SELECT DISTINCT caminho FROM wa_midias WHERE conversa_id = $1', [id])).map((x) => x.caminho);
      const recentes = (await linhas(`SELECT wa_id FROM wa_mensagens WHERE conversa_id = $1 AND wa_id IS NOT NULL AND criado_em > now() - ${GUARDAR_CODIGOS}`, [id])).map((x) => codigo(conta, x.wa_id));
      const outra = conv.lead_id && await linha('SELECT 1 FROM wa_conversas WHERE lead_id = $1 AND id <> $2 LIMIT 1', [conv.lead_id, id]);
      const nova = await linha(`INSERT INTO wa_conversas_apagadas (numero_id, contato_jid, contato_fone, lead_id, ultima_em, mensagens, excluida_em, arquivos)
        VALUES ($1, $2, $3, $4, (SELECT max(criado_em) FROM wa_mensagens WHERE conversa_id = $5), $6, $7, $8) RETURNING id`,
      [conv.numero_id, codigo(conta, conv.jid), codigoFone(conta, conv.numero), conv.lead_id, id, recentes, conv.excluida_em, arquivos]);
      if (conv.lead_id) {
        // o contato guarda uma cópia da última mensagem (e o assistente, um resumo): saem junto
        await query(`UPDATE leads l SET mensagem = NULL WHERE id = $1 AND EXISTS (SELECT 1 FROM wa_mensagens m WHERE m.conversa_id = $2 AND left(m.texto, 5000) = l.mensagem)`, [conv.lead_id, id]);
        if (!outra) await query(`UPDATE leads SET resumo = NULL, situacao = CASE WHEN situacao IN ('novo', 'em_atendimento') THEN 'arquivado' ELSE situacao END WHERE id = $1`, [conv.lead_id]);
      }
      // sem vínculo no banco, ou com vínculo que deixaria o texto para trás
      await query(`DELETE FROM drive_fila WHERE conversa_id = $1 OR (fonte = 'midia' AND fonte_id IN (SELECT id FROM wa_midias WHERE conversa_id = $1))`, [id]);
      await query('DELETE FROM triagens WHERE conversa_id = $1', [id]);
      await query('DELETE FROM wa_saida WHERE mensagem_id IN (SELECT id FROM wa_mensagens WHERE conversa_id = $1)', [id]);
      await query(`UPDATE wa_fila SET texto = '[apagado com a conversa]', mensagem_id = NULL WHERE situacao <> 'pendente' AND mensagem_id IN (SELECT id FROM wa_mensagens WHERE conversa_id = $1)`, [id]);
      // mensagens, edições, chaves, notas e arquivos (as linhas) caem junto
      await query('DELETE FROM wa_conversas WHERE id = $1', [id]);
      return nova.id;
    });
    if (marca) await limparDoDisco(marca);
    return !!marca;
  });
}

// O arquivo no disco é um só por conteúdo: sai se nenhuma conversa do escritório o usa mais. Feito depois do commit; se o servidor
// cair no meio, a lista ficou na marca e a rotina termina. Arquivo regravado há pouco pode estar chegando em outra conversa: espera.
async function limparDoDisco(marcaId) {
  const m = await linha('SELECT arquivos, apagada_em FROM wa_conversas_apagadas WHERE id = $1', [marcaId]);
  const faltam = [];
  for (const c of m?.arquivos || []) {
    if (await linha('SELECT 1 FROM wa_midias WHERE caminho = $1 LIMIT 1', [c])) continue;
    try {
      const alvo = caminhoArquivo(c);
      const { mtimeMs } = await fs.stat(alvo);
      if (mtimeMs > new Date(m.apagada_em).getTime() && Date.now() - mtimeMs < 10 * 60000) { faltam.push(c); continue; }
      await fs.unlink(alvo);
    } catch (e) {
      if (e.code === 'ENOENT') continue;
      console.error('WhatsApp (lixeira, arquivo não apagado):', e.message);
      faltam.push(c);
    }
  }
  if (m?.arquivos.length) await query('UPDATE wa_conversas_apagadas SET arquivos = $2 WHERE id = $1', [marcaId, faltam]);
}

async function apagarVencidas(contaId, agora) {
  const limite = new Date(agora.getTime() - DIAS_NA_LIXEIRA * DIA);
  const vencidas = await comConta(contaId, () => linhas('SELECT id, numero_id FROM wa_conversas WHERE excluida_em <= $1 ORDER BY excluida_em LIMIT 200', [limite]));
  const foram = [];
  for (const c of vencidas) {
    try { if (await comConta(contaId, () => apagarDeVez(c.id))) foram.push(c); } catch (e) { console.error(`WhatsApp (apagar a conversa ${c.id}):`, e.message); }
  }
  await comConta(contaId, async () => {
    for (const [numeroId, n] of porNumero(foram)) await auditar({ id: null, nome: 'Rito (fim do prazo)' }, 'lixeira_apagar', numeroId, n);
    for (const m of await linhas("SELECT id FROM wa_conversas_apagadas WHERE arquivos <> '{}' LIMIT 200")) await limparDoDisco(m.id);
    // o código some quando não serve mais: nada atrasado pode chegar, e o contato já tem conversa nova (ou não era contato do escritório)
    await query(`DELETE FROM wa_conversas_apagadas a WHERE excluida_em < $1::timestamptz - interval '1 day' AND arquivos = '{}'
      AND (lead_id IS NULL OR EXISTS (SELECT 1 FROM wa_conversas c WHERE c.lead_id = a.lead_id))`, [limite]);
    await query(`UPDATE wa_conversas_apagadas SET mensagens = '{}' WHERE excluida_em < $1::timestamptz - interval '1 day' AND mensagens <> '{}'`, [limite]);
  });
  return foram.length;
}

// ---------- saída de uma pessoa ----------
/**
 * Número pessoal de quem não está mais no escritório: desligado, e as conversas na lixeira (as com cartão, depois do histórico).
 * Roda como rotina do servidor, ao desativar a pessoa e de novo a cada rodada (se algo falhou). Devolve { conversas, com_historico }.
 */
export async function recolherDeQuemSaiu(quem = null) {
  return comoRotina(async () => {
    const SAIU = `n.funcao = 'pessoal' AND (n.usuario_id IS NULL OR EXISTS (SELECT 1 FROM usuarios us WHERE us.id = n.usuario_id AND NOT us.ativo)) AND ($1::int IS NULL OR n.usuario_id = $1)`;
    await query(`UPDATE wa_numeros n SET ativo = false, conectado = false, envia_automacao = false WHERE ${SAIU} AND (n.ativo OR n.conectado OR n.envia_automacao)`, [quem]);
    const convs = await linhas(`SELECT c.* FROM wa_conversas c JOIN wa_numeros n ON n.id = c.numero_id WHERE ${SAIU} AND c.excluida_em IS NULL AND c.exclusao_pedida_em IS NULL ORDER BY c.id LIMIT 5000`, [quem]);
    const foram = []; let comHistorico = 0;
    for (const c of convs) {
      if ((await cartoesDaConversa(c)).length) {
        await query('UPDATE wa_conversas SET exclusao_pedida_em = now(), exclusao_pedida_por = NULL, exclusao_ate_mensagem = NULL, exclusao_tentar_em = NULL, exclusao_aviso = NULL WHERE id = $1', [c.id]);
        comHistorico++;
      } else if (await transacao(() => porNaLixeira(c.id, null))) foram.push(c);
    }
    for (const [numeroId, n] of porNumero(foram)) await auditar({ id: null, nome: 'Rito (saída da pessoa)' }, 'lixeira_excluir', numeroId, n);
    return { conversas: foram.length, com_historico: comHistorico };
  });
}
/** Voltou ao escritório: o que ainda esperava o histórico não é mais excluído. O que está na lixeira, ela mesma restaura. */
export const pessoaVoltou = (usuarioId) => comoRotina(() => query(`UPDATE wa_conversas c SET exclusao_pedida_em = NULL, exclusao_tentar_em = NULL, exclusao_aviso = NULL FROM wa_numeros n
  WHERE n.id = c.numero_id AND n.funcao = 'pessoal' AND n.usuario_id = $1 AND c.exclusao_pedida_em IS NOT NULL AND c.exclusao_pedida_por IS NULL`, [usuarioId]));

// ---------- rotina ----------
let fila = Promise.resolve(); // um trabalho por vez: o PDF usa um navegador inteiro
const naFila = (fn) => { const p = foraDoContexto(() => fila.then(fn)); fila = p.catch(() => {}); return p; };
/** Atende já os pedidos de um escritório, sem esperar a próxima rodada. Nunca lança. */
export function despertarLixeira(contaId) { naFila(() => atenderPedidos(contaId)).catch((e) => console.error(`WhatsApp (lixeira, conta ${contaId}):`, e.message)); }
/** para os testes: espera o que está em andamento */
export const aguardarLixeira = () => fila;

/** Uma volta: quem saiu do escritório, pedidos com histórico e o que passou do prazo. agora: relógio simulado nos testes. */
export function rodadaLixeira({ agora = new Date() } = {}) {
  return naFila(async () => {
    let apagadas = 0;
    for (const { id } of (await banco().query('SELECT id FROM contas WHERE ativo ORDER BY id')).rows) {
      try {
        await comConta(id, () => recolherDeQuemSaiu());
        await atenderPedidos(id);
        apagadas += await apagarVencidas(id, agora);
      } catch (e) { console.error(`WhatsApp (lixeira, conta ${id}):`, e.message); }
    }
    return { apagadas };
  });
}
let timer = null;
export function iniciarLixeira() {
  if (timer || process.env.MONITOR === '0') return;
  let rodando = false;
  timer = setInterval(() => {
    if (rodando) return;
    rodando = true;
    rodadaLixeira().catch((e) => console.error('WhatsApp (lixeira):', e.message)).finally(() => { rodando = false; });
  }, 60000);
  timer.unref();
}

/** A conversa é de número pessoal? (para as rotas) */
export const ehPessoal = async (conv) => !!(await numeroPessoal(conv.numero_id));
