// ZapSign pela API oficial (E10 do plano), no lugar do cenário do Make:
//   • o dono cadastra a chave da API, o modelo (DOCX) e como as variáveis do modelo se preenchem a partir do cartão;
//   • "Gerar contrato" (botão no cartão ou ação de automação) cria o documento a partir do modelo, guarda o link e a
//     situação nos campos do cartão e registra o contrato (tabela contratos_zapsign);
//   • o ZapSign avisa pelo endereço público /api/zapsign/webhook/<token>: assinado, recusado ou vencido. Quando é
//     "assinado" o Rito confirma a situação PERGUNTANDO ao ZapSign (o corpo recebido não é confiado), baixa o PDF
//     assinado para os documentos do cartão e dispara o gatilho "Um contrato é assinado" das automações.
//
// Modos: simulado (nada sai do servidor; serve para testar o fluxo inteiro), sandbox (ambiente de testes do ZapSign,
// sem validade jurídica) e produção. Os endereços do ZapSign são fixos (não vêm de configuração do escritório).
// A chave fica cifrada (src/segredos.js) e nunca volta para a tela nem para o log.
import crypto from 'node:crypto';
import dns from 'node:dns';
import http from 'node:http';
import https from 'node:https';
import fs from 'node:fs/promises';
import path from 'node:path';
import { banco, comConta, linha, linhas, query, transacao } from './db.js';
import { falha, opcao, texto as lerTexto } from './http.js';
import { cifrar, decifrar, CONTEXTO, podeGuardarSegredos } from './segredos.js';
import { ipInterno, validarUrl } from './webhooks.js';
import { buscarCard } from './rotas-fluxos.js';
import { ambiente, aoAssinarContrato, gravarCamposDoSistema, lerCard } from './automacoes.js';
import { preencher } from './automacoes-regras.js';
import { pastaDocs } from './rotas-documentos.js';
import { registrarAuditoria } from './auditoria.js';
import { registrarLog } from './integracao-log.js';

export const MODOS = ['simulado', 'sandbox', 'producao'];
const BASES = { sandbox: 'https://sandbox.api.zapsign.com.br/api/v1', producao: 'https://api.zapsign.com.br/api/v1' };
// só para testes automáticos: aponta o "ZapSign" para um servidor falso (nunca em produção)
const baseDe = (modo) => (process.env.NODE_ENV !== 'production' && process.env.ZAPSIGN_URL_TESTE) || BASES[modo];
export const CHAVES_CAMPOS = ['status', 'link', 'documento', 'assinado', 'telefone', 'email'];
export const PADRAO_CAMPOS = { status_enviado: 'Link enviado', status_assinado: 'Contrato assinado' };
const MAX_PDF = 20 * 1024 * 1024;

// ---------- configuração ----------
export async function lerConfigZapsign() {
  return (await linha('SELECT * FROM zapsign_config')) || { modo: 'simulado', token_cifrado: null, token_fim: null, modelo_id: null, variaveis: [], campos: {}, webhook_token: null };
}
const tokenDaApi = (contaId, cfg) => (cfg.token_cifrado ? decifrar(cfg.token_cifrado, CONTEXTO.zapsign(contaId)) : null);

