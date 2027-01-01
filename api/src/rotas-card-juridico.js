// O lado jurídico do cartão (E08): criar ou ligar peça, registrar protocolo feito por fora e cadastrar o processo a
// partir dos campos do cartão. Quem vê o cartão é decidido como nas demais rotas dos quadros; cada ação confere o
// papel e o cargo do módulo que ela mexe (peças ou processos), e não só o de quadros.
import { linha, linhas, query, transacao } from './db.js';
import { booleano, data, falha, texto, inteiro } from './http.js';
import { hoje } from './datas.js';
import { exigirJuridico, exigirAdvogado } from './auth.js';
import { comCargo, pode } from './cargos.js';
import { registrarAuditoria } from './auditoria.js';
import { buscarCard, gravar } from './rotas-fluxos.js';
import { rotasPecas } from './pecas.js';
import { rotasProcessos } from './rotas-processos.js';
import { pecaAprovadaDoCard, APROVADA } from './travas.js';
import { lerNumeroCnj } from './cnj.js';

function exigirModulo(u, modulo, acao, nome) {
  if (comCargo(u) && !pode(u.cargo.permissoes, modulo, acao)) falha(403, `Seu cargo (${u.cargo.nome}) não permite isso em ${nome}.`);
}

const evento = (cardId, tipo, u, para, dados = {}) => query('INSERT INTO card_eventos (card_id, tipo, para, dados, usuario_id) VALUES ($1, $2, $3, $4, $5)',
  [cardId, tipo, para, JSON.stringify(dados), u.id]);

const ligarCampoProcesso = async (card, processoId) => {
  const campo = await linha("SELECT chave FROM fluxo_campos WHERE tipo = 'vinculo_processo' AND ativo ORDER BY (chave = 'processo') DESC, id LIMIT 1");
  await gravar(card.id, { processo_id: processoId, ...(campo ? { valores: { ...card.valores, [campo.chave]: processoId } } : {}) });
  await query('UPDATE pecas SET processo_id = $2 WHERE card_id = $1 AND processo_id IS NULL', [card.id, processoId]);
};

async function resumo(card) {
  const pecas = await linhas(`SELECT p.id, p.titulo, p.situacao, (${APROVADA}) AS aprovada, a.nome AS aprovada_por, p.aprovada_em,
      p.atualizado_em, p.relato_versao FROM pecas p LEFT JOIN usuarios a ON a.id = p.aprovada_por
    WHERE p.card_id = $1 AND p.situacao <> 'arquivada' ORDER BY p.atualizado_em DESC`, [card.id]);
  const protocolos = await linhas(`SELECT c.id, c.origem, c.numero, c.anexo_id, c.peticao_id, c.criado_em, c.data_protocolo::text AS data_protocolo, c.acao_nova, us.nome AS por
    FROM card_protocolos c LEFT JOIN usuarios us ON us.id = c.usuario_id WHERE c.card_id = $1 ORDER BY c.id DESC`, [card.id]);
  const anexos = await linhas('SELECT id, titulo FROM documentos_arquivos WHERE card_id = $1 ORDER BY id DESC', [card.id]);
  return { pecas, protocolos, anexos, processo_id: card.processo_id, cliente_id: card.cliente_id };
}

