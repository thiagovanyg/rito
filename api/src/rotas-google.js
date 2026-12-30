// Rotas do Google Drive / Google Agenda e da tela Integrações (E13 do plano).
//   /api/google                       configuração e situação (SÓ o dono: credenciais, conexão, agenda, opções)
//   /api/google/cliente | modo | opcoes | conectar | retorno | desconectar | agendas | agenda | agenda/enviar-agora
//   /api/drive/pastas                 pasta de um cliente/caso/processo/cartão · criar/refazer
//   /api/drive/fila                   documentos recebidos esperando o envio (confirmar em lote, descartar)
//   /api/drive/cartoes/:id/enviar     manda os arquivos anexados do cartão para o Drive
//   /api/drive/estado                 o Drive está ligado? simulado? o que a pessoa pode fazer (botões do painel)
//   /api/drive/documentos/enviar      botão "Enviar ao Drive": de 1 a 20 documentos, resultado por item
//   /api/integracao-status | /api/integracao-logs      tela Integrações (SÓ o dono)
// Quem pode o quê é decidido aqui, não no menu: credenciais e conexão só o dono; fila do Drive: dono, advogado, assistente e secretaria
// (estagiário não); token de API nunca administra o Google (server.js).
import { ctx, linha, linhas } from './db.js';
import { falha, inteiro, texto } from './http.js';
import { exigirDono, ehJuridico } from './auth.js';
import { negarAcessoAoDocumento } from './rotas-documentos.js';
import { podeVerFluxo } from './fluxos.js';
import {
  agendasDoGoogle, apresentar, concluirConexao, desconectar, descartarDaFila, enviarArquivosDoCartao, enviarDaFila, enviarDocumento, estaConectado, escolherAgenda, estadoDoGoogle, garantirPasta,
  iniciarConexao, lerConfigGoogle, listarFila, mudarModo, pastaDe, pastaExistente, salvarCliente, salvarOpcoes, sincronizarAgenda, TIPOS_DOCUMENTO,
} from './google.js';
import { INTEGRACOES, listarLogs, resumoPorIntegracao } from './integracao-log.js';
import { lerConfigZapsign } from './zapsign.js';
import { listarProvedores } from './ia-provedores.js';
import { comConexaoPrincipal } from './wa-numeros.js';

const PAPEIS_DA_FILA = ['dono', 'advogado', 'assistente', 'secretaria'];
function exigirFila(u) {
  if (!PAPEIS_DA_FILA.includes(u.papel)) falha(403, 'Seu acesso não inclui os documentos que vão para o Drive.');
}

/** Cartão visível para quem pede (o mesmo critério dos quadros); o resto da fila some para essa pessoa. */
async function itensVisiveis(u, itens) {
  const ids = [...new Set(itens.map((i) => i.card_id).filter(Boolean))];
  if (!ids.length) return itens;
  const fluxos = new Map((await linhas('SELECT c.id, f.config FROM cards c JOIN fluxos f ON f.id = c.fluxo_id WHERE c.id = ANY($1::int[])', [ids])).map((c) => [c.id, c.config]));
  return itens.filter((i) => !i.card_id || (fluxos.has(i.card_id) && podeVerFluxo(u, fluxos.get(i.card_id))));
}

const ROTULO_FUNCAO = { geral: 'Geral', pessoal: 'Pessoal', campanhas: 'Campanhas (SDR)', posvenda: 'Pós-venda' };