/** Grava a configuração (só o dono). O token novo só entra se vier preenchido; o webhook nasce na primeira vez. */
export async function salvarConfigZapsign(contaId, corpo) {
  const atual = await lerConfigZapsign();
  const modo = corpo.modo === undefined ? atual.modo : opcao(corpo.modo, MODOS, { campo: 'o modo' });
  let tokenCifrado = atual.token_cifrado;
  let tokenFim = atual.token_fim;
  const novoToken = corpo.token === undefined ? '' : String(corpo.token || '').trim();
  if (novoToken) {
    if (novoToken.length < 10 || novoToken.length > 200 || /\s/.test(novoToken)) falha(400, 'A chave da API do ZapSign parece errada (sem espaços, de 10 a 200 caracteres).');
    if (!podeGuardarSegredos()) falha(409, 'Defina RITO_CHAVE_SEGREDOS no servidor antes de guardar a chave do ZapSign.');
    tokenCifrado = cifrar(novoToken, CONTEXTO.zapsign(contaId));
    tokenFim = novoToken.slice(-4);
  }
  if (corpo.apagar_token === true) { tokenCifrado = null; tokenFim = null; }
  const modeloId = corpo.modelo_id === undefined ? atual.modelo_id : (lerTexto(corpo.modelo_id, { campo: 'o código do modelo', max: 100 }) || null);
  let variaveis = atual.variaveis;
  if (corpo.variaveis !== undefined) {
    if (!Array.isArray(corpo.variaveis) || corpo.variaveis.length > 40) falha(400, 'As variáveis do modelo são uma lista de até 40 itens.');
    variaveis = corpo.variaveis.map((v) => ({
      de: lerTexto(v?.de, { campo: 'o nome da variável do modelo', max: 100, obrigatorio: true }),
      valor: lerTexto(v?.valor, { campo: 'o valor da variável', max: 300 }) || '',
    }));
  }
  let campos = atual.campos || {};
  if (corpo.campos !== undefined) {
    campos = {};
    for (const k of [...CHAVES_CAMPOS, 'status_enviado', 'status_assinado']) {
      const v = corpo.campos?.[k];
      if (v === undefined || v === null || v === '') continue;
      campos[k] = lerTexto(v, { campo: `o campo "${k}"`, max: 100 });
    }
  }
  const webhookToken = atual.webhook_token || `zap_${crypto.randomBytes(32).toString('base64url')}`;
  await transacao(async () => {
    await query(`INSERT INTO zapsign_config (modo, token_cifrado, token_fim, modelo_id, variaveis, campos, webhook_token, atualizado_em)
      VALUES ($1, $2, $3, $4, $5, $6, $7, now())
      ON CONFLICT (conta_id) DO UPDATE SET modo = $1, token_cifrado = $2, token_fim = $3, modelo_id = $4, variaveis = $5, campos = $6,
        webhook_token = $7, atualizado_em = now()`,
    [modo, tokenCifrado, tokenFim, modeloId, JSON.stringify(variaveis), JSON.stringify(campos), webhookToken]);
    await query(`INSERT INTO zapsign_entradas (token_hash, conta_id) VALUES ($1, $2) ON CONFLICT (conta_id) DO UPDATE SET token_hash = $1`, [hashDoWebhook(webhookToken), contaId]);
  });
}

/** Troca o endereço de entrada (se o antigo vazou). */
export async function novoWebhookZapsign(contaId) {
  const token = `zap_${crypto.randomBytes(32).toString('base64url')}`;
  await transacao(async () => {
    await query('UPDATE zapsign_config SET webhook_token = $1 WHERE conta_id = conta_atual()', [token]);
    await query('UPDATE zapsign_entradas SET token_hash = $1 WHERE conta_id = $2', [hashDoWebhook(token), contaId]);
  });
  return token;
}

export const hashDoWebhook = (token) => crypto.createHash('sha256').update(token).digest('hex');

/** O que a tela vê: nunca a chave (só os 4 últimos caracteres). */
export function apresentarConfig(cfg, urlBase, { podeVerEndereco }) {
  return {
    modo: cfg.modo, modelo_id: cfg.modelo_id, variaveis: cfg.variaveis, campos: { ...PADRAO_CAMPOS, ...cfg.campos },
    token: cfg.token_cifrado ? { definido: true, fim: cfg.token_fim || '' } : { definido: false },
    webhook: podeVerEndereco && cfg.webhook_token ? `${urlBase}/api/zapsign/webhook/${cfg.webhook_token}` : null,
    pronto: !!cfg.modelo_id && (cfg.modo === 'simulado' || !!cfg.token_cifrado),
  };
}

