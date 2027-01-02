// Ritmo das respostas automáticas no número da Organização (etapa 10): espera sorteada, "digitando…", mensagens seguidas do contato
// juntas numa resposta só e intervalo mínimo entre respostas. O que uma PESSOA escreve não passa por aqui: sai sempre na hora.
//
// Este módulo não sabe o que será respondido. Ele guarda QUEM vai responder e QUANDO (wa_esperas, migração 845) e, na hora, confere de
// novo se ainda é caso de responder e chama o atendente. Adia-se o atendimento, não um texto pronto: a decisão vale para o momento do envio.
//
// COMO UM AGENTE NOVO USA O RITMO
//   1. Uma linha em ATENDENTES: nome → função decidir({ contaId, conv, mensagens, saudacao, enviar, equipe, fetchFn }).
//        mensagens: [{ id, texto, pedido }] do contato, na ordem (pedido = SAIR, 1 ou 2 do lembrete, já feito na entrada)
//        enviar(texto, { autor }): põe na resposta; pode chamar mais de uma vez (saem uma a uma, com pausa)
//        equipe(conversaId, pausar): passa a conversa para a equipe. Sem nenhum enviar(), nada sai e a espera termina.
//      A função decide e devolve { acao, motivo }; nunca envia direto.
//   2. Quem recebe a mensagem chama entrarNaEspera({ atendente: 'nome', ... }). null = não é caso de espera: responda na hora.
//   3. Ritmo próprio (opcional): config.ritmo.agentes['nome'] = { espera_min_s, ... } vale por cima do ritmo da Organização. Está
//      previsto aqui e ainda não tem tela.
//
// REGRAS
//   • Só a Organização. Número pessoal, extras por QR Code, Instagram, API da Meta e integração por painel nunca entram na espera. O
//     simulador responde na hora, salvo com WA_RITMO_SIMULADOR=1. WA_RITMO=0 desliga a espera no servidor todo (volta a responder na hora).
//   • Nunca envia duas vezes: a linha é reservada ANTES do envio. Se o Rito cair no meio, fica 'incerta' para a equipe conferir.
//   • Número fora do ar: espera voltar. Passou de ATRASO_MAX_S da hora sorteada, não sai mais e a conversa vai para a fila da equipe.
//   • Nem a espera nem o "digitando…" seguram conexão do banco: um relógio só no servidor pega quem venceu.
import { banco, comConta, linha, linhas, query, transacao } from './db.js';
import { digitando, organizacaoConectada, provedorDaConta } from './whatsapp.js';
import { lerConfig } from './secretaria.js';
import { ehPrincipal } from './wa-principal.js';
import { conferirCliente, envioIncerto, responder } from './atendimento.js';

export const ATENDENTES = {
  // o de sempre: saudação, assistente de contatos novos, menu do cliente e agente "Como está meu processo?"
  atendimento: async (x) => (await import('./atendimento.js')).decidir(x),
};

export const TETO_S = 180;                 // mensagem nova adia a resposta, mas nunca para além disto depois da primeira
export const ATRASO_MAX_S = 600;           // atrasou mais do que isto: não sai
const DIGITANDO_S = 5;                     // quanto antes da hora aparece o "digitando…"
const RENOVAR_MS = 8000;                   // o WhatsApp apaga o "digitando…" sozinho depois de alguns segundos
const ENTRE_CONVERSAS_S = () => Number(process.env.WA_RITMO_NUMERO_S || 10); // entre uma resposta e outra, em conversas diferentes
const GUARDAR_DIAS = 30;                   // as linhas terminadas (sem conteúdo) servem só para conferir o que houve

// o teste troca o relógio (trocarRelogio): nenhum espera de verdade
const dormindo = new Set(); // para acordar quem dorme quando o servidor vai parar
const dormir = (ms) => new Promise((r) => {
  if (parando) { r(); return; }
  const acordar = () => { clearTimeout(t); dormindo.delete(acordar); r(); };
  const t = setTimeout(acordar, ms);
  dormindo.add(acordar);
});
const DE_VERDADE = { agora: () => Date.now(), aleatorio: Math.random, dormir };
let relogio = DE_VERDADE;
export const trocarRelogio = (novo = null) => { relogio = novo ? { ...DE_VERDADE, ...novo } : DE_VERDADE; };
const hora = (ms) => new Date(ms).toISOString();
const entre = (min, max) => min + relogio.aleatorio() * (max - min);