export async function rotasGoogle(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;

  // ---------- Google (só o dono) ----------
  if (caminho === '/api/google' && m === 'GET') {
    exigirDono(u);
    return [200, { google: await apresentar(await lerConfigGoogle(), { req, dono: true }), tipos: TIPOS_DOCUMENTO }];
  }
  if (caminho === '/api/google/cliente' && m === 'PUT') {
    exigirDono(u);
    await salvarCliente(u, corpo, req);
    return [200, { google: await apresentar(await lerConfigGoogle(), { req, dono: true }) }];
  }
  if (caminho === '/api/google/modo' && m === 'PUT') {
    exigirDono(u);
    await mudarModo(u, corpo.modo, req);
    return [200, { google: await apresentar(await lerConfigGoogle(), { req, dono: true }) }];
  }
  if (caminho === '/api/google/opcoes' && m === 'PUT') {
    exigirDono(u);
    await salvarOpcoes(u, corpo, req);
    return [200, { google: await apresentar(await lerConfigGoogle(), { req, dono: true }) }];
  }
  if (caminho === '/api/google/conectar' && m === 'POST') {
    exigirDono(u);
    return [200, await iniciarConexao(u, req)];
  }
  if (caminho === '/api/google/retorno' && m === 'GET') {
    exigirDono(u);
    try {
      await concluirConexao(u, { code: params.get('code'), state: params.get('state'), error: params.get('error') }, req);
    } catch (e) {
      if (!e.status) throw e;
      return [302, { __redirecionar: '/#integracoes?google=erro' }];
    }
    return [302, { __redirecionar: '/#integracoes?google=ok' }];
  }
  if (caminho === '/api/google/desconectar' && m === 'POST') {
    exigirDono(u);
    return [200, await desconectar(u, req)];
  }
  if (caminho === '/api/google/agendas' && m === 'GET') {
    exigirDono(u);
    return [200, { agendas: await agendasDoGoogle(u) }];
  }
  if (caminho === '/api/google/agenda' && m === 'PUT') {
    exigirDono(u);
    return [200, { agenda: await escolherAgenda(u, texto(corpo.id, { campo: 'a agenda', max: 300, obrigatorio: true }), req) }];
  }
  if (caminho === '/api/google/agenda/enviar-agora' && m === 'POST') {
    exigirDono(u);
    return [200, { resultado: await sincronizarAgenda({ usuario: u }) }];
  }

  // ---------- Drive ----------
  if (caminho === '/api/drive/estado' && m === 'GET') {
    const cfg = await lerConfigGoogle();
    // só o que o painel precisa para desenhar os botões: nada de credencial nem e-mail da conta
    return [200, { ligado: estaConectado(cfg), simulado: cfg.modo === 'simulado', pode_enviar: PAPEIS_DA_FILA.includes(u.papel), pode_processo: ehJuridico(u), tipos: TIPOS_DOCUMENTO, subpastas: cfg.subpastas }];
  }
  if (caminho === '/api/drive/pastas' && m === 'GET') {
    exigirFila(u);
    if (!params.get('entidade')) {
      // pelo cartão, cliente, caso ou processo: a pasta que o botão abriria (sem criar)
      const num = (k, rotulo) => (params.get(k) ? inteiro(params.get(k), { campo: rotulo }) : null);
      const dados = { cardId: num('card_id', 'o cartão'), clienteId: num('cliente_id', 'o cliente'), casoId: num('caso_id', 'o caso'), processoId: num('processo_id', 'o processo') };
      if (dados.cardId && !(await itensVisiveis(u, [{ card_id: dados.cardId }])).length) falha(404, 'Cartão não encontrado.');
      if (dados.processoId && !ehJuridico(u)) falha(403, 'Seu acesso não inclui processos.');
      return [200, { pasta: await pastaExistente(dados) }];
    }
    const entidade = texto(params.get('entidade'), { campo: 'o tipo', max: 20, obrigatorio: true });
    return [200, { pasta: await pastaDe(entidade, inteiro(params.get('id'), { campo: 'o código', obrigatorio: true })) }];
  }
  if (caminho === '/api/drive/pastas' && m === 'POST') {
    exigirFila(u);
    const dados = { cardId: corpo.card_id ? inteiro(corpo.card_id, { campo: 'o cartão' }) : null, clienteId: corpo.cliente_id ? inteiro(corpo.cliente_id, { campo: 'o cliente' }) : null,
      casoId: corpo.caso_id ? inteiro(corpo.caso_id, { campo: 'o caso' }) : null, processoId: corpo.processo_id ? inteiro(corpo.processo_id, { campo: 'o processo' }) : null };
    if (dados.cardId && !(await itensVisiveis(u, [{ card_id: dados.cardId }])).length) falha(404, 'Cartão não encontrado.');
    if (dados.processoId && !ehJuridico(u)) falha(403, 'Seu acesso não inclui processos.');
    return [200, { pasta: await garantirPasta(dados, { refazer: corpo.refazer === true, usuario: u, req }) }];
  }
  if (caminho === '/api/drive/documentos/enviar' && m === 'POST') {
    exigirFila(u);
    if (!Array.isArray(corpo.itens) || !corpo.itens.length || corpo.itens.length > 20) falha(400, 'Escolha de 1 a 20 documentos.');
    const lote = corpo.itens.length > 1;
    const resultado = [];
    const vistos = new Set();
    for (const it of corpo.itens) {
      const id = inteiro(it?.documento_id, { campo: 'o documento', obrigatorio: true });
      if (vistos.has(id)) continue;
      vistos.add(id);
      let alvo = null;
      try {
        const d = await linha('SELECT id, card_id, cliente_id, processo_id FROM documentos_arquivos WHERE id = $1', [id]);
        alvo = d ? { card_id: d.card_id, cliente_id: d.cliente_id, processo_id: d.processo_id } : null;
        const negado = d ? await negarAcessoAoDocumento(u, d) : { mensagem: 'Documento não encontrado.' };
        if (negado) { resultado.push({ documento_id: id, ok: false, erro: negado.mensagem }); continue; }
        const feito = await enviarDocumento(id, { usuario: u, lote, ajustes: { ...(it.tipo !== undefined ? { tipo: it.tipo } : {}), ...(it.nome_final !== undefined ? { nome_final: it.nome_final } : {}), ...(it.subpasta !== undefined ? { subpasta: it.subpasta } : {}) } });
        resultado.push({ documento_id: id, ok: true, ja_estava: feito.ja_estava, drive_link: feito.drive_link });
      } catch (e) { resultado.push({ documento_id: id, ok: false, erro: String(e.message || e).slice(0, 300), ...(e.extra?.codigo ? { codigo: e.extra.codigo, alvo } : {}) }); }
    }
    return [200, { resultado }];
  }
  if (caminho === '/api/drive/fila' && m === 'GET') {
    exigirFila(u);
    const situacao = ['abertos', 'enviado', 'todos'].includes(params.get('situacao')) ? params.get('situacao') : 'abertos';
    return [200, { itens: await itensVisiveis(u, await listarFila({ situacao })), tipos: TIPOS_DOCUMENTO, subpastas: (await lerConfigGoogle()).subpastas }];
  }
  if (caminho === '/api/drive/fila/confirmar' && m === 'POST') {
    exigirFila(u);
    if (!Array.isArray(corpo.itens) || !corpo.itens.length || corpo.itens.length > 50) falha(400, 'Escolha de 1 a 50 documentos.');
    const permitidos = new Set((await itensVisiveis(u, await listarFila({ situacao: 'abertos', limite: 500 }))).map((i) => i.id));
    const resultado = [];
    for (const it of corpo.itens) {
      const id = inteiro(it.id, { campo: 'o documento', obrigatorio: true });
      if (!permitidos.has(id)) { resultado.push({ id, ok: false, erro: 'Documento não encontrado ou já decidido.' }); continue; }
      try {
        const feito = await enviarDaFila(id, { usuario: u, ajustes: { ...(it.tipo !== undefined ? { tipo: it.tipo } : {}), ...(it.nome_final !== undefined ? { nome_final: it.nome_final } : {}), ...(it.subpasta !== undefined ? { subpasta: it.subpasta } : {}) } });
        resultado.push({ id, ok: true, drive_link: feito.drive_link });
      } catch (e) { resultado.push({ id, ok: false, erro: String(e.message || e).slice(0, 300) }); }
    }
    return [200, { resultado }];
  }
  if ((r = caminho.match(/^\/api\/drive\/fila\/(\d+)\/descartar$/)) && m === 'POST') {
    exigirFila(u);
    const id = Number(r[1]);
    if (!(await itensVisiveis(u, (await listarFila({ situacao: 'abertos', limite: 500 })).filter((i) => i.id === id))).length) falha(404, 'Documento não encontrado ou já decidido.');
    await descartarDaFila(id, u, req);
    return [200, { ok: true }];
  }
  if ((r = caminho.match(/^\/api\/drive\/cartoes\/(\d+)\/enviar$/)) && m === 'POST') {
    exigirFila(u);
    const cardId = Number(r[1]);
    if (!(await itensVisiveis(u, [{ card_id: cardId }])).length || !(await linha('SELECT 1 FROM cards WHERE id = $1', [cardId]))) falha(404, 'Cartão não encontrado.');
    return [200, { resultado: await enviarArquivosDoCartao(cardId, { usuario: u, permitir: async (doc) => !(await negarAcessoAoDocumento(u, doc)) }) }];
  }

  // ---------- Integrações (tela) ----------
  if (caminho === '/api/integracao-status' && m === 'GET') {
    exigirDono(u);
    return [200, await statusDasIntegracoes()];
  }
  if (caminho === '/api/integracao-logs' && m === 'GET') {
    exigirDono(u);
    const integracao = params.get('integracao');
    if (integracao && !Object.hasOwn(INTEGRACOES, integracao)) falha(400, 'Integração desconhecida.');
    const nivel = params.get('nivel');
    if (nivel && !['info', 'aviso', 'erro'].includes(nivel)) falha(400, 'Nível inválido.');
    return [200, { logs: await listarLogs({ integracao, nivel, limite: Number(params.get('limite')) || 100 }), integracoes: INTEGRACOES }];
  }
  return null;
}

