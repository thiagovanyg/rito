// CRM: o elo entre o WhatsApp e os cartões do quadro comercial (E10 do plano).
//   • lead novo (conversa de quem ainda não é cliente, ou lead dos anúncios da Meta) vira cartão na fase inicial do CRM,
//     com rodízio de responsável entre as pessoas escolhidas pelo dono;
//   • a equipe também cria o cartão pela conversa ("Criar cartão") e vê/responde a conversa dentro do cartão.
// A configuração geral (quadro, fase, rodízio) fica em crm_config, uma linha por escritório. Cada número de WhatsApp pode ter o
// próprio destino (wa_numeros.destino_*, migração 842): sem ele, vale o geral. No número pessoal o destino é só sugestão.
import { linha, linhas, query, transacao } from './db.js';
import { falha, inteiro } from './http.js';
import { podeVerFluxo, validarValor } from './fluxos.js';
import { buscarFluxo, catalogo, fasesDe, inserirCard } from './rotas-fluxos.js';
import { registrarAuditoria } from './auditoria.js';
import { detectarPrescricao, textoDoAlerta } from './prescricao.js';

export async function lerConfigCrm() {
  const c = await linha('SELECT * FROM crm_config');
  return c || { ativo: false, fluxo_id: null, fase_id: null, rodizio_ids: [], rodizio_ultimo: null, campo_telefone: 'whatsapp', campo_origem: null };
}

/** Quem recebe o próximo lead: o seguinte da lista depois do último (só gente ativa do escritório). */
async function proximoDoRodizio() {
  const cfg = await linha('SELECT rodizio_ids, rodizio_ultimo FROM crm_config FOR UPDATE');
  if (!cfg?.rodizio_ids?.length) return null;
  const ativos = new Set((await linhas('SELECT id FROM usuarios WHERE conta_id = conta_atual() AND ativo AND id = ANY($1::int[])', [cfg.rodizio_ids])).map((x) => x.id));
  const fila = cfg.rodizio_ids.filter((id) => ativos.has(id));
  if (!fila.length) return null;
  const i = fila.indexOf(cfg.rodizio_ultimo);
  const escolhido = fila[(i + 1) % fila.length];
  await query('UPDATE crm_config SET rodizio_ultimo = $1', [escolhido]);
  return escolhido;
}

// ---------- destino dos contatos novos (geral e por número) ----------
/** Quadro que pode receber um cartão novo: ativo, na fase pedida (ou na primeira), ativa e sem trava. Senão, null. */
export async function destinoValido(fluxoId, faseId = null) {
  if (!fluxoId) return null;
  const fluxo = await linha('SELECT id, nome, ativo, config FROM fluxos WHERE id = $1', [fluxoId]);
  if (!fluxo?.ativo) return null;
  const fases = (await fasesDe(fluxo.id)).filter((f) => f.ativo);
  const fase = faseId ? fases.find((f) => f.id === faseId) : fases[0];
  return fase && !fase.exige ? { fluxo, fase, fases } : null;
}

export const numeroDoDestino = (numeroId) => (numeroId
  ? linha('SELECT id, funcao, destino_fluxo_id, destino_fase_id, destino_auto FROM wa_numeros WHERE id = $1', [numeroId]) : null);

/** O destino geral de fato: a fase configurada; se ela sumiu ou travou, a primeira do quadro. */
const destinoGeral = async (cfg) => (await destinoValido(cfg.fluxo_id, cfg.fase_id)) || destinoValido(cfg.fluxo_id);

/**
 * Onde entram os contatos novos de um número. num = linha de wa_numeros, ou null (anúncios da Meta e Instagram).
 * O destino do número; sem ele, ou se o quadro ou a fase dele sumiram, o geral (e, sem geral, a primeira fase do quadro
 * dele): o contato novo não se perde. cria = o cartão nasce sozinho; no número pessoal, nunca.
 */
export async function destinoDoContatoNovo(num, cfg) {
  const proprio = await destinoValido(num?.destino_fluxo_id, num?.destino_fase_id);
  let onde = proprio; let origem = proprio ? 'numero' : null;
  if (!onde) { onde = await destinoGeral(cfg); origem = onde ? 'geral' : null; }
  if (!onde && num?.destino_fluxo_id) { onde = await destinoValido(num.destino_fluxo_id); origem = onde ? 'primeira_fase' : null; }
  const cria = num?.funcao === 'pessoal' ? false : (num?.destino_auto ?? cfg.ativo);
  return { cria, onde, origem, perdido: !!num?.destino_fluxo_id && !proprio };
}

const rotulo = (u, d) => (!d ? null : podeVerFluxo(u, d.fluxo.config) ? `${d.fluxo.nome} › ${d.fase.nome}` : 'um quadro que você não vê');
const PERDIDO = 'O quadro ou a fase escolhidos para este número não existem mais, estão desativados ou travados.';