// ---------- a configuração ----------
/** O ritmo que vale para este atendente: o da Organização, com o que ele tiver de próprio por cima. */
export function ritmoDoAtendente(cfg, atendente) {
  const { agentes, ...geral } = cfg.ritmo;
  return { ...geral, ...(agentes?.[atendente] || {}) };
}
/** Ritmo desta conversa, ou null se a resposta dela sai na hora. Dentro do escritório. */
export async function ritmoDaConversa(contaId, conv, atendente) {
  if (process.env.WA_RITMO === '0' || conv.canal !== 'whatsapp' || !conv.numero_id || !(await ehPrincipal(conv.numero_id))) return null;
  const { modo } = await provedorDaConta(contaId);
  if (modo === 'meta' || modo === 'painel' || (modo === 'simulador' && process.env.WA_RITMO_SIMULADOR !== '1')) return null;
  return ritmoDoAtendente(await lerConfig(), atendente);
}

// ---------- ainda é caso de responder? ----------
const MOTIVOS = {
  excluida: { texto: 'A conversa foi excluída.' },
  resolvida: { texto: 'A equipe encerrou a conversa.' },
  respondida: { texto: 'A equipe respondeu antes.' },
  assumida: { texto: 'A equipe assumiu a conversa.', fila: true },
  cadastro: { texto: 'O cadastro do contato mudou durante a espera.', fila: true },
  recuperada: { texto: 'Chegou mensagem escrita com o Rito fora do ar.', fila: true },
  cancelada: { texto: 'Cancelada por uma pessoa da equipe.', fila: true },
  conexao: { texto: 'A forma de conexão do número mudou.', fila: true },
  atrasou: { texto: 'Atrasou demais para sair sozinha.', fila: true },
  parou: { texto: 'O Rito foi reiniciado antes do envio.', fila: true },
  erro: { texto: 'A resposta automática falhou.', fila: true },
  incerta: { texto: 'O Rito parou no meio do envio: confira no celular se a mensagem chegou.', fila: true },
};
/** Por que esta resposta não deve mais sair (chave de MOTIVOS), ou null. Vale para a tela e para cada passo do envio. */
async function porQueNao(conv, e) {
  if (conv.excluida_em || conv.exclusao_pedida_em) return 'excluida';
  if (conv.status === 'resolvida') return 'resolvida';
  // vale a hora de cada mensagem; a do celular vem sem fração de segundo, e aí decide a ordem de chegada
  const daEquipe = await linhas(`SELECT s.erro FROM wa_mensagens s JOIN wa_mensagens p ON p.id = $2 WHERE s.conversa_id = $1 AND s.direcao = 'saida' AND s.autor = 'equipe'
    AND (s.criado_em > p.criado_em OR (s.criado_em >= date_trunc('second', p.criado_em) AND s.id > p.id))`, [conv.id, Math.min(...e.mensagens)]);
  // a que falhou com certeza não chegou ao contato: não conta
  if (daEquipe.some((s) => !s.erro || envioIncerto(s.erro))) return 'respondida';
  if (conv.ia_pausada && !e.ja_pausada) return 'assumida';
  if (conv.responsavel_id && conv.responsavel_id !== e.responsavel_id) return 'assumida';
  if ((conv.cliente_id ?? null) !== (e.cliente_id ?? null)) return 'cadastro';
  return null;
}

async function terminar(e, situacao, motivo = null) {
  return transacao(async () => {
    const m = MOTIVOS[motivo];
    const r = await linha(`UPDATE wa_esperas SET situacao = $2, motivo = COALESCE($3, motivo), terminou_em = now() WHERE id = $1 AND situacao IN ('esperando', 'enviando') RETURNING *`, [e.id, situacao, m?.texto ?? motivo]);
    if (!r) return null;
    // a saudação que não saiu não conta como enviada. Ela também não volta na mensagem seguinte: a equipe já está com a conversa
    if (r.saudacao && !r.saindo && ['cancelada', 'vencida'].includes(situacao)) await query('UPDATE wa_conversas SET aviso_lead_em = NULL WHERE id = $1', [r.conversa_id]);
    if (m?.fila) await query('UPDATE wa_conversas SET aguardando_equipe_desde = COALESCE(aguardando_equipe_desde, now()), com_assistente = false WHERE id = $1 AND excluida_em IS NULL', [r.conversa_id]);
    return r;
  });
}

