// Rotas do CRM, do ZapSign e da conversa dentro do cartão (E10 do plano).
//   /api/crm/config                       destino geral do lead novo, rodízio (só o responsável muda) e números com destino próprio
//   /api/zapsign                          configuração do ZapSign (a chave nunca volta) · /modelos · /trocar-endereco
//   /api/cards/:id/contrato               contratos do cartão · gerar · simular (modo simulado)
//   /api/cards/:id/conversa               conversa do WhatsApp ligada ao cartão · /mensagens (a equipe responde)
//   /api/ativacao/config                  de onde ler cliente e tipo de ação no cartão, e a lista de documentos por tipo
//   /api/cards/:id/documentos-pedidos     o que foi pedido ao cliente e o que já chegou
//   /api/whatsapp/inbox/:id/card          "Criar cartão" / "Ver cartão" a partir da conversa
// O endereço público do ZapSign (/api/zapsign/webhook/<token>) fica em server.js.
import { linha, linhas, query, transacao } from './db.js';
import { booleano, falha, inteiro, texto } from './http.js';
import { ehAdvogado, exigirDono, exigirMembro } from './auth.js';
import { registrarAuditoria } from './auditoria.js';
import { comCargo, conversaNoAlcance, pode } from './cargos.js';
import { podeVerFluxo } from './fluxos.js';
import { buscarCard, buscarFluxo, catalogo, fasesDe } from './rotas-fluxos.js';
import { origemPublica } from './rotas-conexoes.js';
import { apresentarMensagem } from './atendimento.js';
import { exigirPessoaDoNumero, numeroPessoal } from './wa-pessoal.js';
import { criarCartaoDoContato, destinoValido, lerConfigCrm, numeroDoDestino, resumoDoDestino } from './crm.js';
import { audiosParaTranscrever, transcreverDaConversa } from './wa-transcricao.js';
import { agentesDeRelato } from './relato-analise.js';
import { MIDIA_DA_MENSAGEM } from './wa-midia.js';
import { documentosPedidos, lerConfigAtivacao, limparListas } from './ativacao.js';
import { apresentarConfig, contratosDoCard, gerarContrato, lerConfigZapsign, listarModelos, novoWebhookZapsign, salvarConfigZapsign, simularSituacao } from './zapsign.js';

const apresentarCrm = (c) => ({ ativo: !!c.ativo, fluxo_id: c.fluxo_id, fase_id: c.fase_id, rodizio_ids: c.rodizio_ids || [], campo_telefone: c.campo_telefone, campo_origem: c.campo_origem });

// cartão → conversa (a do cartão; senão a mais recente do lead; senão a do cliente), dentro do alcance de quem pede. O mesmo
// contato pode ter uma conversa em cada número. A de número pessoal só existe para a pessoa dele (o banco esconde das outras,
// que veem a do escritório, se houver), e mesmo para ela só entra se não houver outra.
const CONVERSA_DO_CONTATO = (coluna) => `SELECT c.* FROM wa_conversas c LEFT JOIN wa_numeros n ON n.id = c.numero_id WHERE c.${coluna} = $1
  ORDER BY (n.funcao IS NOT DISTINCT FROM 'pessoal'), GREATEST(c.ultima_entrada_em, c.ultima_saida_em, c.criado_em) DESC, c.id DESC LIMIT 1`;
export async function conversaDoCartao(card, u) {
  let conv = null;
  if (card.conversa_id) conv = await linha('SELECT * FROM wa_conversas WHERE id = $1', [card.conversa_id]);
  if (!conv && card.lead_id) conv = await linha(CONVERSA_DO_CONTATO('lead_id'), [card.lead_id]);
  if (!conv && card.cliente_id) conv = await linha(CONVERSA_DO_CONTATO('cliente_id'), [card.cliente_id]);
  if (!conv) return null;
  if (comCargo(u) && !pode(u.cargo.permissoes, 'whatsapp', 'ver')) falha(403, 'Seu cargo não inclui o WhatsApp.');
  if (!(await conversaNoAlcance(u, conv))) falha(404, 'Conversa não encontrada.');
  return conv;
}