/** Para as telas: o que o número tem configurado e onde os contatos novos entram de fato. */
export async function resumoDoDestino(num, u, cfg) {
  const d = await destinoDoContatoNovo(num, cfg);
  const geral = await destinoGeral(cfg);
  const aviso = d.perdido
    ? `${PERDIDO} ${d.origem === 'geral' ? 'Usando o destino geral.' : d.origem ? 'Usando a primeira fase do quadro.' : 'Não há destino geral: o cartão não nasce sozinho.'}`
    : d.cria && !d.onde ? 'Nenhum quadro disponível: o cartão não nasce sozinho.' : null;
  return { fluxo_id: num.destino_fluxo_id ?? null, fase_id: num.destino_fase_id ?? null, auto: num.destino_auto ?? null,
    cria: !!(d.cria && d.onde), onde: rotulo(u, d.onde), proprio: d.origem === 'numero', aviso,
    geral: { cria: !!(cfg.ativo && geral), onde: rotulo(u, geral) } };
}

/**
 * Grava o destino de um número (num = linha de wa_numeros). Quem pode é a rota que confere (src/wa-numeros.js).
 * corpo: { fluxo_id, fase_id, auto } — vazio = usar o geral. No pessoal não existe "criar sozinho".
 */
export async function salvarDestino(u, num, corpo, req) {
  const pessoal = num.funcao === 'pessoal';
  const numero = (v, campo) => (v === null || v === '' || v === 0 ? null : inteiro(v, { campo, min: 1 }));
  const mudouQuadro = corpo.fluxo_id !== undefined;
  const fluxoId = mudouQuadro ? numero(corpo.fluxo_id, 'o quadro') : num.destino_fluxo_id;
  let faseId = corpo.fase_id !== undefined ? numero(corpo.fase_id, 'a fase') : mudouQuadro ? null : num.destino_fase_id;
  if (!fluxoId) faseId = null;
  if (corpo.auto !== undefined && ![true, false, null].includes(corpo.auto)) falha(400, 'Escolha se o cartão nasce sozinho: usar o geral, sim ou não.');
  if (pessoal && corpo.auto === true) falha(409, 'No número pessoal o cartão não nasce sozinho: só pelo botão "Criar cartão".');
  const auto = pessoal ? null : corpo.auto === undefined ? num.destino_auto : corpo.auto;
  if (fluxoId && (mudouQuadro || corpo.fase_id !== undefined)) {
    const fluxo = await buscarFluxo(fluxoId, u);
    if (!fluxo.ativo) falha(409, 'Este quadro está desativado.');
    if (faseId) {
      const fase = (await fasesDe(fluxoId)).find((f) => f.id === faseId && f.ativo);
      if (!fase) falha(400, 'Fase não encontrada neste quadro.');
      if (fase.exige) falha(400, 'Esta fase só aceita cartão que já tem peça ou protocolo. Escolha outra.');
    }
  }
  if (auto === true && !fluxoId && !(await lerConfigCrm()).fluxo_id) falha(400, 'Escolha o quadro antes de ligar.');
  const antes = { fluxo_id: num.destino_fluxo_id ?? null, fase_id: num.destino_fase_id ?? null, auto: num.destino_auto ?? null };
  const depois = { fluxo_id: fluxoId ?? null, fase_id: faseId ?? null, auto: auto ?? null };
  if (JSON.stringify(antes) === JSON.stringify(depois)) return;
  await query('UPDATE wa_numeros SET destino_fluxo_id = $2, destino_fase_id = $3, destino_auto = $4 WHERE id = $1', [num.id, depois.fluxo_id, depois.fase_id, depois.auto]);
  await registrarAuditoria({ usuario: u, acao: 'whatsapp.numero.destino', entidade: 'wa_numero', entidadeId: num.id, antes, depois, req });
}

// valor de um campo do quadro a partir de um texto; se o campo não existe ou não aceita, fica de fora (nunca derruba o lead)
function valorSeguro(cat, chave, texto) {
  const campo = chave ? cat.porChave.get(chave) : null;
  if (!campo?.ativo || !texto) return {};
  try { const v = validarValor(campo, texto); return v === null || v === undefined ? {} : { [campo.chave]: v }; } catch (e) { if (e.status) return {}; throw e; }
}

/**
 * Cria o cartão de um contato do WhatsApp. Não duplica: se já existe cartão ativo no quadro para a mesma conversa (ou lead),
 * devolve o que existe. usuario = quem pediu (nulo = automático, com rodízio). responsavelId = quem a pessoa escolheu (a rota
 * confere se ela pode). umPorConversa: também não cria se a conversa já tem cartão em outro quadro. recuperada = veio de
 * mensagem que chegou com o Rito fora do ar: o cartão nasce igual, mas nenhuma automação manda mensagem por causa dele.
 */