// ---------- entrar na espera ----------
/**
 * Mensagem do contato, já gravada: entra na espera da conversa, ou abre uma. Dentro do escritório.
 * abrir: função que diz se há o que responder (só é perguntada se não houver espera aberta). pedido: { acao, compromisso_id } já feito.
 * Devolve a linha da espera, ou null se a resposta (ou o silêncio) é na hora.
 */
export async function entrarNaEspera({ contaId, conv, atendente = 'atendimento', mensagemId, saudacao = false, pedido = null, abrir }) {
  const ritmo = await ritmoDaConversa(contaId, conv, atendente);
  if (!ritmo) return null;
  const aberta = await linha("SELECT * FROM wa_esperas WHERE conversa_id = $1 AND situacao = 'esperando'", [conv.id]);
  const motivo = aberta && await porQueNao(conv, aberta);
  if (motivo) await terminar(aberta, 'cancelada', motivo);
  // "digitando…" na tela e nada saiu ainda: esta mensagem entra na mesma resposta (juntarComANova), e a espera recomeça
  const digitandoAgora = !aberta && await linha(`SELECT 1 FROM wa_esperas e WHERE e.conversa_id = $1 AND e.situacao = 'enviando' AND NOT e.saindo`, [conv.id]);
  if ((!aberta || motivo) && !digitandoAgora && !(await abrir())) return null;
  const agora = relogio.agora();
  const sair = agora + entre(ritmo.espera_min_s, ritmo.espera_max_s) * 1000;
  const antes = ritmo.digitando ? DIGITANDO_S * 1000 : 0;
  await query(`DELETE FROM wa_esperas WHERE conversa_id = $1 AND situacao NOT IN ('esperando', 'enviando') AND criado_em < now() - make_interval(days => $2)`, [conv.id, GUARDAR_DIAS]);
  const e = await linha(`INSERT INTO wa_esperas AS w (conversa_id, atendente, cliente_id, ja_pausada, responsavel_id, saudacao, mensagens, pedidos, primeira_em, sair_em, tentar_em)
    VALUES ($1, $2, $3, $4, $5, $6, ARRAY[$7::int], $8, $9, $10, $10::timestamptz - make_interval(secs => $11))
    ON CONFLICT (conta_id, conversa_id) WHERE situacao = 'esperando' DO UPDATE SET mensagens = w.mensagens || EXCLUDED.mensagens, pedidos = w.pedidos || EXCLUDED.pedidos, saudacao = w.saudacao OR EXCLUDED.saudacao,
      sair_em = LEAST(w.primeira_em + make_interval(secs => $12), GREATEST(w.sair_em, EXCLUDED.sair_em)),
      tentar_em = LEAST(w.primeira_em + make_interval(secs => $12), GREATEST(w.sair_em, EXCLUDED.sair_em)) - make_interval(secs => $11) RETURNING *`,
  [conv.id, atendente, conv.cliente_id ?? null, !!conv.ia_pausada, conv.responsavel_id ?? null, saudacao, mensagemId, JSON.stringify(pedido ? [{ mensagem_id: mensagemId, ...pedido }] : []), hora(agora), hora(sair), antes / 1000, TETO_S]);
  proximo = Math.min(proximo, new Date(e.tentar_em).getTime());
  return e;
}

/** O que ainda não saiu não sai mais. Devolve a linha (saindo = uma mensagem já estava a caminho: não diga que cancelou), ou null. */
export async function cancelarEspera(conversaId, motivo) {
  const e = await linha("SELECT * FROM wa_esperas WHERE conversa_id = $1 AND situacao IN ('esperando', 'enviando') ORDER BY id DESC LIMIT 1", [conversaId]);
  return e ? terminar(e, 'cancelada', motivo) : null;
}