// ---------- conversa com o ZapSign ----------
// Cada falha com o ZapSign vai para o registro da tela Integrações, com a dica de como resolver (sem chave nem conteúdo do contrato).
async function chamar(contaId, cfg, metodo, caminho, corpo) {
  try { return await chamarSemRegistro(contaId, cfg, metodo, caminho, corpo); } catch (e) {
    const m = String(e.message || e);
    const dica = /recusou a chave/.test(m) ? 'Em Integrações › CRM e contratos, cole de novo a chave da API e confira se o modo (teste ou produção) é o mesmo da conta no ZapSign.'
      : /Não consegui falar/.test(m) ? 'Confira a internet do servidor e tente de novo em alguns minutos.'
        : /Cadastre a chave/.test(m) ? 'Cadastre a chave da API em Integrações › CRM e contratos.'
          : 'Confira o modelo do contrato e as variáveis em Integrações › CRM e contratos. Se repetir, peça ajuda com esta mensagem.';
    await registrarLog({ integracao: 'zapsign', nivel: 'erro', etapa: `Falar com o ZapSign (${metodo} ${String(caminho).replace(/[0-9a-f-]{12,}/gi, '…').slice(0, 40)})`, mensagem: m, dica, detalhe: { modo: cfg.modo, status: e.status || 0 } });
    throw e;
  }
}
async function chamarSemRegistro(contaId, cfg, metodo, caminho, corpo) {
  const base = baseDe(cfg.modo);
  const chave = tokenDaApi(contaId, cfg);
  if (!base || !chave) falha(409, 'Cadastre a chave da API do ZapSign em Integrações › CRM e contratos.');
  let r;
  try {
    r = await fetch(`${base}${caminho}`, {
      method: metodo, redirect: 'manual', signal: AbortSignal.timeout(20000),
      headers: { Authorization: `Bearer ${chave}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: corpo === undefined ? undefined : JSON.stringify(corpo),
    });
  } catch (e) {
    falha(502, `Não consegui falar com o ZapSign (${String(e.message || e).slice(0, 120)}). Tente de novo em instantes.`);
  }
  const bruto = (await r.text()).slice(0, 2 * 1024 * 1024);
  let json = null;
  try { json = JSON.parse(bruto); } catch { /* resposta que não é JSON */ }
  if (r.status === 401 || r.status === 403) falha(502, 'O ZapSign recusou a chave da API. Confira a chave e se o modo (teste ou produção) é o mesmo da conta.');
  if (!r.ok) falha(502, `O ZapSign não aceitou o pedido (${r.status}): ${String(json?.detail || json?.error || json?.message || bruto).slice(0, 200)}`);
  return json;
}

/** Lista os modelos da conta (ajuda a achar o código; também serve de "testar conexão"). */
export async function listarModelos(contaId, cfg) {
  if (cfg.modo === 'simulado') return [{ token: 'modelo-simulado', nome: 'Modelo simulado (nada sai do servidor)' }];
  const r = await chamar(contaId, cfg, 'GET', '/templates/');
  const lista = Array.isArray(r) ? r : r?.results || [];
  return lista.slice(0, 100).map((t) => ({ token: String(t.token || ''), nome: String(t.name || t.nome || '').slice(0, 150) }));
}

const soDigitos = (t) => String(t || '').replace(/\D/g, '');
function telefoneParaApi(valor) {
  let d = soDigitos(valor);
  if (!d) return null;
  let pais = '55';
  if (d.startsWith('55') && (d.length === 12 || d.length === 13)) d = d.slice(2);
  else if (d.length > 11) { pais = d.slice(0, d.length - 11); d = d.slice(-11); }
  return d.length >= 10 ? { pais, numero: d } : null;
}

// ---------- gerar contrato ----------
/**
 * Cria o contrato do cartão. usuario: quem pediu (nulo = automação). Devolve { contrato, simulado }.
 * Não gera outro enquanto houver um aguardando assinatura ou já assinado: o cliente não recebe dois links.
 */
export async function gerarContrato(cardId, { usuario = null, req = null, contaId = null } = {}) {
  const cfg = await lerConfigZapsign();
  if (!cfg.modelo_id) falha(409, 'Cadastre o modelo do contrato em Integrações › CRM e contratos.');
  const simulado = cfg.modo === 'simulado';
  if (!simulado && !cfg.token_cifrado) falha(409, 'Cadastre a chave da API do ZapSign em Integrações › CRM e contratos.');
  const conta = contaId || usuario?.conta_id || (await linha('SELECT conta_atual() AS id')).id;
  const card = usuario ? await buscarCard(cardId, usuario) : await lerCard(cardId);
  if (!card) falha(404, 'Cartão não encontrado.');
  if (card.arquivado) falha(409, 'Este cartão está arquivado.');
  const aberto = await linha(`SELECT situacao FROM contratos_zapsign WHERE card_id = $1 AND situacao IN ('enviado', 'assinado') ORDER BY id DESC LIMIT 1`, [cardId]);
  if (aberto) falha(409, aberto.situacao === 'assinado' ? 'O contrato deste cartão já foi assinado.' : 'Este cartão já tem um contrato aguardando assinatura.');

  const nomeCampo = { ...PADRAO_CAMPOS, ...cfg.campos };
  const amb = await ambiente({}, await lerCard(cardId));
  const data = (cfg.variaveis || []).map((v) => ({ de: v.de, para: preencher(v.valor, amb.resolver).trim().slice(0, 300) }));
  const nome = String(card.cliente_nome || card.titulo || '').trim().slice(0, 200) || 'Contratante';
  const tel = telefoneParaApi(nomeCampo.telefone ? card.valores?.[nomeCampo.telefone] : null);
  const email = nomeCampo.email ? String(card.valores?.[nomeCampo.email] || '').trim() : '';

  let docToken; let link; let signatario;
  if (simulado) {
    docToken = `sim_${crypto.randomBytes(12).toString('hex')}`;
    signatario = `sim_${crypto.randomBytes(8).toString('hex')}`;
    link = `https://simulado.exemplo.test/zapsign/${signatario}`;
  } else {
    const r = await chamar(conta, cfg, 'POST', '/models/create-doc/', {
      template_id: cfg.modelo_id, signer_name: nome, data, lang: 'pt-br',
      // quem envia o link é o Rito (automação no WhatsApp do escritório), não o ZapSign
      send_automatic_email: false, send_automatic_whatsapp: false, external_id: `rito-${conta}-${cardId}`,
      ...(tel ? { signer_phone_country: tel.pais, signer_phone_number: tel.numero } : {}),
      ...(email ? { signer_email: email } : {}),
    });
    docToken = String(r?.token || '');
    const s = r?.signers?.[0];
    signatario = s?.token ? String(s.token) : null;
    link = s?.sign_url || (signatario ? `https://app.zapsign.com.br/verificar/${signatario}` : null);
    if (!docToken || !link) falha(502, 'O ZapSign respondeu sem o código do documento ou sem o link de assinatura.');
  }
  const contrato = await linha(`INSERT INTO contratos_zapsign (card_id, doc_token, signatario, link, situacao, simulado, criado_por)
    VALUES ($1, $2, $3, $4, 'enviado', $5, $6) RETURNING id, card_id, situacao, simulado, criado_em`, [cardId, docToken, signatario, link, simulado, usuario?.id ?? null]);
  await gravarCamposDoSistema(cardId, {
    [nomeCampo.status]: nomeCampo.status_enviado, [nomeCampo.link]: link, [nomeCampo.documento]: docToken,
  });
  await registrarLog({ integracao: 'zapsign', nivel: 'info', etapa: 'Gerar contrato', mensagem: `Contrato gerado${simulado ? ' (simulado)' : ''} para o cartão ${cardId}.`, detalhe: { card_id: cardId, simulado }, usuarioId: usuario?.id ?? null });
  await registrarAuditoria({ usuario: usuario || { id: null, nome: 'Automação' }, acao: 'zapsign.contrato.gerar', entidade: 'card', entidadeId: cardId,
    depois: { contrato_id: contrato.id, simulado }, req });
  return { contrato, simulado };
}

/** Contratos do cartão, sem o link de assinatura (ele só vai para quem assina, pelo campo do cartão). */
export const contratosDoCard = (cardId) => linhas(`SELECT id, situacao, simulado, documento_id, criado_em, atualizado_em FROM contratos_zapsign WHERE card_id = $1 ORDER BY id DESC`, [cardId]);

// ---------- o que acontece depois (webhook) ----------
const baixarPdf = (url) => new Promise((ok, erro) => {
  const u = new URL(validarUrl(url));
  const permitir = process.env.WEBHOOK_PERMITIR_LOCAL === '1';
  const mod = u.protocol === 'https:' ? https : http;
  const req = mod.get(u, { timeout: 20000, headers: { 'User-Agent': 'Rito-ZapSign/1' }, lookup: (host, opts, cb) => dns.lookup(host, { ...opts, all: true }, (e, lista) => {
    if (e) return cb(e);
    if (!permitir && lista.some((a) => ipInterno(a.address))) return cb(new Error('Endereço interno não é permitido.'));
    return opts.all ? cb(null, lista) : cb(null, lista[0].address, lista[0].family);
  }) }, (res) => {
    if (res.statusCode !== 200) { res.resume(); return erro(new Error(`O ZapSign respondeu ${res.statusCode} ao baixar o PDF.`)); }
    const partes = []; let total = 0;
    res.on('data', (p) => { total += p.length; if (total > MAX_PDF) { req.destroy(new Error('PDF grande demais.')); } else partes.push(p); });
    res.on('end', () => ok(Buffer.concat(partes)));
    res.on('error', erro);
  });
  req.on('timeout', () => req.destroy(new Error('Sem resposta ao baixar o PDF.')));
  req.on('error', erro);
});

// PDF mínimo e válido para o modo simulado (não é contrato de verdade)
const pdfSimulado = () => Buffer.from(`%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 200 100]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n`);

async function guardarPdf(contaId, card, buf) {
  const dir = path.join(pastaDocs(), `conta-${contaId}`);
  await fs.mkdir(dir, { recursive: true });
  const rel = path.join(`conta-${contaId}`, `${crypto.randomUUID()}.bin`);
  await fs.writeFile(path.join(pastaDocs(), rel), buf, { mode: 0o600 });
  const doc = await linha(`INSERT INTO documentos_arquivos (cliente_id, processo_id, titulo, nome_arquivo, mime, tamanho_bytes, sha256, caminho_disco, assinado, observacoes, card_id)
    VALUES ($1, $2, $3, $4, 'application/pdf', $5, $6, $7, true, $8, $9) RETURNING id`,
  [card.cliente_id, card.processo_id, 'Contrato assinado (ZapSign)', 'contrato-assinado.pdf', buf.length, crypto.createHash('sha256').update(buf).digest('hex'), rel,
    'Baixado do ZapSign quando o contrato foi assinado.', card.id]);
  await query(`INSERT INTO card_eventos (card_id, tipo, para, dados) VALUES ($1, 'arquivo', $2, $3)`, [card.id, 'Contrato assinado (ZapSign)', JSON.stringify({ documento_id: doc.id })]);
  return doc.id;
}

async function avisarNoCartao(cardId, texto) {
  const c = await linha('INSERT INTO card_comentarios (card_id, texto) VALUES ($1, $2) RETURNING id', [cardId, texto]);
  await query(`INSERT INTO card_eventos (card_id, tipo, dados) VALUES ($1, 'comentario', $2)`, [cardId, JSON.stringify({ comentario_id: c.id })]);
}

/** Aplica a situação de um contrato (idempotente: assinado duas vezes não repete nada). */
export async function aplicarSituacao(contaId, contrato, situacao, { pdfUrl = null } = {}) {
  if (contrato.situacao === 'assinado' || contrato.situacao === situacao) return { mudou: false };
  const cfg = await lerConfigZapsign();
  const nomeCampo = { ...PADRAO_CAMPOS, ...cfg.campos };
  const card = await lerCard(contrato.card_id);
  if (!card) return { mudou: false };
  if (situacao !== 'assinado') {
    await query('UPDATE contratos_zapsign SET situacao = $2, atualizado_em = now() WHERE id = $1', [contrato.id, situacao]);
    await avisarNoCartao(card.id, situacao === 'recusado' ? 'O contrato foi recusado por quem ia assinar (ZapSign).' : 'O prazo do contrato venceu sem assinatura (ZapSign).');
    return { mudou: true };
  }
  let buf = null;
  try { buf = contrato.simulado ? pdfSimulado() : (pdfUrl ? await baixarPdf(pdfUrl) : null); } catch (e) { console.error('[zapsign] PDF assinado não baixou:', e.message); }
  const documentoId = buf ? await guardarPdf(contaId, card, buf) : null;
  await query(`UPDATE contratos_zapsign SET situacao = 'assinado', documento_id = $2, atualizado_em = now() WHERE id = $1`, [contrato.id, documentoId]);
  if (!buf) await avisarNoCartao(card.id, 'Contrato assinado. O PDF assinado não pôde ser baixado agora: baixe pelo ZapSign.');
  const base = (process.env.RITO_URL_PUBLICA || '').replace(/\/+$/, '');
  await gravarCamposDoSistema(card.id, {
    [nomeCampo.status]: nomeCampo.status_assinado,
    ...(documentoId && base && nomeCampo.assinado ? { [nomeCampo.assinado]: `${base}/api/documentos/${documentoId}/download` } : {}),
  });
  await aoAssinarContrato({ cardId: card.id });
  return { mudou: true, documento_id: documentoId };
}

// anti-abuso do endereço público: no máximo 60 chamadas por minuto por escritório
const usos = new Map();
function contar(chave) {
  const agora = Date.now();
  const u = usos.get(chave);
  if (!u || agora - u.inicio >= 60000) { if (usos.size > 2000) usos.clear(); usos.set(chave, { inicio: agora, n: 1 }); } else if (++u.n > 60) falha(429, 'Muitos avisos seguidos. Aguarde um minuto.');
}

/** Confere o token do endereço (só o hash fica no banco) ANTES de ler o que foi enviado. */
export async function acharWebhookZapsign(token) {
  if (!/^zap_[A-Za-z0-9_-]{30,80}$/.test(token)) falha(404, 'Endereço não encontrado.');
  const hash = hashDoWebhook(token);
  const rota = (await banco().query(`SELECT e.conta_id FROM zapsign_entradas e JOIN contas c ON c.id = e.conta_id WHERE e.token_hash = $1 AND c.ativo`, [hash])).rows[0];
  if (!rota) falha(404, 'Endereço não encontrado.');
  contar(hash);
  return rota;
}

const EVENTOS_CONHECIDOS = ['doc_signed', 'doc_refused', 'doc_expired'];
const MAX_DESCONHECIDOS_POR_HORA = 5;

/**
 * Anota no Registro de Integrações o que o Rito decidiu com um aviso do ZapSign. Só entram o tipo do evento e um código
 * da decisão (nunca o código do documento, o endereço do aviso, chaves nem conteúdo). Avisos de documentos que não são
 * nossos entram no máximo 5 por hora, para ninguém conseguir lotar o registro.
 */
async function anotarAviso(evento, decisao, mensagem, { nivel = 'info', dica = null, cardId = null } = {}) {
  if (decisao === 'desconhecido') {
    const n = (await linha(`SELECT count(*)::int AS n FROM integracao_logs WHERE integracao = 'zapsign' AND etapa = 'Aviso do ZapSign'
      AND detalhe->>'decisao' = 'desconhecido' AND criado_em > now() - interval '1 hour'`))?.n ?? 0;
    if (n >= MAX_DESCONHECIDOS_POR_HORA) return;
  }
  const tipo = EVENTOS_CONHECIDOS.includes(evento) ? evento : 'outro';
  const detalhe = { evento: tipo, decisao };
  if (cardId) detalhe.card_id = cardId;
  await registrarLog({ integracao: 'zapsign', nivel, etapa: 'Aviso do ZapSign', mensagem, dica, detalhe });
}

const SITUACAO_EM_PALAVRAS = { assinado: 'assinado', recusado: 'recusado', expirado: 'vencido' };

/** POST /api/zapsign/webhook/<token> (sem login). Só o código do documento é lido do corpo; "assinado" é confirmado no ZapSign. */
export async function receberWebhookZapsign(rota, corpo) {
  return comConta(rota.conta_id, async () => {
    const docToken = String(corpo?.token || '').slice(0, 120);
    const evento = String(corpo?.event_type || '').slice(0, 40);
    const contrato = docToken ? await linha('SELECT * FROM contratos_zapsign WHERE doc_token = $1', [docToken]) : null;
    if (!contrato) {
      // documento que não é nosso: nada a fazer (e nada a revelar)
      await anotarAviso(evento, 'desconhecido', 'Chegou um aviso do ZapSign sobre um documento que não é deste escritório. Nada foi alterado.');
      return [200, { ok: true }];
    }
    const cardId = contrato.card_id ?? null;
    const atualizou = (s) => anotarAviso(evento, s, `Aviso do ZapSign (${evento}): o contrato do cartão foi marcado como ${SITUACAO_EM_PALAVRAS[s]}.`, { cardId });
    if (contrato.simulado) {
      // contrato simulado: só vale se o modo ainda é simulado (ninguém consegue "assinar" um contrato real por aqui)
      if ((await lerConfigZapsign()).modo !== 'simulado') {
        await anotarAviso(evento, 'ignorado_modo', 'Aviso ignorado: o contrato é de teste (simulado), mas o ZapSign já não está em modo simulado.', { nivel: 'aviso', cardId });
        return [200, { ok: true }];
      }
      const s = evento === 'doc_signed' ? 'assinado' : evento === 'doc_refused' ? 'recusado' : evento === 'doc_expired' ? 'expirado' : null;
      if (s) { await aplicarSituacao(rota.conta_id, contrato, s); await atualizou(s); }
      else await anotarAviso(evento, 'ignorado_evento', 'Aviso ignorado: este tipo de evento do ZapSign não interessa ao Rito.', { cardId });
      return [200, { ok: true }];
    }
    if (evento === 'doc_refused' || evento === 'doc_expired') {
      const s = evento === 'doc_refused' ? 'recusado' : 'expirado';
      await aplicarSituacao(rota.conta_id, contrato, s);
      await atualizou(s);
      return [200, { ok: true }];
    }
    if (evento !== 'doc_signed') {
      await anotarAviso(evento, 'ignorado_evento', 'Aviso ignorado: este tipo de evento do ZapSign não interessa ao Rito.', { cardId });
      return [200, { ok: true }];
    }
    // confirma no ZapSign: o documento só vale como assinado se ELE disser que todos assinaram
    let doc;
    try {
      doc = await chamar(rota.conta_id, await lerConfigZapsign(), 'GET', `/docs/${encodeURIComponent(docToken)}/`);
    } catch (e) {
      await anotarAviso(evento, 'erro', 'O ZapSign avisou que o contrato foi assinado, mas o Rito não conseguiu confirmar com o ZapSign. O cartão não foi alterado.',
        { nivel: 'erro', dica: 'Confira a chave do ZapSign em Integrações. Se o contrato foi mesmo assinado, o ZapSign pode reenviar o aviso.', cardId });
      throw e;
    }
    if (doc?.status !== 'signed') {
      await anotarAviso(evento, 'aguardando', 'O ZapSign avisou de uma assinatura, mas ainda não confirma que todos assinaram. O cartão continua aguardando.', { cardId });
      return [200, { ok: true, aguardando: true }];
    }
    await aplicarSituacao(rota.conta_id, contrato, 'assinado', { pdfUrl: doc.signed_file || null });
    await atualizou('assinado');
    return [200, { ok: true }];
  });
}

/** Só no modo simulado: faz de conta que o cliente assinou (ou recusou), para testar o caminho inteiro. */
export async function simularSituacao(contaId, cardId, acao, { usuario, req }) {
  const cfg = await lerConfigZapsign();
  if (cfg.modo !== 'simulado') falha(409, 'Só dá para simular com o ZapSign em modo simulado.');
  const contrato = await linha(`SELECT * FROM contratos_zapsign WHERE card_id = $1 AND simulado AND situacao = 'enviado' ORDER BY id DESC LIMIT 1`, [cardId]);
  if (!contrato) falha(409, 'Este cartão não tem contrato simulado aguardando assinatura.');
  const r = await aplicarSituacao(contaId, contrato, acao === 'recusar' ? 'recusado' : 'assinado');
  await registrarAuditoria({ usuario, acao: 'zapsign.contrato.simular', entidade: 'card', entidadeId: cardId, depois: { acao }, req });
  return r;
}