// "Criar cartão": o destino do número da conversa; sem ele, o geral (fase sumida: a primeira). Só quadro que a pessoa vê.
// null = a tela usa o primeiro quadro que a pessoa vê. Quem não é advogado cria só na primeira fase.
async function sugestaoDoCartao(u, conv, cfg) {
  const num = await numeroDoDestino(conv.numero_id);
  for (const [fluxoId, faseId] of [[num?.destino_fluxo_id, num?.destino_fase_id], [cfg.fluxo_id, cfg.fase_id], [cfg.fluxo_id, null]]) {
    const d = await destinoValido(fluxoId, faseId);
    if (d && podeVerFluxo(u, d.fluxo.config)) return { fluxo_id: d.fluxo.id, fase_id: ehAdvogado(u) ? d.fase.id : d.fases[0].id };
  }
  return null;
}
// escolher outra pessoa como responsável é a mesma permissão de trocar o responsável de um cartão (editar nos quadros)
const podeEscolherResponsavel = (u) => !comCargo(u) || pode(u.cargo.permissoes, 'fluxos', 'editar');

// números que não seguem o destino geral, para a tela do CRM dizer quais são (só o dono; o pessoal nunca cria sozinho)
async function numerosComDestino(u) {
  if (u.papel !== 'dono') return [];
  const cfg = await lerConfigCrm();
  const lista = await linhas(`SELECT id, nome, funcao, destino_fluxo_id, destino_fase_id, destino_auto FROM wa_numeros
    WHERE ativo AND funcao <> 'pessoal' AND (destino_fluxo_id IS NOT NULL OR destino_auto IS NOT NULL) ORDER BY principal DESC, id`);
  const saida = [];
  for (const n of lista) {
    const d = await resumoDoDestino(n, u, cfg);
    saida.push({ id: n.id, nome: n.nome, cria: d.cria, onde: d.onde, aviso: d.aviso });
  }
  return saida;
}