/** O aviso da conversa: { mensagens: quantas, sair_em }, ou null se nada está para sair. Quem chama já conferiu que a pessoa vê a conversa. */
export async function esperaDaConversa(conv) {
  const e = await linha("SELECT * FROM wa_esperas WHERE conversa_id = $1 AND situacao IN ('esperando', 'enviando') ORDER BY id DESC LIMIT 1", [conv.id]);
  return !e || await porQueNao(conv, e) ? null : { mensagens: e.mensagens.length, sair_em: e.sair_em };
}

// ---------- o relógio ----------
let proximo = 0;            // quando vale a pena olhar o banco de novo (entrarNaEspera adianta)
let parando = false;
const OLHAR_MS = 30000;
const emCurso = new Map();  // conta → rodada em andamento: uma resposta por vez em cada escritório

/** Uma volta do relógio: atende quem venceu, em todos os escritórios. Devolve o que foi tratado. */
export async function rodadaDoRitmo({ fetchFn } = {}) {
  const contas = (await banco().query('SELECT id FROM contas WHERE ativo ORDER BY id')).rows.map((c) => c.id);
  proximo = relogio.agora() + OLHAR_MS;
  const feitas = await Promise.all(contas.filter((id) => !emCurso.has(id)).map((id) => {
    const p = rodadaDaConta(id, { fetchFn }).catch((e) => { console.error(`Ritmo das respostas (conta ${id}):`, e.message); return []; }).finally(() => emCurso.delete(id));
    emCurso.set(id, p);
    return p;
  }));
  return feitas.flat();
}

async function rodadaDaConta(contaId, op) {
  const feitas = [];
  while (!parando) {
    if (!(await comConta(contaId, () => linha("SELECT 1 FROM wa_esperas WHERE situacao = 'esperando' AND tentar_em <= $1 LIMIT 1", [hora(relogio.agora())])))) break;
    const conectado = await organizacaoConectada(contaId); // pode consultar o provedor: fora do banco
    const e = await comConta(contaId, () => reservar(conectado));
    if (!e) break;
    feitas.push(await atender(contaId, e, op));
  }
  const prox = await comConta(contaId, () => linha("SELECT min(tentar_em) AS em FROM wa_esperas WHERE situacao = 'esperando'"));
  if (prox?.em) proximo = Math.min(proximo, Math.max(new Date(prox.em).getTime(), relogio.agora() + 2000));
  return feitas;
}

// a próxima que pode sair agora, já reservada (daqui em diante ninguém mais a pega). null = nenhuma
async function reservar(conectado) {
  const agora = relogio.agora();
  for (const e of await linhas(`SELECT w.*, c.numero_id FROM wa_esperas w JOIN wa_conversas c ON c.id = w.conversa_id WHERE w.situacao = 'esperando' AND w.tentar_em <= $1 ORDER BY w.sair_em, w.id LIMIT 200`, [hora(agora)])) {
    if (agora > new Date(e.sair_em).getTime() + ATRASO_MAX_S * 1000) { await terminar(e, 'vencida', 'atrasou'); continue; }
    if (!conectado) continue;
    // intervalo mínimo entre respostas na mesma conversa
    const { intervalo_s: intervalo } = ritmoDoAtendente(await lerConfig(), e.atendente);
    const ultima = await linha(`SELECT max(criado_em) AS em FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'saida' AND autor <> 'equipe'`, [e.conversa_id]);
    const livre = ultima?.em ? new Date(ultima.em).getTime() + intervalo * 1000 : 0;
    if (livre > agora) { await query('UPDATE wa_esperas SET tentar_em = $2 WHERE id = $1', [e.id, hora(livre)]); continue; }
    // e entre quaisquer envios automáticos do número, contando os das automações (src/automacoes.js usa a mesma marca)
    if (!(await linha(`UPDATE wa_numeros SET ultimo_envio_auto = $2 WHERE id = $1 AND (ultimo_envio_auto IS NULL OR ultimo_envio_auto <= $2::timestamptz - make_interval(secs => $3)) RETURNING id`,
      [e.numero_id, hora(agora), ENTRE_CONVERSAS_S()]))) return null;
    const minha = await linha(`UPDATE wa_esperas SET situacao = 'enviando', reservada_em = now() WHERE id = $1 AND situacao = 'esperando' RETURNING *`, [e.id]);
    if (minha) return minha;
  }
  return null;
}

