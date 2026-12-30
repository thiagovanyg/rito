// CRM: o elo entre o WhatsApp e os cartões do quadro comercial (E10 do plano).
//   • lead novo (conversa de quem ainda não é cliente, ou lead dos anúncios da Meta) vira cartão na fase inicial do CRM,
//     com rodízio de responsável entre as pessoas escolhidas pelo dono;
//   • a equipe também cria o cartão pela conversa ("Criar cartão") e vê/responde a conversa dentro do cartão.
// A configuração (quadro, fase, rodízio) fica em crm_config, uma linha por escritório.
import { linha, linhas, query, transacao } from './db.js';
import { falha } from './http.js';
import { validarValor } from './fluxos.js';
import { catalogo, fasesDe, inserirCard } from './rotas-fluxos.js';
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

// valor de um campo do quadro a partir de um texto; se o campo não existe ou não aceita, fica de fora (nunca derruba o lead)
function valorSeguro(cat, chave, texto) {
  const campo = chave ? cat.porChave.get(chave) : null;
  if (!campo?.ativo || !texto) return {};
  try { const v = validarValor(campo, texto); return v === null || v === undefined ? {} : { [campo.chave]: v }; } catch (e) { if (e.status) return {}; throw e; }
}

/**
 * Cria o cartão de um contato do WhatsApp. Não duplica: se já existe cartão ativo no quadro para a mesma conversa (ou lead),
 * devolve o que existe. usuario = quem pediu (nulo = automático, com rodízio). recuperada = veio de mensagem que chegou com o
 * Rito fora do ar: o cartão nasce igual, mas nenhuma automação manda mensagem por causa dele.
 */
export async function criarCartaoDoContato({ fluxoId, faseId = null, conversa, leadId = null, origem = 'whatsapp', usuario = null, recuperada = false }) {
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
    await query('SELECT pg_advisory_xact_lock($1, $2)', [809, conversa.id || leadId || 0]);
    const existente = await linha(`SELECT id FROM cards WHERE fluxo_id = $1 AND NOT arquivado AND (($2::int IS NOT NULL AND conversa_id = $2) OR ($3::int IS NOT NULL AND lead_id = $3))
      ORDER BY id DESC LIMIT 1`, [fluxo.id, conversa.id || null, leadId]);
    if (existente) return { id: existente.id, criado: false };
    const telefone = conversa.numero ? String(conversa.numero) : '';
    const valores = { ...valorSeguro(cat, cfg.campo_telefone, telefone), ...valorSeguro(cat, cfg.campo_origem, origem === 'whatsapp' ? 'WhatsApp' : origem) };
    const titulo = String(conversa.nome || '').trim().slice(0, 200) || (telefone ? `Contato ${telefone.slice(-4)}` : 'Contato sem nome');
    const responsavel = usuario ? usuario.id : await proximoDoRodizio();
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

/** Chamado por src/atendimento.js (e por src/meta.js) quando nasce ou volta um lead: cria o cartão se o CRM estiver ligado. */
export async function aoNovoLead({ conversa, leadId, origem = 'whatsapp', recuperada = false }) {
  const cfg = await lerConfigCrm();
  if (!cfg.ativo || !cfg.fluxo_id) return null;
  const fluxo = await linha('SELECT ativo FROM fluxos WHERE id = $1', [cfg.fluxo_id]);
  if (!fluxo?.ativo) return null;
  const feito = await criarCartaoDoContato({ fluxoId: cfg.fluxo_id, faseId: cfg.fase_id, conversa, leadId, origem, recuperada });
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