export async function criarCartaoDoContato({ fluxoId, faseId = null, conversa, leadId = null, origem = 'whatsapp', usuario = null, responsavelId = null, umPorConversa = false, recuperada = false }) {
  // conversa: { id | null, numero, nome, cliente_id, lead_id } (lead dos anúncios ainda não tem conversa)
  const cfg = await lerConfigCrm();
  const fluxo = await linha('SELECT id, nome, ativo FROM fluxos WHERE id = $1', [fluxoId]);
  if (!fluxo?.ativo) falha(409, 'O quadro escolhido não existe ou está desativado.');
  const fases = (await fasesDe(fluxo.id)).filter((f) => f.ativo);
  const fase = faseId ? fases.find((f) => f.id === faseId) : fases[0];
  if (!fase) falha(409, 'A fase escolhida não existe neste quadro.');
  const cat = await catalogo();
  const mudancas = [];
  const feito = await transacao(async () => {
    // o mesmo contato em dois números são duas conversas e um lead só: a trava do lead vem antes
    if (leadId) await query('SELECT pg_advisory_xact_lock($1, $2)', [842, leadId]);
    await query('SELECT pg_advisory_xact_lock($1, $2)', [809, conversa.id || leadId || 0]);
    const existente = await linha(`SELECT id FROM cards WHERE fluxo_id = $1 AND NOT arquivado AND (($2::int IS NOT NULL AND conversa_id = $2) OR ($3::int IS NOT NULL AND lead_id = $3))
      ORDER BY id DESC LIMIT 1`, [fluxo.id, conversa.id || null, leadId]);
    if (existente) return { id: existente.id, criado: false };
    if (umPorConversa && conversa.id) {
      const outro = await linha('SELECT id FROM cards WHERE conversa_id = $1 AND NOT arquivado ORDER BY id DESC LIMIT 1', [conversa.id]);
      if (outro) return { id: outro.id, criado: false };
    }
    const telefone = conversa.numero ? String(conversa.numero) : '';
    const valores = { ...valorSeguro(cat, cfg.campo_telefone, telefone), ...valorSeguro(cat, cfg.campo_origem, origem === 'whatsapp' ? 'WhatsApp' : origem) };
    const titulo = String(conversa.nome || '').trim().slice(0, 200) || (telefone ? `Contato ${telefone.slice(-4)}` : 'Contato sem nome');
    const responsavel = usuario ? responsavelId || usuario.id : await proximoDoRodizio();
    const novo = await inserirCard({ fluxo_id: fluxo.id, fase_id: fase.id, titulo, valores, lead_id: leadId || conversa.lead_id || null,
      conversa_id: conversa.id || null, cliente_id: conversa.cliente_id || null, responsavel_id: responsavel, criado_por: usuario?.id ?? null });
    const dados = { fluxo_id: fluxo.id, fase_id: fase.id, origem: 'whatsapp', conversa_id: conversa.id || null };
    await query('INSERT INTO card_eventos (card_id, tipo, para, dados, usuario_id) VALUES ($1, $2, $3, $4, $5)',
      [novo.id, 'criado', fase.nome, JSON.stringify(dados), usuario?.id ?? null]);
    mudancas.push({ tipo: 'criado', card_id: novo.id, fluxo_id: fluxo.id, para: fase.nome, dados, usuario_id: usuario?.id ?? null });
    return { id: novo.id, criado: true };
  });
  if (mudancas.length) {
    try { await (await import('./fluxos.js')).aoMudarCard(mudancas, { recuperada }); } catch (e) { console.error('[crm] automação:', e.message); }
  }
  return feito;
}

/**
 * Chamado por src/atendimento.js (e por src/meta.js) quando nasce ou volta um lead: cria o cartão no destino do número da
 * conversa (sem número, no geral), se ali o cartão nasce sozinho. Número com destino próprio não dá um segundo cartão a quem
 * já tem um daquela conversa: mudar o destino vale para contato novo.
 */
export async function aoNovoLead({ conversa, leadId, origem = 'whatsapp', recuperada = false }) {
  const cfg = await lerConfigCrm();
  const num = await numeroDoDestino(conversa?.numero_id);
  const d = await destinoDoContatoNovo(num, cfg);
  if (!d.cria || !d.onde) return null;
  const feito = await criarCartaoDoContato({ fluxoId: d.onde.fluxo.id, faseId: d.onde.fase.id, conversa, leadId, origem, umPorConversa: !!num?.destino_fluxo_id, recuperada });
  if (feito?.criado) await alertarPrescricao(feito.id, conversa).catch((e) => console.error('[crm] alerta de prescrição:', e.message));
  return feito;
}

/** Lê o que o contato escreveu e, se o fato parece antigo demais, deixa um comentário SÓ PARA A EQUIPE no cartão. */
async function alertarPrescricao(cardId, conversa) {
  if (!conversa?.id) return;
  const msgs = await linhas(`SELECT texto FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'entrada' ORDER BY criado_em, id LIMIT 10`, [conversa.id]);
  const r = detectarPrescricao(msgs.map((m) => m.texto).join('\n'));
  if (!r.possivel) return;
  const c = await linha('INSERT INTO card_comentarios (card_id, texto) VALUES ($1, $2) RETURNING id', [cardId, textoDoAlerta(r.motivos)]);
  await query('INSERT INTO card_eventos (card_id, tipo, dados) VALUES ($1, $2, $3)', [cardId, 'comentario', JSON.stringify({ comentario_id: c.id, alerta: 'prescricao' })]);
}