// ---------- o envio ----------
// A situação de AGORA, lida do banco. { conv } = pode seguir; { fim } = terminou aqui.
async function conferir(contaId, e) {
  if (!(await linha("SELECT 1 FROM wa_esperas WHERE id = $1 AND situacao = 'enviando'", [e.id]))) return { fim: 'cancelada' }; // alguém cancelou, ou a conversa foi apagada
  let conv = await linha('SELECT * FROM wa_conversas WHERE id = $1', [e.conversa_id]);
  if (!conv.excluida_em) conv = await conferirCliente(conv);
  const motivo = await porQueNao(conv, e) || (await ritmoDaConversa(contaId, conv, e.atendente) ? null : 'conexao');
  if (!motivo) return { conv };
  await terminar(e, 'cancelada', motivo);
  return { fim: 'cancelada' };
}

// chegou mais mensagem durante o "digitando…": volta a esperar, com todas juntas. Nada saiu ainda.
async function juntarComANova(e) {
  return transacao(async () => {
    const nova = await linha(`UPDATE wa_esperas SET mensagens = $2::int[] || mensagens, pedidos = $3::jsonb || pedidos, saudacao = saudacao OR $4, primeira_em = $5, cliente_id = $6, ja_pausada = $7, responsavel_id = $8,
        sair_em = LEAST(sair_em, $5::timestamptz + make_interval(secs => $9)), tentar_em = LEAST(tentar_em, $5::timestamptz + make_interval(secs => $9))
      WHERE conversa_id = $1 AND situacao = 'esperando' RETURNING *`, [e.conversa_id, e.mensagens, JSON.stringify(e.pedidos), e.saudacao, e.primeira_em, e.cliente_id, e.ja_pausada, e.responsavel_id, TETO_S]);
    if (nova) await query('DELETE FROM wa_esperas WHERE id = $1', [e.id]);
    return nova;
  });
}

async function atender(contaId, e, { fetchFn } = {}) {
  const noBanco = (fn) => comConta(contaId, fn);
  const feito = (situacao) => ({ id: e.id, conversa_id: e.conversa_id, situacao });
  let jid = null; let renovar = null; let enviadas = 0;
  const digitar = async (ms) => {
    if (await digitando(contaId, jid, true)) renovar ??= setInterval(() => { digitando(contaId, jid, true); }, RENOVAR_MS);
    await relogio.dormir(ms);
  };
  try {
    const antes = await noBanco(async () => {
      const r = await conferir(contaId, e);
      return r.fim ? r : { ...r, ritmo: ritmoDoAtendente(await lerConfig(), e.atendente) };
    });
    if (antes.fim) return feito(antes.fim);
    jid = antes.conv.jid;
    const mostrar = antes.ritmo.digitando;
    if (mostrar) await digitar(Math.min(DIGITANDO_S * 1000, Math.max(2000, new Date(e.sair_em).getTime() - relogio.agora())));

    // a decisão, com o que vale agora. O texto vem para cá e só sai depois, um a um
    const plano = await noBanco(async () => {
      if (await juntarComANova(e)) return { fim: 'esperando' };
      if (parando) { await query("UPDATE wa_esperas SET situacao = 'esperando', reservada_em = NULL WHERE id = $1 AND situacao = 'enviando'", [e.id]); return { fim: 'esperando' }; }
      const r = await conferir(contaId, e);
      if (r.fim) return r;
      const pedidos = new Map(e.pedidos.map((p) => [p.mensagem_id, p]));
      const mensagens = (await linhas('SELECT id, texto FROM wa_mensagens WHERE id = ANY($1::int[]) ORDER BY id', [e.mensagens])).map((m) => ({ ...m, pedido: pedidos.get(m.id) || null }));
      const textos = []; let pausar = false;
      const atendente = ATENDENTES[e.atendente];
      if (!atendente) throw new Error(`atendente desconhecido: ${e.atendente}`);
      const decisao = await atendente({ contaId, conv: r.conv, mensagens, saudacao: e.saudacao, fetchFn,
        enviar: async (texto, opcoes) => { textos.push({ texto, opcoes }); },
        // a pausa pedida pela própria resposta só vale depois que ela sair: antes, pareceria que a equipe assumiu
        equipe: async (_id, pausa = false) => { pausar ||= pausa; await query('UPDATE wa_conversas SET aguardando_equipe_desde = COALESCE(aguardando_equipe_desde, now()) WHERE id = $1', [e.conversa_id]); } });
      if (!textos.length) await terminar(e, 'cancelada', decisao?.motivo || 'Não havia o que responder.');
      return { textos, pausar };
    });
    if (plano.fim) return feito(plano.fim);

    let situacao = plano.textos.length ? 'enviada' : 'cancelada';
    for (const { texto, opcoes } of plano.textos) {
      if (enviadas) { // de uma mensagem para a outra, o tempo de escrever
        const ms = Math.min(8000, 2000 + texto.length * 25);
        if (mostrar) await digitar(ms); else await relogio.dormir(ms);
      }
      const r = await noBanco(async () => {
        if (parando) { await terminar(e, 'cancelada', 'parou'); return { fim: 'cancelada' }; }
        const c = await conferir(contaId, e);
        if (c.fim) return c;
        // daqui não tem volta. Quem cancelou um instante antes ganha; quem cancelar depois fica sabendo que já estava saindo
        if (!(await linha("UPDATE wa_esperas SET saindo = true WHERE id = $1 AND situacao = 'enviando' RETURNING id", [e.id]))) return { fim: 'cancelada' };
        const m = await responder(contaId, c.conv, texto, opcoes);
        await query('UPDATE wa_numeros SET ultimo_envio_auto = $2 WHERE id = $1', [c.conv.numero_id, hora(relogio.agora())]);
        if (!m.erro) return {};
        const fim = envioIncerto(m.erro) ? 'incerta' : 'falhou';
        await terminar(e, fim, fim === 'incerta' ? 'incerta' : 'erro');
        return { fim };
      });
      if (r.fim) { situacao = r.fim; break; }
      enviadas++;
    }
    await noBanco(async () => {
      if (situacao === 'enviada') await terminar(e, 'enviada');
      if (plano.pausar) await query('UPDATE wa_conversas SET ia_pausada = true WHERE id = $1', [e.conversa_id]);
    });
    return feito(situacao);
  } catch (erro) {
    console.error(`Ritmo das respostas (conta ${contaId}, espera ${e.id}):`, erro.message);
    await noBanco(() => terminar(e, 'falhou', 'erro')).catch(() => {}); // sem banco: a volta do servidor a encontra como 'enviando'
    return feito('falhou');
  } finally {
    clearInterval(renovar);
    if (renovar) await digitando(contaId, jid, false);
  }
}