async function statusDasIntegracoes() {
  const resumo = await resumoPorIntegracao();
  const g = await estadoDoGoogle();
  const z = await lerConfigZapsign();
  const numeros = await comConexaoPrincipal(ctx().contaId, await linhas('SELECT id, nome, principal, funcao, conectado FROM wa_numeros WHERE ativo ORDER BY principal DESC, id'));
  const ia = (await listarProvedores()).filter((p) => p.pronto || p.chave?.definida || p.chave?.definido);
  const auto = await linha(`SELECT COUNT(*) FILTER (WHERE ativa)::int AS ativas, COUNT(*)::int AS total FROM automacoes`);
  const exec = await linha(`SELECT COUNT(*) FILTER (WHERE situacao = 'erro' AND criado_em > now() - interval '24 hours')::int AS erros_24h,
    COUNT(*) FILTER (WHERE situacao = 'ok' AND criado_em > now() - interval '24 hours')::int AS ok_24h,
    COUNT(*) FILTER (WHERE situacao IN ('pendente', 'aguardando', 'rodando'))::int AS na_fila FROM automacao_execucoes`);
  const falhas = await linhas(`SELECT e.id, e.erro, e.criado_em, a.nome AS automacao, e.card_id FROM automacao_execucoes e JOIN automacoes a ON a.conta_id = e.conta_id AND a.id = e.automacao_id
    WHERE e.situacao = 'erro' ORDER BY e.id DESC LIMIT 8`);
  const fila = (nome) => resumo[nome] || { erros_24h: 0, ultimo_em: null, ultimo_nivel: null };
  const estadoGeral = (erros, ok) => (erros > 0 ? 'erro' : ok ? 'ok' : 'desligada');
  return {
    integracoes: [
      { id: 'google_drive', nome: 'Google Drive', estado: estadoGeral(fila('google_drive').erros_24h + fila('google').erros_24h, g.conectado), conectado: g.conectado, modo: g.modo, detalhe: g.conta_google || null,
        pendentes: g.fila.pendentes, com_erro: g.fila.com_erro, ...fila('google_drive') },
      { id: 'google_agenda', nome: 'Google Agenda', estado: estadoGeral(fila('google_agenda').erros_24h, g.conectado && g.agenda.n >= 0), conectado: g.conectado, modo: g.modo, enviados: g.agenda.n, ultimo_envio: g.agenda.ultimo, ...fila('google_agenda') },
      { id: 'zapsign', nome: 'ZapSign', estado: estadoGeral(fila('zapsign').erros_24h, !!z.modelo_id && (z.modo === 'simulado' || !!z.token_cifrado)), conectado: !!z.modelo_id, modo: z.modo, ...fila('zapsign') },
      { id: 'whatsapp', nome: 'WhatsApp', estado: estadoGeral(fila('whatsapp').erros_24h, numeros.some((n) => n.conectado)), conectado: numeros.some((n) => n.conectado),
        numeros: numeros.map((n) => ({ id: n.id, nome: n.nome, funcao: ROTULO_FUNCAO[n.funcao] || n.funcao, conectado: !!n.conectado })), ...fila('whatsapp') },
      { id: 'ia', nome: 'Inteligência artificial', estado: estadoGeral(fila('ia').erros_24h, ia.some((p) => p.pronto)), conectado: ia.some((p) => p.pronto),
        provedores: ia.map((p) => ({ id: p.id, nome: p.nome, pronto: p.pronto })), ...fila('ia') },
    ],
    automacoes: { ...auto, ...exec, falhas },
  };
}