export async function rotasCrm(req, caminho, corpo, u) {
  const m = req.method;
  let r;

  // ---------- CRM ----------
  if (caminho === '/api/crm/config' && m === 'GET') return [200, { config: apresentarCrm(await lerConfigCrm()), numeros: await numerosComDestino(u) }];
  if (caminho === '/api/crm/config' && m === 'PUT') {
    exigirDono(u);
    const atual = await lerConfigCrm();
    const ativo = corpo.ativo === undefined ? atual.ativo : booleano(corpo.ativo, false);
    const fluxoId = corpo.fluxo_id === undefined ? atual.fluxo_id : (corpo.fluxo_id ? inteiro(corpo.fluxo_id, { campo: 'o quadro' }) : null);
    let faseId = corpo.fase_id === undefined ? atual.fase_id : (corpo.fase_id ? inteiro(corpo.fase_id, { campo: 'a fase' }) : null);
    if (fluxoId) {
      const fluxo = await buscarFluxo(fluxoId, u);
      if (!fluxo.ativo) falha(409, 'Este quadro está desativado.');
      if (faseId && !(await fasesDe(fluxoId)).some((f) => f.id === faseId && f.ativo)) falha(400, 'Fase não encontrada neste quadro.');
    } else faseId = null;
    if (ativo && !fluxoId) falha(400, 'Escolha o quadro do CRM antes de ligar.');
    let rodizio = atual.rodizio_ids || [];
    if (corpo.rodizio_ids !== undefined) {
      if (!Array.isArray(corpo.rodizio_ids) || corpo.rodizio_ids.length > 30) falha(400, 'O rodízio é uma lista de até 30 pessoas.');
      rodizio = [...new Set(corpo.rodizio_ids.map((x) => inteiro(x, { campo: 'a pessoa do rodízio', min: 1 })))];
      const ativos = new Set((await linhas('SELECT id FROM usuarios WHERE conta_id = conta_atual() AND ativo AND id = ANY($1::int[])', [rodizio])).map((x) => x.id));
      if (rodizio.some((id) => !ativos.has(id))) falha(400, 'Alguém do rodízio não faz parte da equipe.');
    }
    const cat = await catalogo();
    const campo = (v, atualV, rotulo) => {
      if (v === undefined) return atualV;
      const chave = v ? texto(v, { campo: rotulo, max: 100 }) : null;
      if (chave && !cat.porChave.has(chave)) falha(400, `O campo "${chave}" não existe nos quadros.`);
      return chave;
    };
    const campoTelefone = campo(corpo.campo_telefone, atual.campo_telefone, 'o campo do telefone') || 'whatsapp';
    const campoOrigem = campo(corpo.campo_origem, atual.campo_origem, 'o campo da origem');
    await query(`INSERT INTO crm_config (ativo, fluxo_id, fase_id, rodizio_ids, campo_telefone, campo_origem, atualizado_em) VALUES ($1, $2, $3, $4, $5, $6, now())
      ON CONFLICT (conta_id) DO UPDATE SET ativo = $1, fluxo_id = $2, fase_id = $3, rodizio_ids = $4, campo_telefone = $5, campo_origem = $6, atualizado_em = now()`,
    [ativo, fluxoId, faseId, rodizio, campoTelefone, campoOrigem]);
    await registrarAuditoria({ usuario: u, acao: 'crm.config', entidade: 'crm', depois: { ativo, fluxo_id: fluxoId, fase_id: faseId, rodizio: rodizio.length }, req });
    return [200, { config: apresentarCrm(await lerConfigCrm()) }];
  }

  // ---------- Ativação: configuração e documentos pedidos ----------
  if (caminho === '/api/ativacao/config' && m === 'GET') {
    const c = await lerConfigAtivacao();
    return [200, { config: { campo_nome: c.campo_nome, campo_tipo_cliente: c.campo_tipo_cliente, campo_cpf: c.campo_cpf, campo_cnpj: c.campo_cnpj, campo_email: c.campo_email, campo_telefone: c.campo_telefone, campo_tipo_acao: c.campo_tipo_acao, campo_documentos: c.campo_documentos, listas: c.listas || {} } }];
  }
  if (caminho === '/api/ativacao/config' && m === 'PUT') {
    exigirDono(u);
    const atual = await lerConfigAtivacao();
    const cat = await catalogo();
    const campo = (v, antes, rotulo, padrao = null) => {
      if (v === undefined) return antes;
      const chave = v ? texto(v, { campo: rotulo, max: 100 }) : padrao;
      if (chave && !cat.porChave.has(chave)) falha(400, `O campo "${chave}" não existe nos quadros.`);
      return chave;
    };
    const dados = {
      campo_nome: campo(corpo.campo_nome, atual.campo_nome, 'o campo do nome'),
      campo_tipo_cliente: campo(corpo.campo_tipo_cliente, atual.campo_tipo_cliente, 'o campo do tipo de cliente'),
      campo_cpf: campo(corpo.campo_cpf, atual.campo_cpf, 'o campo do CPF', 'cpf'),
      campo_cnpj: campo(corpo.campo_cnpj, atual.campo_cnpj, 'o campo do CNPJ'),
      campo_email: campo(corpo.campo_email, atual.campo_email, 'o campo do e-mail'),
      campo_telefone: campo(corpo.campo_telefone, atual.campo_telefone, 'o campo do telefone', 'whatsapp'),
      campo_tipo_acao: campo(corpo.campo_tipo_acao, atual.campo_tipo_acao, 'o campo do tipo de ação'),
      campo_documentos: campo(corpo.campo_documentos, atual.campo_documentos, 'o campo da lista de documentos'),
      listas: corpo.listas === undefined ? atual.listas || {} : limparListas(corpo.listas),
    };
    await query(`INSERT INTO ativacao_config (campo_cpf, campo_email, campo_telefone, campo_tipo_acao, campo_documentos, listas, campo_nome, campo_tipo_cliente, campo_cnpj, atualizado_em)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, now())
      ON CONFLICT (conta_id) DO UPDATE SET campo_cpf = $1, campo_email = $2, campo_telefone = $3, campo_tipo_acao = $4, campo_documentos = $5, listas = $6,
        campo_nome = $7, campo_tipo_cliente = $8, campo_cnpj = $9, atualizado_em = now()`,
    [dados.campo_cpf, dados.campo_email, dados.campo_telefone, dados.campo_tipo_acao, dados.campo_documentos, JSON.stringify(dados.listas), dados.campo_nome, dados.campo_tipo_cliente, dados.campo_cnpj]);
    await registrarAuditoria({ usuario: u, acao: 'ativacao.config', entidade: 'ativacao', depois: { tipos: Object.keys(dados.listas).length }, req });
    return [200, { config: dados }];
  }
  if ((r = caminho.match(/^\/api\/cards\/(\d+)\/documentos-pedidos(?:\/(\d+))?$/))) {
    const cardId = Number(r[1]);
    await buscarCard(cardId, u);
    if (!r[2] && m === 'GET') return [200, { documentos: await documentosPedidos(cardId) }];
    if (r[2] && m === 'PATCH') {
      const recebido = booleano(corpo.recebido, true);
      const pedido = await linha('SELECT id FROM card_documentos_pedidos WHERE id = $1 AND card_id = $2', [Number(r[2]), cardId]);
      if (!pedido) falha(404, 'Documento não encontrado neste cartão.');
      let arquivoId = null;
      if (corpo.arquivo_id) {
        arquivoId = inteiro(corpo.arquivo_id, { campo: 'o arquivo' });
        if (!(await linha('SELECT id FROM documentos_arquivos WHERE id = $1 AND card_id = $2', [arquivoId, cardId]))) falha(400, 'Esse arquivo não está anexado a este cartão.');
      }
      await query('UPDATE card_documentos_pedidos SET recebido = $2, arquivo_id = $3, recebido_em = CASE WHEN $2 THEN now() END WHERE id = $1', [pedido.id, recebido, recebido ? arquivoId : null]);
      await registrarAuditoria({ usuario: u, acao: 'ativacao.documento', entidade: 'card', entidadeId: cardId, depois: { documento: pedido.id, recebido }, req });
      return [200, { documentos: await documentosPedidos(cardId) }];
    }
  }

  // ---------- ZapSign: configuração ----------
  if (caminho === '/api/zapsign' && m === 'GET') {
    const cfg = await lerConfigZapsign();
    return [200, { config: apresentarConfig(cfg, origemPublica(req), { podeVerEndereco: u.papel === 'dono' }) }];
  }
  if (caminho === '/api/zapsign' && m === 'PUT') {
    exigirDono(u);
    await salvarConfigZapsign(u.conta_id, corpo);
    await registrarAuditoria({ usuario: u, acao: 'zapsign.config', entidade: 'zapsign', depois: { modo: corpo.modo ?? null, token_alterado: !!corpo.token, modelo: !!corpo.modelo_id }, req });
    return [200, { config: apresentarConfig(await lerConfigZapsign(), origemPublica(req), { podeVerEndereco: true }) }];
  }
  if (caminho === '/api/zapsign/modelos' && m === 'POST') {
    exigirDono(u);
    return [200, { modelos: await listarModelos(u.conta_id, await lerConfigZapsign()) }];
  }
  if (caminho === '/api/zapsign/trocar-endereco' && m === 'POST') {
    exigirDono(u);
    if (!(await linha('SELECT 1 FROM zapsign_config'))) falha(409, 'Salve a configuração do ZapSign antes.');
    await novoWebhookZapsign(u.conta_id);
    await registrarAuditoria({ usuario: u, acao: 'zapsign.endereco.trocar', entidade: 'zapsign', req });
    return [200, { config: apresentarConfig(await lerConfigZapsign(), origemPublica(req), { podeVerEndereco: true }) }];
  }

  // ---------- ZapSign: contrato do cartão ----------
  if ((r = caminho.match(/^\/api\/cards\/(\d+)\/contrato$/)) && m === 'GET') {
    const card = await buscarCard(Number(r[1]), u);
    const cfg = await lerConfigZapsign();
    return [200, { contratos: await contratosDoCard(card.id), zapsign: { pronto: apresentarConfig(cfg, '', { podeVerEndereco: false }).pronto, modo: cfg.modo } }];
  }
  if ((r = caminho.match(/^\/api\/cards\/(\d+)\/contrato$/)) && m === 'POST') {
    const { contrato, simulado } = await gerarContrato(Number(r[1]), { usuario: u, req });
    return [201, { contrato, simulado }];
  }
  if ((r = caminho.match(/^\/api\/cards\/(\d+)\/contrato\/simular$/)) && m === 'POST') {
    const card = await buscarCard(Number(r[1]), u);
    const acao = corpo.acao === 'recusar' ? 'recusar' : 'assinar';
    return [200, await simularSituacao(u.conta_id, card.id, acao, { usuario: u, req })];
  }

  // ---------- conversa dentro do cartão ----------
  if ((r = caminho.match(/^\/api\/cards\/(\d+)\/conversa$/)) && m === 'GET') {
    const card = await buscarCard(Number(r[1]), u);
    const conv = await conversaDoCartao(card, u);
    if (!conv) return [200, { conversa: null, mensagens: [] }];
    // ?mensagem=ID: o trecho em volta dela (a origem de um fato do relato pode ser antiga); senão, as 200 mais recentes
    const alvo = Number(new URL(req.url, 'http://x').searchParams.get('mensagem')) || null;
    const marco = alvo ? await linha(`SELECT criado_em, id, (SELECT count(*) FROM wa_mensagens d WHERE d.conversa_id = m.conversa_id AND (d.criado_em, d.id) > (m.criado_em, m.id))::int AS depois
      FROM wa_mensagens m WHERE id = $1 AND conversa_id = $2`, [alvo, conv.id]) : null;
    const pular = marco ? Math.max(0, marco.depois - 100) : 0;
    const msgs = await linhas(`SELECT w.*, us.nome AS usuario_nome, ${MIDIA_DA_MENSAGEM} FROM (SELECT * FROM wa_mensagens WHERE conversa_id = $1 ORDER BY criado_em DESC, id DESC LIMIT 200 OFFSET $2) w
      LEFT JOIN usuarios us ON us.id = w.usuario_id LEFT JOIN wa_midias md ON md.id = w.midia_id ORDER BY w.criado_em, w.id`, [conv.id, pular]);
    const numero = conv.numero_id ? await linha('SELECT id, nome, funcao, provedor FROM wa_numeros WHERE id = $1', [conv.numero_id]) : null;
    return [200, { conversa: { id: conv.id, nome: conv.nome, numero: conv.numero, numero_wa: numero, nao_lidas: conv.nao_lidas }, mensagens: msgs.map((x) => apresentarMensagem(x, u)), trecho_antigo: pular > 0 }];
  }
  if ((r = caminho.match(/^\/api\/cards\/(\d+)\/conversa\/mensagens$/)) && m === 'POST') {
    const card = await buscarCard(Number(r[1]), u);
    const conv = await conversaDoCartao(card, u);
    if (!conv) falha(404, 'Este cartão não tem conversa de WhatsApp.');
    if (comCargo(u) && !pode(u.cargo.permissoes, 'whatsapp', 'criar')) falha(403, 'Seu cargo não permite responder no WhatsApp.');
    const t = texto(corpo.texto, { campo: 'a mensagem', max: 4000, obrigatorio: true });
    const { respostaDaEquipe, avisoDeFalha } = await import('./atendimento.js');
    const msg = await respostaDaEquipe(u.conta_id, conv.id, t, u.id);
    if (msg.erro) falha(409, avisoDeFalha(msg.erro), { mensagem: msg });
    // número pessoal: a trilha não liga a mensagem ao cartão, que tem o nome do contato
    await registrarAuditoria({ usuario: u, acao: 'crm.cartao.mensagem', ...(await numeroPessoal(conv.numero_id) ? { entidade: 'wa_conversa', entidadeId: conv.id }
      : { entidade: 'card', entidadeId: card.id, depois: { conversa_id: conv.id } }), req });
    return [201, { mensagem: msg }];
  }

  // ---------- "Criar cartão" / "Ver cartão" na conversa ----------
  if ((r = caminho.match(/^\/api\/whatsapp\/inbox\/(\d+)\/card$/)) && m === 'GET') {
    const conv = await linha('SELECT id, lead_id, numero_id FROM wa_conversas WHERE id = $1', [Number(r[1])]);
    if (!conv) falha(404, 'Conversa não encontrada.');
    const cards = await linhas(`SELECT c.id, c.titulo, c.fluxo_id, f.nome AS fluxo_nome, fa.nome AS fase_nome, f.config AS fluxo_config
      FROM cards c JOIN fluxos f ON f.id = c.fluxo_id JOIN fluxo_fases fa ON fa.id = c.fase_id
      WHERE NOT c.arquivado AND (c.conversa_id = $1 OR ($2::int IS NOT NULL AND c.lead_id = $2)) ORDER BY c.id DESC LIMIT 5`, [conv.id, conv.lead_id]);
    const pessoal = await numeroPessoal(conv.numero_id);
    if (pessoal) await exigirPessoaDoNumero(conv, u.id);
    return [200, { cards: cards.filter((c) => podeVerFluxo(u, c.fluxo_config)).map(({ fluxo_config: _c, ...c }) => c), pessoal: !!pessoal,
      sugestao: await sugestaoDoCartao(u, conv, await lerConfigCrm()), pode_responsavel: podeEscolherResponsavel(u), so_primeira_fase: !ehAdvogado(u),
      pode_analisar: ehAdvogado(u) && (await agentesDeRelato()).length > 0, audios: pessoal ? await audiosParaTranscrever(conv.id) : null }];
  }
  if ((r = caminho.match(/^\/api\/whatsapp\/inbox\/(\d+)\/card$/)) && m === 'POST') {
    const conv = await linha('SELECT * FROM wa_conversas WHERE id = $1', [Number(r[1])]);
    if (!conv) falha(404, 'Conversa não encontrada.');
    const pessoal = await numeroPessoal(conv.numero_id);
    if (pessoal) await exigirPessoaDoNumero(conv, u.id);
    const cfg = await lerConfigCrm();
    const sugestao = await sugestaoDoCartao(u, conv, cfg);
    const fluxoId = corpo.fluxo_id ? inteiro(corpo.fluxo_id, { campo: 'o quadro' }) : sugestao?.fluxo_id;
    if (!fluxoId) falha(400, 'Escolha o quadro do cartão.');
    const fluxo = await buscarFluxo(fluxoId, u);
    if (comCargo(u) && !pode(u.cargo.permissoes, 'fluxos', 'criar')) falha(403, 'Seu cargo não permite criar cartões.');
    const fases = (await fasesDe(fluxo.id)).filter((f) => f.ativo);
    let faseId = corpo.fase_id ? inteiro(corpo.fase_id, { campo: 'a fase' }) : null;
    // mesma regra de criar cartão: quem não é advogado cria só na primeira fase
    if (faseId && faseId !== fases[0]?.id && !ehAdvogado(u)) falha(403, 'Seu acesso cria cartões só na primeira fase.');
    // sem fase no pedido: a sugerida para este quadro (para quem não é advogado, fica a primeira)
    if (!faseId && ehAdvogado(u) && fluxoId === sugestao?.fluxo_id) faseId = sugestao.fase_id;
    let responsavelId = u.id;
    if (corpo.responsavel_id && Number(corpo.responsavel_id) !== u.id) {
      if (!podeEscolherResponsavel(u)) falha(403, 'Seu cargo não permite escolher outra pessoa como responsável.');
      responsavelId = await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }), u.conta_id);
    }
    const feito = await criarCartaoDoContato({ fluxoId, faseId, conversa: conv, leadId: conv.lead_id, origem: 'whatsapp', usuario: u, responsavelId });
    await registrarAuditoria({ usuario: u, acao: 'crm.cartao.criar', entidade: 'card', entidadeId: feito.id, depois: { conversa_id: conv.id, criado: feito.criado }, req });
    // áudios do número pessoal: só a pedido da própria pessoa, e uma falha aqui não desfaz o cartão
    let audios = null;
    if (pessoal && feito.criado && corpo.transcrever_audios === true) {
      try {
        audios = await transcreverDaConversa(u.conta_id, conv.id);
        if (audios.pedidos) await registrarAuditoria({ usuario: u, acao: 'crm.cartao.transcrever', entidade: 'wa_conversa', entidadeId: conv.id, depois: { audios: audios.pedidos }, req });
      } catch (e) {
        console.error('[crm] transcrição ao criar o cartão:', e.message);
        audios = { pedidos: 0, fora: 0, motivo: 'Não consegui pedir a transcrição agora. Use o botão "Tentar transcrever" em cada áudio.' };
      }
    }
    return [feito.criado ? 201 : 200, { card_id: feito.id, criado: feito.criado, audios }];
  }
  return null;
}