// ---------- subida e desligamento ----------
/** O Rito caiu com o envio começado: não dá para saber se saiu. Não repete; a equipe confere. Só na subida, antes do relógio. */
export async function encerrarInterrompidas() {
  for (const { id } of (await banco().query('SELECT id FROM contas WHERE ativo ORDER BY id')).rows) {
    await comConta(id, async () => {
      for (const e of await linhas("SELECT * FROM wa_esperas WHERE situacao = 'enviando' ORDER BY id")) {
        await query(`UPDATE wa_mensagens SET erro = 'O Rito parou no meio do envio.' WHERE conversa_id = $1 AND direcao = 'saida' AND autor <> 'equipe' AND wa_id IS NULL AND erro IS NULL AND criado_em >= $2`, [e.conversa_id, e.reservada_em]);
        await terminar(e, 'incerta', 'incerta');
      }
    }).catch((e) => console.error(`Ritmo das respostas (conta ${id}, subida):`, e.message));
  }
}

let timer = null;
export async function iniciarRitmo() {
  parando = false;
  await encerrarInterrompidas();
  if (timer || process.env.MONITOR === '0') return;
  timer = setInterval(() => {
    if (!parando && relogio.agora() >= proximo) rodadaDoRitmo().catch((e) => console.error('Ritmo das respostas:', e.message));
  }, 1000);
  timer.unref();
}

/** Antes de fechar o WhatsApp: quem estava só esperando continua esperando (está no banco); o que já estava saindo termina. */
export async function pausarRitmo({ ms = 3000 } = {}) {
  parando = true;
  clearInterval(timer);
  timer = null;
  for (const acordar of [...dormindo]) acordar();
  let prazo;
  await Promise.race([Promise.allSettled([...emCurso.values()]), new Promise((r) => { prazo = setTimeout(r, ms); prazo.unref(); })]);
  clearTimeout(prazo);
}