export async function rotasCardJuridico(req, caminho, corpo, u, params) {
  const r = caminho.match(/^\/api\/cards\/(\d+)\/(juridico|pecas|protocolo|processo)$/);
  if (!r) return null;
  const m = req.method;
  const [, id, acao] = r;
  exigirJuridico(u);
  const card = await buscarCard(Number(id), u);

  if (acao === 'juridico' && m === 'GET') {
    exigirModulo(u, 'pecas', 'ver', 'Peças e petições');
    return [200, await resumo(card)];
  }
  if (m !== 'POST') return null;
  if (card.arquivado) falha(409, 'Este cartão está arquivado.');

  if (acao === 'pecas') {
    let pecaId = inteiro(corpo.peca_id, { campo: 'a peça' });
    if (pecaId) {
      exigirModulo(u, 'pecas', 'editar', 'Peças e petições');
      const pc = await linha('SELECT id, card_id, processo_id, cliente_id FROM pecas WHERE id = $1 AND situacao <> $2', [pecaId, 'arquivada']);
      if (!pc) falha(404, 'Peça não encontrada.');
      // peça aprovada de um caso não destrava o cartão de outro
      if ((pc.processo_id && card.processo_id && pc.processo_id !== card.processo_id) || (pc.cliente_id && card.cliente_id && pc.cliente_id !== card.cliente_id)) {
        falha(409, 'Esta peça é de outro cliente ou processo.');
      }
      if (pc.card_id && pc.card_id !== card.id) falha(409, 'Esta peça já está ligada a outro cartão.');
      await query('UPDATE pecas SET card_id = $2 WHERE id = $1', [pecaId, card.id]);
    } else {
      exigirModulo(u, 'pecas', 'criar', 'Peças e petições');
      const [, nova] = await rotasPecas({ method: 'POST', headers: req.headers, socket: req.socket }, '/api/pecas',
        { modelo: corpo.modelo, titulo: texto(corpo.titulo, { campo: 'o título', max: 200 }) || card.titulo.slice(0, 200),
          tipo: corpo.tipo, processo_id: card.processo_id, cliente_id: card.cliente_id }, u, new URLSearchParams(), { cardId: card.id });
      pecaId = nova.peca.id;
      await query('UPDATE pecas SET card_id = $2 WHERE id = $1', [pecaId, card.id]);
    }
    await evento(card.id, 'peca', u, 'Peça ligada ao cartão', { peca_id: pecaId });
    return [201, { peca_id: pecaId, ...(await resumo(card)) }];
  }

  // "protocolado por fora": o advogado (ou o assistente) registra número e comprovante do que saiu fora do Rito
  if (acao === 'protocolo') {
    exigirAdvogado(u);
    if (u.via_token) falha(403, 'Registre o protocolo com login, não com token.');
    exigirModulo(u, 'pecas', 'criar', 'Peças e petições');
    const numero = texto(corpo.numero, { campo: 'o número do protocolo', max: 100, obrigatorio: true });
    const anexoId = inteiro(corpo.anexo_id, { campo: 'o comprovante', obrigatorio: true });
    if (!(await linha('SELECT 1 FROM documentos_arquivos WHERE id = $1 AND card_id = $2', [anexoId, card.id]))) {
      falha(400, 'O comprovante precisa estar anexado a este cartão.');
    }
    const feitoEm = data(corpo.data_protocolo, { campo: 'a data do protocolo' }) || hoje();
    if (feitoEm > hoje()) falha(400, 'A data do protocolo não pode ser futura.');
    const acaoNova = booleano(corpo.acao_nova, !card.processo_id); // sem processo ligado, é a petição que abre um
    const peca = await pecaAprovadaDoCard(card.id);
    if (!peca) falha(409, 'Antes do protocolo, um advogado precisa aprovar a versão final da peça deste cartão.');
    await transacao(async () => {
      await query("INSERT INTO card_protocolos (card_id, origem, numero, anexo_id, usuario_id, data_protocolo, acao_nova) VALUES ($1, 'fora', $2, $3, $4, $5, $6)", [card.id, numero, anexoId, u.id, feitoEm, acaoNova]);
      await query("UPDATE pecas SET situacao = 'protocolada' WHERE id = $1", [peca.id]);
      await evento(card.id, 'protocolo', u, `Protocolado por fora: ${numero}`, { peca_id: peca.id, anexo_id: anexoId });
    });
    await registrarAuditoria({ usuario: u, acao: 'peca.protocolar_por_fora', entidade: 'pecas', entidadeId: peca.id, req, obrigatoria: true,
      depois: { card_id: card.id, numero, anexo_id: anexoId, data_protocolo: feitoEm, acao_nova: acaoNova } });
    return [201, await resumo(card)];
  }

  // completa o cadastro do processo com o que já está no cartão e liga os dois
  if (acao === 'processo') {
    exigirAdvogado(u);
    exigirModulo(u, 'processos', 'criar', 'Processos');
    const v = card.valores || {};
    const de = (nome, campo, max = 200) => texto(corpo[nome] ?? campo, { campo: nome, max }) || null;
    const numero = de('numero_cnj', v.numero_processo, 40);
    const cnj = numero ? lerNumeroCnj(numero) : null;
    if (!card.processo_id && (!cnj || cnj.erro)) falha(400, cnj?.erro || 'Informe o número do processo.');
    let processoId = card.processo_id
      || (await linha('SELECT id FROM processos WHERE numero_limpo = $1', [cnj.limpo]))?.id;
    let aviso = null;
    if (!processoId) {
      const [, novo] = await rotasProcessos(req, '/api/processos', { numero_cnj: cnj.limpo, cliente_ids: card.cliente_id ? [card.cliente_id] : [] }, u, params);
      processoId = novo.processo.id;
      aviso = novo.aviso;
    }
    // no cartão, campo de R$ fica em centavos; no processo, em reais
    const emCentavos = await linha("SELECT 1 FROM fluxo_campos WHERE chave = 'valor_causa' AND tipo = 'moeda'");
    const valorBruto = corpo.valor_causa ?? (emCentavos && v.valor_causa ? v.valor_causa / 100 : v.valor_causa);
    const valor = valorBruto === undefined || valorBruto === null || valorBruto === '' ? null : Number(valorBruto);
    if (valor !== null && !(valor >= 0 && valor < 1e13)) falha(400, 'Valor da causa inválido.');
    await query(`UPDATE processos SET orgao_julgador = coalesce($2, orgao_julgador), area = coalesce($3, area),
      tipo_acao = coalesce($4, tipo_acao), valor_causa = coalesce($5, valor_causa) WHERE id = $1`,
    [processoId, de('orgao_julgador', v.orgao), de('area', v.area_direito, 80), de('tipo_acao', v.tipo_acao), valor]);
    await ligarCampoProcesso(card, processoId);
    await evento(card.id, 'campo', u, 'Processo ligado ao cartão', { processo_id: processoId });
    await registrarAuditoria({ usuario: u, acao: 'processo.cadastrar_do_cartao', entidade: 'processos', entidadeId: processoId, req, depois: { card_id: card.id } });
    return [200, { processo_id: processoId, aviso }];
  }
  return null;
}
