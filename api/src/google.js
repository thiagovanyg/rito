// Google Drive e Google Agenda (E13 do plano).
//
//  • Conexão por OAuth, com o escopo MÍNIMO: `drive.file` (o Rito só enxerga o que ele mesmo criou no Drive) e, para a agenda,
//    `calendar.events` + `calendar.calendarlist.readonly` (criar eventos e listar as agendas para escolher uma).
//  • O cliente OAuth (ID e segredo) e o token de renovação ficam CIFRADOS (src/segredos.js); nada no .env, nada no Git.
//    Só o dono conecta, desconecta e troca as credenciais. Desconectar apaga o token (e avisa o Google para revogá-lo).
//  • Dois modos: "simulado" (nada sai do servidor; um Google de mentirinha na memória, para testar o fluxo inteiro) e "real".
//    Os endereços do Google são fixos no código (só testes automáticos podem apontar para um servidor falso).
//  • Drive: Clientes/<cliente>/<caso ou processo>/{Documentos, Protocolo, Peças} (nomes configuráveis). Documento recebido no
//    WhatsApp cai numa FILA; uma pessoa confirma em lote (ou vai sozinho, se o dono ligar). O texto que vai para a IA (opcional,
//    só com o aceite do provedor) passa por src/sigilo.js.
//  • Agenda: Rito → Google, um sentido só. (Trazer eventos do Google para o Rito fica para uma etapa futura.)
//  • Tudo o que dá errado é anotado em integracao_logs, com a dica de como resolver.
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { linha, linhas, query } from './db.js';
import { falha } from './http.js';
import { cifrar, decifrar, CONTEXTO, podeGuardarSegredos } from './segredos.js';
import { registrarAuditoria } from './auditoria.js';
import { registrarLog } from './integracao-log.js';
import { ocultar, AVISO_MARCADORES } from './sigilo.js';

export const ESCOPOS = {
  drive: 'https://www.googleapis.com/auth/drive.file',
  agenda_eventos: 'https://www.googleapis.com/auth/calendar.events',
  agenda_lista: 'https://www.googleapis.com/auth/calendar.calendarlist.readonly',
};
const ESCOPOS_PEDIDOS = Object.values(ESCOPOS);
export const TIPOS_DOCUMENTO = ['RG', 'CPF', 'CNH', 'Comprovante de residência', 'Comprovante de renda', 'CTPS', 'Certidão', 'Procuração', 'Contrato', 'Petição', 'Outro'];
export const SUBPASTAS_PERMITIDAS = /^[\p{L}\p{N} ._()-]{1,40}$/u;

const emTeste = () => process.env.NODE_ENV !== 'production';
const urlTeste = () => (emTeste() && process.env.GOOGLE_API_TESTE ? process.env.GOOGLE_API_TESTE.replace(/\/+$/, '') : null);
const HOSTS = () => ({ api: urlTeste() || 'https://www.googleapis.com', token: urlTeste() ? `${urlTeste()}/token` : 'https://oauth2.googleapis.com/token',
  auth: 'https://accounts.google.com/o/oauth2/v2/auth', revogar: urlTeste() ? `${urlTeste()}/revoke` : 'https://oauth2.googleapis.com/revoke' });

// ---------- erros com "como resolver" ----------
export class ErroGoogle extends Error {
  constructor(mensagem, { codigo = 'desconhecido', status = 502 } = {}) { super(mensagem); this.codigo = codigo; this.status = status; }
}
const DICAS = {
  sem_cliente: 'Em Integrações › Google, cole o ID e o segredo do cliente OAuth criado no Google Cloud.',
  nao_conectado: 'Em Integrações › Google, clique em “Conectar com o Google”.',
  autorizacao_revogada: 'O Google cancelou a autorização (a senha mudou ou o acesso foi removido). Clique em “Conectar com o Google” de novo.',
  cliente_invalido: 'O ID ou o segredo do cliente OAuth está errado. Copie de novo no Google Cloud › APIs e serviços › Credenciais.',
  redirecionamento: 'No Google Cloud, a “URI de redirecionamento autorizada” do cliente OAuth precisa ser exatamente o endereço mostrado na tela Integrações › Google.',
  api_desligada: 'No Google Cloud, ligue a API do Google Drive (ou a do Google Agenda) no mesmo projeto do cliente OAuth: APIs e serviços › Biblioteca.',
  sem_permissao: 'A conta Google não deu a permissão pedida. Conecte de novo e deixe marcadas todas as permissões.',
  limite: 'O Google pediu para ir mais devagar. Espere alguns minutos; o Rito tenta de novo sozinho na próxima rodada.',
  nao_encontrado: 'A pasta ou a agenda não existe mais (ou foi apagada no Google). Escolha a agenda de novo ou clique em “Refazer pasta”.',
  rede: 'O Rito não conseguiu falar com o Google. Se continuar, confira a internet do servidor.',
  arquivo_grande: 'O arquivo passou do limite. Envie pelo próprio Drive.',
  sem_url: 'Defina RITO_URL_PUBLICA no servidor (o endereço público do Rito) antes de conectar.',
  estado_invalido: 'O pedido de conexão venceu ou já foi usado. Clique em “Conectar com o Google” de novo.',
  sem_agenda: 'Escolha a agenda em Integrações › Google › Agenda.',
  sem_cifra: 'O servidor ainda não tem a chave de segredos (RITO_CHAVE_SEGREDOS). Peça ajuda a quem cuida do servidor.',
  desconhecido: 'Veja o detalhe abaixo. Se repetir, copie esta linha e peça ajuda.',
};
export const dicaDe = (codigo) => DICAS[codigo] || DICAS.desconhecido;

function erroDaResposta(status, json, contexto) {
  const motivo = String(json?.error?.errors?.[0]?.reason || json?.error?.status || json?.error || '').toLowerCase();
  const texto = String(json?.error?.message || json?.error_description || '').slice(0, 160);
  let codigo = 'desconhecido';
  if (json?.error === 'invalid_grant') codigo = 'autorizacao_revogada';
  else if (json?.error === 'invalid_client' || json?.error === 'unauthorized_client') codigo = 'cliente_invalido';
  else if (/redirect_uri_mismatch/.test(texto + motivo)) codigo = 'redirecionamento';
  else if (status === 401) codigo = 'autorizacao_revogada';
  else if (status === 403 && /accessnotconfigured|servicedisabled|has not been used/.test(motivo + texto.toLowerCase())) codigo = 'api_desligada';
  else if (status === 429 || /ratelimit|quota|userratelimit/.test(motivo)) codigo = 'limite';
  else if (status === 403) codigo = 'sem_permissao';
  else if (status === 404) codigo = 'nao_encontrado';
  return new ErroGoogle(`${contexto}: o Google respondeu ${status}${texto ? ` (${texto})` : ''}.`, { codigo });
}

// ---------- configuração ----------
const PADRAO = { modo: 'simulado', cliente_cifrado: null, cliente_fim: null, token_cifrado: null, conta_google: null, conectado_em: null, conectado_por: null,
  raiz_nome: 'Clientes', subpastas: ['Documentos', 'Protocolo', 'Peças'], agenda_id: null, agenda_nome: null, agenda_ativa: false, envio_automatico: false,
  ia_classificar: false, ia_provedor: null, raiz_id: null };
export async function lerConfigGoogle() {
  const c = await linha('SELECT * FROM google_config');
  return c ? { ...PADRAO, ...c } : { ...PADRAO };
}
async function gravarConfig(parte) {
  const atual = await lerConfigGoogle();
  const n = { ...atual, ...parte };
  await query(`INSERT INTO google_config (modo, cliente_cifrado, cliente_fim, token_cifrado, conta_google, conectado_em, conectado_por, raiz_nome, subpastas, agenda_id,
      agenda_nome, agenda_ativa, envio_automatico, ia_classificar, ia_provedor, raiz_id, atualizado_em)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16, now())
    ON CONFLICT (conta_id) DO UPDATE SET modo=$1, cliente_cifrado=$2, cliente_fim=$3, token_cifrado=$4, conta_google=$5, conectado_em=$6, conectado_por=$7,
      raiz_nome=$8, subpastas=$9, agenda_id=$10, agenda_nome=$11, agenda_ativa=$12, envio_automatico=$13, ia_classificar=$14, ia_provedor=$15, raiz_id=$16, atualizado_em=now()`,
  [n.modo, n.cliente_cifrado, n.cliente_fim, n.token_cifrado, n.conta_google, n.conectado_em, n.conectado_por, n.raiz_nome, n.subpastas, n.agenda_id,
    n.agenda_nome, n.agenda_ativa, n.envio_automatico, n.ia_classificar, n.ia_provedor, n.raiz_id]);
  return lerConfigGoogle();
}
const contaAtual = async () => (await linha('SELECT conta_atual() AS id')).id;
export const estaConectado = (cfg) => !!cfg.conectado_em && (cfg.modo === 'simulado' || !!cfg.token_cifrado);

export function enderecoDeRetorno(req) {
  const base = process.env.RITO_URL_PUBLICA ? process.env.RITO_URL_PUBLICA.replace(/\/+$/, '') : '';
  if (base) return `${base}/api/google/retorno`;
  if (process.env.NODE_ENV === 'production') return '';
  const host = String(req?.headers?.['x-forwarded-host'] || req?.headers?.host || '').split(',')[0].trim();
  return /^[a-z0-9.-]+(:\d{1,5})?$/i.test(host) ? `http://${host}/api/google/retorno` : '';
}

export async function apresentar(cfg, { req = null, dono = false } = {}) {
  const escopos = { drive: true, agenda: !!cfg.agenda_ativa || !!cfg.agenda_id };
  return {
    modo: cfg.modo, conectado: estaConectado(cfg), conta_google: cfg.conta_google, conectado_em: cfg.conectado_em,
    cliente: cfg.cliente_cifrado ? { definido: true, fim: cfg.cliente_fim || '' } : { definido: false },
    endereco_de_retorno: dono ? enderecoDeRetorno(req) : null,
    raiz_nome: cfg.raiz_nome, raiz_fixada: !!cfg.raiz_id, subpastas: cfg.subpastas, agenda: cfg.agenda_id ? { id: cfg.agenda_id, nome: cfg.agenda_nome } : null, agenda_ativa: !!cfg.agenda_ativa,
    envio_automatico: !!cfg.envio_automatico, ia_classificar: !!cfg.ia_classificar, ia_provedor: cfg.ia_provedor,
    escopos: ESCOPOS_PEDIDOS, uso: escopos,
  };
}

// ---------- Google de mentirinha (modo simulado) ----------
const SIM = new Map(); // contaId → { pastas, arquivos, eventos, seq }
const simDe = (contaId) => { if (!SIM.has(contaId)) SIM.set(contaId, { pastas: new Map(), arquivos: new Map(), eventos: new Map(), seq: 0 }); return SIM.get(contaId); };
export const _simulado = (contaId) => simDe(contaId);
export const _limparSimulado = () => SIM.clear();

function clienteSimulado(contaId) {
  const s = simDe(contaId);
  const id = (p) => `${p}_${++s.seq}`;
  return {
    async buscarPasta(nome, pai) { const e = [...s.pastas.entries()].find(([, p]) => p.nome === nome && p.pai === (pai || 'raiz') && !p.lixeira); return e ? { id: e[0], link: `https://simulado.exemplo.test/drive/folders/${e[0]}` } : null; },
    async pastaPorId(i) { const p = s.pastas.get(i); return p ? { id: i, trashed: !!p.lixeira } : null; },
    async criarPasta(nome, pai) { const i = id('pasta'); s.pastas.set(i, { nome, pai: pai || 'raiz' }); return { id: i, link: `https://simulado.exemplo.test/drive/folders/${i}` }; },
    async enviar({ nome, mime, buf, pai }) { const i = id('arq'); s.arquivos.set(i, { nome, mime, tamanho: buf.length, pai, sha256: crypto.createHash('sha256').update(buf).digest('hex') }); return { id: i, link: `https://simulado.exemplo.test/drive/files/${i}` }; },
    async listarAgendas() { return [{ id: 'primaria-simulada', nome: 'Agenda do escritório (simulada)', principal: true }, { id: 'prazos-simulada', nome: 'Prazos (simulada)', principal: false }]; },
    async salvarEvento(agendaId, ev, eventoId) { const i = eventoId && s.eventos.has(eventoId) ? eventoId : id('ev'); s.eventos.set(i, { agendaId, ...ev }); return { id: i }; },
    async apagarEvento(agendaId, eventoId) { s.eventos.delete(eventoId); },
    async email() { return 'escritorio@exemplo.test'; },
  };
}

// ---------- Google de verdade ----------
const acessos = new Map(); // contaId → { token, expira } (só na memória; o que dura é o token de renovação, cifrado)
export const _limparAcessos = () => acessos.clear(); // só para os testes
const credenciais = (contaId, cfg) => {
  const c = cfg.cliente_cifrado ? decifrar(cfg.cliente_cifrado, CONTEXTO.google(contaId)) : null;
  if (!c) throw new ErroGoogle('O cliente OAuth do Google ainda não foi cadastrado.', { codigo: 'sem_cliente', status: 409 });
  try { const j = JSON.parse(c); if (j.id && j.segredo) return j; } catch { /* abaixo */ }
  throw new ErroGoogle('O cliente OAuth guardado não pôde ser lido. Cadastre de novo.', { codigo: 'cliente_invalido', status: 409 });
};
async function pedirAoGoogle(url, init, contexto) {
  let r;
  try { r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(25000), ...init }); } catch (e) {
    throw new ErroGoogle(`${contexto}: não consegui falar com o Google (${String(e.cause?.code || e.name || e.message).slice(0, 60)}).`, { codigo: 'rede' });
  }
  const bruto = (await r.text()).slice(0, 2 * 1024 * 1024);
  let json = null;
  try { json = JSON.parse(bruto); } catch { /* resposta sem JSON */ }
  if (r.status >= 300 && r.status < 400) throw new ErroGoogle(`${contexto}: o Google tentou redirecionar a chamada (recusado por segurança).`, { codigo: 'desconhecido' });
  if (!r.ok) throw erroDaResposta(r.status, json, contexto);
  return json ?? {};
}
async function tokenDeAcesso(contaId, cfg) {
  const guardado = acessos.get(contaId);
  if (guardado && guardado.expira > Date.now() + 30000) return guardado.token;
  const refresh = cfg.token_cifrado ? decifrar(cfg.token_cifrado, CONTEXTO.google(contaId, 'token')) : null;
  if (!refresh) throw new ErroGoogle('O Rito não está conectado ao Google.', { codigo: 'nao_conectado', status: 409 });
  const c = credenciais(contaId, cfg);
  const j = await pedirAoGoogle(HOSTS().token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: refresh, client_id: c.id, client_secret: c.segredo }) }, 'Renovar o acesso ao Google');
  if (!j.access_token) throw new ErroGoogle('O Google respondeu sem o acesso.', { codigo: 'desconhecido' });
  acessos.set(contaId, { token: j.access_token, expira: Date.now() + (Number(j.expires_in) || 3000) * 1000 });
  return j.access_token;
}
const aspas = (t) => String(t).replace(/\\/g, '\\\\').replace(/'/g, "\\'");
const PASTA_MIME = 'application/vnd.google-apps.folder';

function clienteReal(contaId, cfg) {
  const h = HOSTS();
  const com = async (metodo, caminho, { json, bruto, tipo, contexto, upload = false } = {}) => {
    const t = await tokenDeAcesso(contaId, cfg);
    const base = upload ? `${h.api}/upload` : h.api;
    return pedirAoGoogle(`${base}${caminho}`, { method: metodo, headers: { Authorization: `Bearer ${t}`, Accept: 'application/json',
      ...(json !== undefined ? { 'Content-Type': 'application/json' } : tipo ? { 'Content-Type': tipo } : {}) },
    body: json !== undefined ? JSON.stringify(json) : bruto }, contexto);
  };
  return {
    async buscarPasta(nome, pai) {
      const q = `name = '${aspas(nome)}' and '${aspas(pai || 'root')}' in parents and mimeType = '${PASTA_MIME}' and trashed = false`;
      const r = await com('GET', `/drive/v3/files?q=${encodeURIComponent(q)}&fields=${encodeURIComponent('files(id,webViewLink)')}&pageSize=1&spaces=drive`, { contexto: 'Procurar pasta no Drive' });
      return r.files?.[0] ? { id: r.files[0].id } : null;
    },
    async pastaPorId(i) {
      try {
        const r = await com('GET', `/drive/v3/files/${encodeURIComponent(i)}?fields=${encodeURIComponent('id,trashed,mimeType')}`, { contexto: 'Conferir a pasta principal no Drive' });
        return r.mimeType === PASTA_MIME ? { id: r.id || i, trashed: !!r.trashed } : null;
      } catch (e) { if (e.codigo === 'nao_encontrado') return null; throw e; }
    },
    async criarPasta(nome, pai) {
      const r = await com('POST', '/drive/v3/files?fields=id,webViewLink', { json: { name: nome, mimeType: PASTA_MIME, ...(pai ? { parents: [pai] } : {}) }, contexto: 'Criar pasta no Drive' });
      return { id: r.id, link: r.webViewLink || `https://drive.google.com/drive/folders/${r.id}` };
    },
    async enviar({ nome, mime, buf, pai }) {
      const limite = `rito${crypto.randomBytes(8).toString('hex')}`;
      const meta = JSON.stringify({ name: nome, ...(pai ? { parents: [pai] } : {}) });
      const corpo = Buffer.concat([Buffer.from(`--${limite}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${limite}\r\nContent-Type: ${mime || 'application/octet-stream'}\r\n\r\n`), buf, Buffer.from(`\r\n--${limite}--`)]);
      const r = await com('POST', '/drive/v3/files?uploadType=multipart&fields=id,webViewLink', { bruto: corpo, tipo: `multipart/related; boundary=${limite}`, upload: true, contexto: 'Enviar arquivo ao Drive' });
      return { id: r.id, link: r.webViewLink || `https://drive.google.com/file/d/${r.id}/view` };
    },
    async listarAgendas() {
      const r = await com('GET', '/calendar/v3/users/me/calendarList?minAccessRole=writer&fields=items(id,summary,primary)', { contexto: 'Listar as agendas do Google' });
      return (r.items || []).slice(0, 100).map((a) => ({ id: a.id, nome: String(a.summary || a.id).slice(0, 120), principal: !!a.primary }));
    },
    async salvarEvento(agendaId, ev, eventoId) {
      const cal = `/calendar/v3/calendars/${encodeURIComponent(agendaId)}/events`;
      if (eventoId) {
        try { const r = await com('PUT', `${cal}/${encodeURIComponent(eventoId)}`, { json: ev, contexto: 'Atualizar evento no Google Agenda' }); return { id: r.id }; } catch (e) { if (e.codigo !== 'nao_encontrado') throw e; }
      }
      const r = await com('POST', cal, { json: ev, contexto: 'Criar evento no Google Agenda' });
      return { id: r.id };
    },
    async apagarEvento(agendaId, eventoId) {
      try { await com('DELETE', `/calendar/v3/calendars/${encodeURIComponent(agendaId)}/events/${encodeURIComponent(eventoId)}`, { contexto: 'Apagar evento do Google Agenda' }); } catch (e) { if (e.codigo !== 'nao_encontrado') throw e; }
    },
    async email() {
      const r = await com('GET', '/drive/v3/about?fields=user(emailAddress)', { contexto: 'Ler a conta Google conectada' });
      return String(r.user?.emailAddress || '').slice(0, 200) || null;
    },
  };
}

const clienteDe = (contaId, cfg) => (cfg.modo === 'simulado' ? clienteSimulado(contaId) : clienteReal(contaId, cfg));

// Uma operação por vez por escritório (evita pasta repetida quando dois documentos chegam juntos)
const trilhos = new Map();
function emFila(contaId, fn) {
  const anterior = trilhos.get(contaId) || Promise.resolve();
  const seguinte = anterior.catch(() => {}).then(fn);
  trilhos.set(contaId, seguinte.catch(() => {}));
  return seguinte;
}

/** Executa, anota o resultado em integracao_logs e devolve o erro já "em português". */
async function registrando(integracao, etapa, fn, { usuarioId = null, detalhe = {}, silencioso = false } = {}) {
  try {
    const r = await fn();
    if (!silencioso) await registrarLog({ integracao, nivel: 'info', etapa, mensagem: 'Concluído.', detalhe, usuarioId });
    return r;
  } catch (e) {
    const codigo = e instanceof ErroGoogle ? e.codigo : 'desconhecido';
    if (e instanceof ErroGoogle || !e.status) {
      await registrarLog({ integracao, nivel: 'erro', etapa, mensagem: e.message, dica: dicaDe(codigo), detalhe: { ...detalhe, codigo }, usuarioId });
    }
    if (e instanceof ErroGoogle) falha(e.status, `${e.message} ${dicaDe(codigo)}`);
    throw e;
  }
}

// ---------- configuração pelo dono ----------
function textoCurto(v, rotulo, max) {
  const t = String(v ?? '').trim();
  if (!t) falha(400, `Informe ${rotulo}.`);
  if (t.length > max) falha(400, `${rotulo[0].toUpperCase()}${rotulo.slice(1)} está longo demais.`);
  return t;
}
export function nomeDePasta(s, reserva = 'Sem nome') {
  const t = String(s ?? '').replace(/[\u0000-\u001f\\/:*?"<>|]/g, '-').replace(/\s+/g, ' ').replace(/^\.+/, '').trim().slice(0, 100);
  return t || reserva;
}

export async function salvarCliente(u, corpo, req) {
  if (!podeGuardarSegredos()) falha(409, `O servidor ainda não pode guardar segredos. ${DICAS.sem_cifra}`);
  const id = textoCurto(corpo.client_id, 'o ID do cliente', 300);
  const segredo = textoCurto(corpo.client_secret, 'o segredo do cliente', 300);
  const contaId = await contaAtual();
  const cfg = await lerConfigGoogle();
  // trocar o cliente derruba a conexão antiga (o token antigo pertence ao cliente antigo)
  const novo = { cliente_cifrado: cifrar(JSON.stringify({ id, segredo }), CONTEXTO.google(contaId)), cliente_fim: id.slice(-6),
    token_cifrado: null, conectado_em: cfg.modo === 'simulado' ? cfg.conectado_em : null, conta_google: cfg.modo === 'simulado' ? cfg.conta_google : null };
  acessos.delete(contaId);
  await gravarConfig(novo);
  await registrarAuditoria({ usuario: u, acao: 'google.cliente', entidade: 'google', depois: { definido: true }, req });
  await registrarLog({ integracao: 'google', nivel: 'info', etapa: 'Cadastrar o cliente OAuth', mensagem: 'Cliente OAuth cadastrado (o segredo fica cifrado).', usuarioId: u.id });
}

export async function mudarModo(u, modo, req) {
  if (!['simulado', 'real'].includes(modo)) falha(400, 'O modo é “simulado” ou “real”.');
  const cfg = await lerConfigGoogle();
  if (cfg.modo === modo) return cfg;
  const contaId = await contaAtual();
  acessos.delete(contaId);
  // outro modo, outra conexão: quem estava conectado precisa conectar de novo (nunca herda o token do outro modo)
  const n = await gravarConfig({ modo, token_cifrado: null, conectado_em: null, conta_google: null, conectado_por: null, agenda_id: null, agenda_nome: null, agenda_ativa: false, raiz_id: null });
  await registrarAuditoria({ usuario: u, acao: 'google.modo', entidade: 'google', depois: { modo }, req });
  await registrarLog({ integracao: 'google', nivel: 'info', etapa: 'Trocar o modo', mensagem: `Modo ${modo === 'real' ? 'real (Google de verdade)' : 'simulado (nada sai do servidor)'}. É preciso conectar de novo.`, usuarioId: u.id });
  return n;
}

export async function salvarOpcoes(u, corpo, req) {
  const cfg = await lerConfigGoogle();
  const parte = {};
  if (corpo.raiz_nome !== undefined) parte.raiz_nome = nomeDePasta(textoCurto(corpo.raiz_nome, 'o nome da pasta principal', 60));
  if (corpo.subpastas !== undefined) {
    if (!Array.isArray(corpo.subpastas) || corpo.subpastas.length < 1 || corpo.subpastas.length > 8) falha(400, 'Informe de 1 a 8 subpastas.');
    const lista = [...new Set(corpo.subpastas.map((s) => String(s).trim()))];
    if (lista.some((s) => !SUBPASTAS_PERMITIDAS.test(s))) falha(400, 'Nome de subpasta inválido (use letras, números, espaço, ponto, hífen e parênteses).');
    parte.subpastas = lista;
  }
  for (const k of ['envio_automatico', 'ia_classificar', 'agenda_ativa']) if (corpo[k] !== undefined) parte[k] = corpo[k] === true;
  if (corpo.ia_provedor !== undefined) {
    const { IDS_PROVEDOR } = await import('./ia-provedores.js');
    if (corpo.ia_provedor !== null && !IDS_PROVEDOR.includes(corpo.ia_provedor)) falha(400, 'Provedor de IA desconhecido.');
    parte.ia_provedor = corpo.ia_provedor;
  }
  if ((parte.ia_classificar ?? cfg.ia_classificar) && !(parte.ia_provedor ?? cfg.ia_provedor)) falha(400, 'Escolha a IA que vai ajudar a classificar os documentos.');
  if (parte.agenda_ativa && !(cfg.agenda_id)) falha(409, `Escolha a agenda antes de ligar o envio. ${DICAS.sem_agenda}`);
  const n = await gravarConfig(parte);
  // nunca registrar o conteúdo, só quais opções mudaram
  await registrarAuditoria({ usuario: u, acao: 'google.opcoes', entidade: 'google', depois: { campos: Object.keys(parte) }, req });
  return n;
}

// ---------- conexão (OAuth) ----------
export async function iniciarConexao(u, req) {
  const cfg = await lerConfigGoogle();
  const contaId = await contaAtual();
  if (cfg.modo === 'simulado') {
    const email = await clienteSimulado(contaId).email();
    await gravarConfig({ conectado_em: new Date().toISOString(), conectado_por: u.id, conta_google: email });
    await registrarAuditoria({ usuario: u, acao: 'google.conectar', entidade: 'google', depois: { modo: 'simulado' }, req });
    await registrarLog({ integracao: 'google', nivel: 'info', etapa: 'Conectar', mensagem: 'Conectado ao Google simulado (nada sai do servidor).', usuarioId: u.id });
    return { simulado: true };
  }
  return registrando('google', 'Começar a conexão com o Google', async () => {
    const c = credenciais(contaId, cfg);
    const retorno = enderecoDeRetorno(req);
    if (!retorno) throw new ErroGoogle('O endereço público do Rito não está definido.', { codigo: 'sem_url', status: 409 });
    const estado = crypto.randomBytes(24).toString('base64url');
    await query(`DELETE FROM google_estados WHERE expira_em < now()`);
    await query(`INSERT INTO google_estados (hash, usuario_id, expira_em) VALUES ($1, $2, now() + interval '10 minutes')`, [crypto.createHash('sha256').update(estado).digest('hex'), u.id]);
    const url = `${HOSTS().auth}?${new URLSearchParams({ client_id: c.id, redirect_uri: retorno, response_type: 'code', scope: ESCOPOS_PEDIDOS.join(' '),
      access_type: 'offline', prompt: 'consent', include_granted_scopes: 'false', state: estado })}`;
    return { url, simulado: false };
  }, { usuarioId: u.id, silencioso: true });
}

export async function concluirConexao(u, { code, state, error }, req) {
  const contaId = await contaAtual();
  const cfg = await lerConfigGoogle();
  const hash = state ? crypto.createHash('sha256').update(String(state)).digest('hex') : null;
  // o "state" vale uma vez, só para quem pediu, dentro de 10 minutos
  const est = hash ? await linha(`DELETE FROM google_estados WHERE hash = $1 AND usuario_id = $2 AND expira_em > now() RETURNING id`, [hash, u.id]) : null;
  if (!est) {
    await registrarLog({ integracao: 'google', nivel: 'erro', etapa: 'Voltar do Google', mensagem: 'O retorno do Google não confere com um pedido de conexão feito aqui.', dica: dicaDe('estado_invalido'), detalhe: { codigo: 'estado_invalido' }, usuarioId: u.id });
    falha(400, `Retorno do Google inválido. ${dicaDe('estado_invalido')}`);
  }
  if (error) {
    await registrarLog({ integracao: 'google', nivel: 'aviso', etapa: 'Voltar do Google', mensagem: `A conexão não foi autorizada no Google (${String(error).slice(0, 60)}).`, dica: dicaDe('sem_permissao'), usuarioId: u.id });
    falha(400, 'A conexão com o Google não foi autorizada.');
  }
  await registrando('google', 'Trocar o código do Google pelo acesso', async () => {
    const c = credenciais(contaId, cfg);
    const j = await pedirAoGoogle(HOSTS().token, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', code: String(code || ''), client_id: c.id, client_secret: c.segredo, redirect_uri: enderecoDeRetorno(req) }) }, 'Conectar ao Google');
    if (!j.refresh_token) throw new ErroGoogle('O Google não devolveu o token de renovação.', { codigo: 'sem_permissao' });
    const dados = new Set(String(j.scope || '').split(' '));
    const faltam = ESCOPOS_PEDIDOS.filter((e) => !dados.has(e));
    acessos.set(contaId, { token: j.access_token, expira: Date.now() + (Number(j.expires_in) || 3000) * 1000 });
    const novo = { ...cfg, token_cifrado: cifrar(j.refresh_token, CONTEXTO.google(contaId, 'token')), conectado_em: new Date().toISOString(), conectado_por: u.id };
    await gravarConfig(novo);
    let email = null;
    try { email = await clienteReal(contaId, novo).email(); } catch { /* a conta só aparece na tela */ }
    await gravarConfig({ conta_google: email });
    if (faltam.length) await registrarLog({ integracao: 'google', nivel: 'aviso', etapa: 'Conferir permissões', mensagem: `O Google não concedeu ${faltam.length} permissão(ões) pedida(s).`, dica: dicaDe('sem_permissao'), usuarioId: u.id });
  }, { usuarioId: u.id });
  await registrarAuditoria({ usuario: u, acao: 'google.conectar', entidade: 'google', depois: { modo: 'real' }, req });
}

export async function desconectar(u, req) {
  const contaId = await contaAtual();
  const cfg = await lerConfigGoogle();
  let revogado = false;
  if (cfg.modo === 'real' && cfg.token_cifrado) {
    const t = decifrar(cfg.token_cifrado, CONTEXTO.google(contaId, 'token'));
    // avisa o Google para cancelar o token; se falhar, o token é apagado aqui do mesmo jeito
    try { await pedirAoGoogle(HOSTS().revogar, { method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: t || '' }) }, 'Revogar o acesso'); revogado = true; } catch { /* segue */ }
  }
  acessos.delete(contaId);
  await gravarConfig({ token_cifrado: null, conectado_em: null, conta_google: null, conectado_por: null, agenda_id: null, agenda_nome: null, agenda_ativa: false, envio_automatico: false });
  await registrarAuditoria({ usuario: u, acao: 'google.desconectar', entidade: 'google', depois: { revogado }, req });
  await registrarLog({ integracao: 'google', nivel: 'info', etapa: 'Desconectar', mensagem: `Desconectado: o token foi apagado${cfg.modo === 'real' ? (revogado ? ' e cancelado no Google' : ' (não consegui avisar o Google; cancele em myaccount.google.com › Segurança)') : ''}.`, usuarioId: u.id });
  return { revogado };
}

async function exigirConexao() {
  const cfg = await lerConfigGoogle();
  if (!estaConectado(cfg)) falha(409, `O Rito ainda não está conectado ao Google. ${DICAS.nao_conectado}`);
  return { cfg, contaId: await contaAtual() };
}

export async function agendasDoGoogle(u) {
  const { cfg, contaId } = await exigirConexao();
  return registrando('google_agenda', 'Listar as agendas', () => clienteDe(contaId, cfg).listarAgendas(), { usuarioId: u?.id, silencioso: true });
}
export async function escolherAgenda(u, id, req) {
  const lista = await agendasDoGoogle(u);
  const a = lista.find((x) => x.id === id);
  if (!a) falha(400, 'Essa agenda não está entre as agendas da conta conectada.');
  await gravarConfig({ agenda_id: a.id, agenda_nome: a.nome });
  await registrarAuditoria({ usuario: u, acao: 'google.agenda', entidade: 'google', depois: { agenda: a.nome }, req });
  return a;
}

// ---------- Drive: pastas ----------
const linkDaPasta = (cfg, id) => (cfg.modo === 'simulado' ? `https://simulado.exemplo.test/drive/folders/${id}` : `https://drive.google.com/drive/folders/${id}`);

async function acharOuCriar(g, nome, pai) {
  return (await g.buscarPasta(nome, pai)) || g.criarPasta(nome, pai);
}

/**
 * A pasta principal ("Clientes"). Guarda o id na primeira vez; depois usa o id (sem procurar pelo nome), então a pessoa pode
 * movê-la ou renomeá-la no Drive. O nome configurado só vale na primeira criação. Se a pasta guardada foi apagada, está na
 * lixeira ou o Google não a acha mais, cria uma nova, guarda o novo id e deixa um aviso no Registro de Integrações.
 */
async function pastaPrincipal(g, cfg) {
  if (cfg.raiz_id) {
    const p = await g.pastaPorId(cfg.raiz_id);
    if (p && !p.trashed) return cfg.raiz_id;
    const nova = await g.criarPasta(cfg.raiz_nome, null);
    await gravarConfig({ raiz_id: nova.id });
    await registrarLog({ integracao: 'google_drive', nivel: 'aviso', etapa: 'Pasta principal do Drive',
      mensagem: `A pasta principal do Rito no Drive não foi encontrada (apagada ou na lixeira). O Rito criou uma nova pasta “${cfg.raiz_nome}” na raiz do Meu Drive.`,
      dica: 'Se foi sem querer, restaure a pasta antiga da lixeira do Drive; os clientes novos passam a usar a pasta nova, e os antigos continuam onde estão.',
      detalhe: { codigo: p ? 'na_lixeira' : 'nao_encontrada' } });
    return nova.id;
  }
  const r = await acharOuCriar(g, cfg.raiz_nome, null);
  await gravarConfig({ raiz_id: r.id });
  return r.id;
}

/**
 * Quem é o dono da pasta: cliente, caso, processo ou (sem cliente) o cartão. `niveis` é o caminho de pastas, e cada nível sabe de quem é
 * (para o Rito nunca juntar duas pessoas ou dois casos de mesmo nome na mesma pasta).
 */
async function alvoDaPasta({ cardId = null, clienteId = null, casoId = null, processoId = null }) {
  let card = null;
  if (cardId) card = await linha('SELECT id, titulo, cliente_id, caso_id, processo_id FROM cards WHERE id = $1', [cardId]);
  const caso = casoId ?? card?.caso_id ?? null;
  const processo = processoId ?? card?.processo_id ?? null;
  let cliente = clienteId ?? card?.cliente_id ?? null;
  const cs = caso ? await linha('SELECT id, titulo, cliente_id FROM casos WHERE id = $1', [caso]) : null;
  const p = !cs && processo ? await linha('SELECT id, numero_cnj FROM processos WHERE id = $1', [processo]) : null;
  // documento de processo sem cartão: o cliente é o primeiro ligado ao processo
  if (!cliente && cs?.cliente_id) cliente = cs.cliente_id;
  if (!cliente && p) cliente = (await linha('SELECT cliente_id FROM processo_clientes WHERE processo_id = $1 ORDER BY cliente_id LIMIT 1', [p.id]))?.cliente_id ?? null;
  const c = cliente ? await linha('SELECT id, nome FROM clientes WHERE id = $1', [cliente]) : null;
  const nivelCliente = c ? { nome: nomeDePasta(c.nome, 'Cliente'), entidade: 'cliente', id: c.id, rotulo: 'cliente' } : null;
  const SEM = { nome: 'Sem cliente cadastrado', entidade: null, id: null, rotulo: '' };
  if (cs) {
    return { entidade: 'caso', id: cs.id, niveis: [nivelCliente || SEM, { nome: nomeDePasta(cs.titulo, 'Caso'), entidade: 'caso', id: cs.id, rotulo: 'caso' }] };
  }
  if (p) {
    return { entidade: 'processo', id: p.id, niveis: [nivelCliente || SEM, { nome: nomeDePasta(p.numero_cnj, 'Processo'), entidade: 'processo', id: p.id, rotulo: 'processo' }] };
  }
  if (c) return { entidade: 'cliente', id: c.id, niveis: [nivelCliente] };
  if (card) return { entidade: 'card', id: card.id, niveis: [SEM, { nome: nomeDePasta(card.titulo, `Cartão ${card.id}`), entidade: 'card', id: card.id, rotulo: 'cartão' }] };
  falha(409, 'Não há cliente, caso ou cartão para saber em que pasta guardar.');
}

/** A pasta existe e não está na lixeira? */
async function pastaViva(g, id) {
  const p = await g.pastaPorId(id);
  return !!p && !p.trashed;
}

/**
 * Garante a pasta (e as subpastas configuradas) no Drive. Devolve { pasta_id, link, subpastas: {nome: id}, entidade, entidade_id }.
 * Se a pasta guardada foi apagada ou está na lixeira, avisa (409, codigo 'pasta_apagada') em vez de usar o endereço antigo: com
 * `refazer` ela é criada de novo. `conferir` é a subpasta que vai receber um arquivo (também é conferida).
 */
export async function garantirPasta(dados, { refazer = false, conferir = null, usuario = null, req = null } = {}) {
  const { cfg, contaId } = await exigirConexao();
  const alvo = await alvoDaPasta(dados);
  return emFila(contaId, () => registrando('google_drive', 'Criar a pasta no Drive', async () => {
    const g = clienteDe(contaId, cfg);
    const existente = await linha('SELECT * FROM drive_pastas WHERE entidade = $1 AND entidade_id = $2', [alvo.entidade, alvo.id]);
    if (existente && !refazer && cfg.subpastas.every((s) => existente.subpastas?.[s])) {
      const vivas = (await pastaViva(g, existente.pasta_id)) && (!conferir || !existente.subpastas[conferir] || (await pastaViva(g, existente.subpastas[conferir])));
      if (vivas) return { pasta_id: existente.pasta_id, link: existente.link, subpastas: existente.subpastas, entidade: alvo.entidade, entidade_id: alvo.id, nova: false };
      falha(409, 'A pasta foi apagada ou está na lixeira do Drive. Crie a pasta de novo para continuar.', { codigo: 'pasta_apagada' });
    }
    let pai = await pastaPrincipal(g, cfg);
    let ultima = null;
    for (const n of alvo.niveis) {
      let f = null;
      // pasta já registrada para este cliente/caso/processo: vale o código dela (a pessoa pode ter renomeado ou movido no Drive)
      const reg = n.entidade ? await linha('SELECT pasta_id, link FROM drive_pastas WHERE entidade = $1 AND entidade_id = $2', [n.entidade, n.id]) : null;
      if (reg && await pastaViva(g, reg.pasta_id)) f = { id: reg.pasta_id, link: reg.link };
      if (!f) {
        // sem registro (ou a registrada foi apagada): procura pelo nome
        let nome = n.nome;
        f = await g.buscarPasta(nome, pai);
        // a pasta achada pelo nome já é de outra pessoa ou outro caso: separa pelo código, para nunca misturar documentos
        if (f && n.entidade && await linha('SELECT 1 FROM drive_pastas WHERE pasta_id = $1 AND NOT (entidade = $2 AND entidade_id = $3)', [f.id, n.entidade, n.id])) {
          nome = `${n.nome} (${n.rotulo} ${n.id})`;
          f = await g.buscarPasta(nome, pai);
        }
        f = f || await g.criarPasta(nome, pai);
      }
      ultima = f;
      pai = f.id;
      // a pasta do cliente nasce junto com a do caso/processo: guarda também (e troca o código se o registro era de uma pasta apagada)
      if (n.entidade && n.entidade !== alvo.entidade) {
        await query(`INSERT INTO drive_pastas (entidade, entidade_id, pasta_id, link, subpastas) VALUES ($1, $2, $3, $4, '{}'::jsonb)
          ON CONFLICT (conta_id, entidade, entidade_id) DO UPDATE SET pasta_id = EXCLUDED.pasta_id, link = EXCLUDED.link,
            subpastas = CASE WHEN drive_pastas.pasta_id = EXCLUDED.pasta_id THEN drive_pastas.subpastas ELSE '{}'::jsonb END`,
        [n.entidade, n.id, pai, f.link || linkDaPasta(cfg, pai)]);
      }
    }
    const subpastas = {};
    for (const sub of cfg.subpastas) {
      // subpasta registrada e viva dentro da mesma pasta: continua valendo, mesmo renomeada
      const velha = existente && existente.pasta_id === pai ? existente.subpastas?.[sub] : null;
      subpastas[sub] = velha && await pastaViva(g, velha) ? velha : (await acharOuCriar(g, sub, pai)).id;
    }
    const link = ultima.link || linkDaPasta(cfg, pai);
    await query(`INSERT INTO drive_pastas (entidade, entidade_id, pasta_id, link, subpastas) VALUES ($1, $2, $3, $4, $5::jsonb)
      ON CONFLICT (conta_id, entidade, entidade_id) DO UPDATE SET pasta_id = $3, link = $4, subpastas = $5::jsonb`, [alvo.entidade, alvo.id, pai, link, JSON.stringify(subpastas)]);
    if (usuario) await registrarAuditoria({ usuario, acao: 'drive.pasta', entidade: 'drive_pasta', entidadeId: alvo.id, depois: { tipo: alvo.entidade, refeita: !!(existente && refazer) }, req });
    return { pasta_id: pai, link, subpastas, entidade: alvo.entidade, entidade_id: alvo.id, nova: !existente };
  }, { detalhe: { entidade: alvo.entidade }, silencioso: false }));
}

/** A pasta que o botão abriria para este cartão/cliente/caso/processo, se já existir (sem criar nada). */
export async function pastaExistente(dados) {
  let alvo;
  try { alvo = await alvoDaPasta(dados); } catch (e) { if (e.status === 409) return null; throw e; }
  return (await linha('SELECT entidade, entidade_id, pasta_id, link FROM drive_pastas WHERE entidade = $1 AND entidade_id = $2', [alvo.entidade, alvo.id])) || null;
}

export async function pastaDe(entidade, id) {
  if (!['cliente', 'caso', 'processo', 'card'].includes(entidade)) falha(400, 'Entidade inválida.');
  return (await linha('SELECT entidade, entidade_id, pasta_id, link FROM drive_pastas WHERE entidade = $1 AND entidade_id = $2', [entidade, Number(id)])) || null;
}

/** Envia bytes para uma subpasta do destino. */
async function enviarArquivo(dados, { nome, mime, buf, subpasta, usuario = null }) {
  const { cfg, contaId } = await exigirConexao();
  if (buf.length > 16 * 1024 * 1024) falha(413, `O arquivo é maior que 16 MB. ${DICAS.arquivo_grande}`);
  const pasta = await garantirPasta(dados, { conferir: subpasta || cfg.subpastas[0], usuario });
  const sub = pasta.subpastas[subpasta] || pasta.subpastas[cfg.subpastas[0]] || pasta.pasta_id;
  return emFila(contaId, () => registrando('google_drive', 'Enviar arquivo ao Drive', () => clienteDe(contaId, cfg).enviar({ nome: nomeDePasta(nome, 'documento'), mime, buf, pai: sub }),
    { detalhe: { tamanho: buf.length, subpasta: subpasta || '' } }));
}

// ---------- Drive: fila de documentos recebidos ----------
const REGRAS_TIPO = [
  ['CNH', /\bcnh\b|habilita[cç][aã]o/i], ['RG', /\brg\b|identidade|registro geral/i], ['CPF', /\bcpf\b/i],
  ['Comprovante de residência', /resid[eê]ncia|endere[cç]o|conta de (luz|[aá]gua|energia|g[aá]s|telefone)|energia|equatorial|enel|sabesp|fatura/i],
  ['Comprovante de renda', /renda|holerite|contracheque|imposto de renda|\birpf\b|extrato banc/i], ['CTPS', /ctps|carteira de trabalho/i],
  ['Certidão', /certid[aã]o/i], ['Procuração', /procura[cç][aã]o/i], ['Contrato', /contrato|honor[aá]rios/i],
];
export function tipoPeloNome(...textos) {
  const t = textos.filter(Boolean).join(' ');
  const r = REGRAS_TIPO.find(([, re]) => re.test(t));
  return r ? r[0] : null;
}

async function tipoPelaIa(cfg, nome, legenda, nomes = []) {
  if (!cfg.ia_classificar || !cfg.ia_provedor) return null;
  try {
    const { provedorPronto, chamarModelo } = await import('./ia-provedores.js');
    // sem chave ou sem o aceite do dono para ESTE provedor, não chama (lança 403/409 aqui)
    const p = await provedorPronto(cfg.ia_provedor);
    // só o nome do arquivo e a legenda, e mesmo assim depois do sigilo (CPF, nomes e contatos viram marcadores)
    const texto = ocultar(`Arquivo: ${nome}\nLegenda: ${legenda || ''}`, undefined, { nomes });
    const r = await chamarModelo(p, { sistema: `Você classifica documentos de um escritório de advocacia. Responda SÓ com um destes tipos, exatamente como escrito: ${TIPOS_DOCUMENTO.join(', ')}.\n\n${AVISO_MARCADORES}`, usuario: texto, maxTokens: 30 });
    const achado = TIPOS_DOCUMENTO.find((t) => t.toLowerCase() === String(r.texto || '').trim().replace(/[.\s]+$/, '').toLowerCase());
    return achado || null;
  } catch (e) {
    await registrarLog({ integracao: 'ia', nivel: 'aviso', etapa: 'Classificar documento (Drive)', mensagem: `A IA não classificou o documento: ${String(e.message || e).slice(0, 160)}`, dica: 'Veja Agentes de IA › Provedores (chave e aceite do responsável). O Rito usou só o nome do arquivo.', detalhe: { provedor: cfg.ia_provedor } });
    return null;
  }
}

/**
 * Documento que chegou (WhatsApp) ou foi anexado ao cartão: entra na fila.
 * Número pessoal: só entra se a conversa já virou cartão no CRM (exceção decidida pelo dono em 22/12/2026).
 * Devolve o item, ou null quando não se aplica (Google desconectado, número pessoal sem cartão, repetido).
 */
export async function registrarDocumentoRecebido({ fonte, fonteId, cardId = null, clienteId = null, conversaId = null, nome, mime = null, tamanho = null, legenda = null, numeroPessoal = false, usuario = null }) {
  const cfg = await lerConfigGoogle();
  if (!estaConectado(cfg)) return null;
  if (numeroPessoal && !cardId) return null;
  if (await linha('SELECT 1 FROM drive_fila WHERE fonte = $1 AND fonte_id = $2', [fonte, fonteId])) return null;
  let tipo = tipoPeloNome(nome, legenda); let por = 'nome';
  const nomes = clienteId ? [(await linha('SELECT nome FROM clientes WHERE id = $1', [clienteId]))?.nome].filter(Boolean) : [];
  const viaIa = tipo ? null : await tipoPelaIa(cfg, nome, legenda, nomes);
  if (viaIa) { tipo = viaIa; por = 'ia'; }
  const item = await linha(`INSERT INTO drive_fila (fonte, fonte_id, card_id, cliente_id, conversa_id, nome_original, mime, tamanho, legenda, tipo_sugerido, sugerido_por, numero_pessoal)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT (conta_id, fonte, fonte_id) DO NOTHING RETURNING *`,
  [fonte, fonteId, cardId, clienteId, conversaId, String(nome).slice(0, 200), mime, tamanho, legenda ? String(legenda).slice(0, 300) : null, tipo, por, !!numeroPessoal]);
  if (!item) return null;
  await registrarLog({ integracao: 'google_drive', nivel: 'info', etapa: 'Documento na fila', mensagem: `Um documento aguarda ${cfg.envio_automatico ? 'envio automático' : 'confirmação'} para ir ao Drive.`, detalhe: { fila_id: item.id, numero_pessoal: !!numeroPessoal } });
  if (cfg.envio_automatico) {
    await enviarDaFila(item.id, { usuario, automatico: true }).catch(() => { /* o erro já ficou na fila e no registro */ });
    return linha('SELECT * FROM drive_fila WHERE id = $1', [item.id]);
  }
  return item;
}

async function bytesDoItem(item) {
  if (item.fonte === 'midia') {
    const m = await linha('SELECT caminho FROM wa_midias WHERE id = $1', [item.fonte_id]);
    if (!m) throw new ErroGoogle('O arquivo recebido não existe mais.', { codigo: 'nao_encontrado', status: 404 });
    return (await import('./wa-midia.js')).lerArquivo(m.caminho);
  }
  const d = await linha('SELECT caminho_disco FROM documentos_arquivos WHERE id = $1', [item.fonte_id]);
  if (!d) throw new ErroGoogle('O arquivo do cartão não existe mais.', { codigo: 'nao_encontrado', status: 404 });
  const { pastaDocs } = await import('./rotas-documentos.js');
  const raiz = pastaDocs();
  const alvo = path.resolve(raiz, d.caminho_disco);
  if (!alvo.startsWith(raiz + path.sep)) throw new ErroGoogle('Caminho de arquivo inválido.', { codigo: 'desconhecido', status: 400 });
  return fs.readFile(alvo);
}

const extensaoDe = (n) => (String(n).match(/\.[A-Za-z0-9]{1,6}$/) || [''])[0];

/** Envia um item da fila. ajustes: { tipo, nome_final, subpasta }. */
const emEnvio = new Set(); // itens sendo enviados agora (clique duplo ou duas pessoas ao mesmo tempo não duplicam o arquivo)
export async function enviarDaFila(id, opcoes = {}) {
  const chave = `${await contaAtual()}:${id}`;
  if (emEnvio.has(chave)) falha(409, 'Este arquivo já está sendo enviado. Espere um instante.');
  emEnvio.add(chave);
  try { return await enviarDaFilaTravado(id, opcoes); } finally { emEnvio.delete(chave); }
}

async function enviarDaFilaTravado(id, { usuario = null, automatico = false, ajustes = {}, reativar = false, extra = {} } = {}) {
  let item = await linha('SELECT * FROM drive_fila WHERE id = $1', [id]);
  if (!item) falha(404, 'Documento não encontrado na fila.');
  if (item.situacao === 'enviado') return item;
  if (item.conversa_id && await linha('SELECT 1 FROM wa_conversas WHERE id = $1 AND excluida_em IS NOT NULL', [item.conversa_id])) falha(409, 'A conversa deste documento foi excluída.');
  if (item.situacao === 'descartado') {
    // só uma pessoa, pelo botão, pode trazer de volta um documento que foi descartado; a automação nunca
    if (!reativar || !usuario) falha(409, 'Este documento foi descartado.');
    item = await linha(`UPDATE drive_fila SET situacao = 'pendente' WHERE id = $1 RETURNING *`, [id]);
  }
  const tipo = ajustes.tipo !== undefined ? (TIPOS_DOCUMENTO.includes(ajustes.tipo) ? ajustes.tipo : falha(400, 'Tipo de documento inválido.')) : item.tipo || item.tipo_sugerido || 'Outro';
  const { cfg } = await exigirConexao();
  const subpasta = ajustes.subpasta !== undefined ? (cfg.subpastas.includes(ajustes.subpasta) ? ajustes.subpasta : falha(400, 'Subpasta inválida.')) : item.subpasta || cfg.subpastas[0];
  const ext = extensaoDe(item.nome_original);
  let nomeFinal = ajustes.nome_final !== undefined ? nomeDePasta(String(ajustes.nome_final).slice(0, 120), '') : '';
  if (!nomeFinal) nomeFinal = tipo === 'Outro' ? item.nome_original : `${tipo} - ${nomeDePasta(item.nome_original.replace(/\.[A-Za-z0-9]{1,6}$/, ''))}`;
  if (ext && !nomeFinal.toLowerCase().endsWith(ext.toLowerCase())) nomeFinal += ext;
  try {
    const buf = await bytesDoItem(item);
    // anexo sem cartão (documento do cliente ou do processo): a pasta é a do cliente ou a do processo, não a de outro lugar
    // Para anexo do Rito vale sempre o que o documento e o cartão dizem AGORA (o cliente pode ter sido corrigido depois de uma falha).
    let destino = { cardId: item.card_id, clienteId: item.cliente_id };
    if (item.fonte === 'arquivo') {
      const doc = await linha('SELECT card_id, cliente_id, processo_id FROM documentos_arquivos WHERE id = $1', [item.fonte_id]);
      const card = doc?.card_id ? await linha('SELECT cliente_id FROM cards WHERE id = $1', [doc.card_id]) : null;
      destino = { cardId: doc?.card_id ?? null, clienteId: card?.cliente_id ?? doc?.cliente_id ?? null, processoId: doc?.processo_id ?? null };
      await query('UPDATE drive_fila SET card_id = $2, cliente_id = $3 WHERE id = $1', [id, destino.cardId, destino.clienteId]);
    }
    const r = await enviarArquivo(destino, { nome: nomeFinal, mime: item.mime, buf, subpasta, usuario });
    await query(`UPDATE drive_fila SET situacao = 'enviado', tipo = $2, nome_final = $3, subpasta = $4, automatico = $5, erro = NULL, drive_arquivo_id = $6, drive_link = $7,
      decidido_por = $8, decidido_em = now() WHERE id = $1`, [id, tipo, nomeFinal, subpasta, automatico, r.id, r.link, usuario?.id ?? null]);
    await registrarAuditoria({ usuario: usuario || { id: null, nome: 'Automação' }, acao: automatico ? 'drive.enviar.automatico' : 'drive.enviar', entidade: 'drive_fila', entidadeId: id,
      depois: { tipo, subpasta, numero_pessoal: item.numero_pessoal, ...(item.fonte === 'arquivo' ? { documento_id: item.fonte_id } : {}), card_id: item.card_id, ...(item.numero_pessoal ? {} : { cliente_id: item.cliente_id }), ...extra } });
  } catch (e) {
    const msg = String(e.message || e).slice(0, 300);
    await query(`UPDATE drive_fila SET situacao = 'erro', erro = $2, decidido_por = $3, decidido_em = now() WHERE id = $1`, [id, msg, usuario?.id ?? null]);
    if (e instanceof ErroGoogle) falha(e.status, e.message);
    throw e;
  }
  return linha('SELECT * FROM drive_fila WHERE id = $1', [id]);
}

export async function descartarDaFila(id, usuario, req) {
  const r = await linha(`UPDATE drive_fila SET situacao = 'descartado', decidido_por = $2, decidido_em = now() WHERE id = $1 AND situacao IN ('pendente', 'erro') RETURNING id`, [id, usuario.id]);
  if (!r) falha(404, 'Documento não encontrado ou já decidido.');
  await registrarAuditoria({ usuario, acao: 'drive.descartar', entidade: 'drive_fila', entidadeId: id, req });
}

export async function listarFila({ situacao = 'abertos', limite = 200 } = {}) {
  const filtro = situacao === 'todos' ? '' : situacao === 'enviado' ? `WHERE f.situacao = 'enviado'` : `WHERE f.situacao IN ('pendente', 'erro')`;
  return linhas(`SELECT f.id, f.fonte, f.card_id, f.cliente_id, f.nome_original, f.mime, f.tamanho, f.legenda, f.tipo_sugerido, f.sugerido_por, f.tipo, f.nome_final, f.subpasta,
      f.numero_pessoal, f.situacao, f.automatico, f.erro, f.drive_link, f.criado_em, f.decidido_em, c.titulo AS card_titulo, cl.nome AS cliente_nome
    FROM drive_fila f LEFT JOIN cards c ON c.conta_id = f.conta_id AND c.id = f.card_id LEFT JOIN clientes cl ON cl.conta_id = f.conta_id AND cl.id = f.cliente_id
    ${filtro} ORDER BY f.id DESC LIMIT $1`, [Math.min(Math.max(Number(limite) || 200, 1), 500)]);
}

/** Põe o documento (anexo) na fila, se ainda não estiver, e devolve o id do item. */
async function filaDoDocumento(d) {
  await query(`INSERT INTO drive_fila (fonte, fonte_id, card_id, cliente_id, nome_original, mime, tamanho, tipo_sugerido, sugerido_por) VALUES ('arquivo', $1, $2, $3, $4, $5, $6, $7, 'nome')
    ON CONFLICT (conta_id, fonte, fonte_id) DO NOTHING`, [d.id, d.card_id, d.cliente_id, d.nome_arquivo, d.mime, d.tamanho_bytes, tipoPeloNome(d.nome_arquivo)]);
  return (await linha(`SELECT id FROM drive_fila WHERE fonte = 'arquivo' AND fonte_id = $1`, [d.id])).id;
}

const COLUNAS_DOC = 'id, card_id, cliente_id, processo_id, nome_arquivo, mime, tamanho_bytes';

/**
 * Botão "Enviar ao Drive": envia um documento do Rito. Quem chama já conferiu se a pessoa pode baixá-lo.
 * Já enviado: devolve o link sem mandar de novo. Descartado na fila: a pessoa, pelo botão, pode trazer de volta.
 */
export async function enviarDocumento(docId, { usuario, ajustes = {}, lote = false } = {}) {
  const d = await linha(`SELECT ${COLUNAS_DOC} FROM documentos_arquivos WHERE id = $1`, [docId]);
  if (!d) falha(404, 'Documento não encontrado.');
  const filaId = await filaDoDocumento(d);
  const antes = await linha('SELECT situacao FROM drive_fila WHERE id = $1', [filaId]);
  const feito = await enviarDaFila(filaId, { usuario, ajustes, reativar: true, extra: { lote } });
  return { ...feito, ja_estava: antes.situacao === 'enviado' };
}

/** Envia ao Drive os arquivos anexados a um cartão (ação de automação e botão). Pula os que já foram e os que a pessoa não pode baixar. */
export async function enviarArquivosDoCartao(cardId, { usuario = null, permitir = null } = {}) {
  await exigirConexao();
  const arquivos = await linhas(`SELECT ${COLUNAS_DOC} FROM documentos_arquivos WHERE card_id = $1 ORDER BY id`, [cardId]);
  let enviados = 0; let jaIam = 0; let semAcesso = 0; const erros = [];
  for (const a of arquivos) {
    if (permitir && !(await permitir(a))) { semAcesso += 1; continue; }
    const ja = await linha(`SELECT situacao FROM drive_fila WHERE fonte = 'arquivo' AND fonte_id = $1`, [a.id]);
    if (ja?.situacao === 'enviado') { jaIam += 1; continue; }
    const filaId = await filaDoDocumento(a);
    try { await enviarDaFila(filaId, { usuario, automatico: !usuario, extra: { lote: true } }); enviados += 1; } catch (e) { erros.push(String(e.message).slice(0, 100)); }
  }
  return { enviados, ja_enviados: jaIam, sem_acesso: semAcesso, erros };
}

// ---------- Agenda (Rito → Google) ----------
const diaUm = (d) => (d instanceof Date ? d.toISOString().slice(0, 10) : String(d).slice(0, 10));
function eventoDoCompromisso(c, fuso) {
  const ini = new Date(c.inicio);
  const fim = new Date(ini.getTime() + 60 * 60 * 1000);
  const rot = { atendimento: 'Atendimento', audiencia: 'Audiência', pericia: 'Perícia', outro: 'Compromisso' }[c.tipo] || 'Compromisso';
  return { summary: `${rot}: ${String(c.titulo || '').slice(0, 150) || '(sem título)'}`, start: { dateTime: ini.toISOString(), timeZone: fuso }, end: { dateTime: fim.toISOString(), timeZone: fuso },
    ...(c.local ? { location: String(c.local).slice(0, 200) } : {}), description: 'Enviado pelo Rito.', extendedProperties: { private: { rito: `compromisso:${c.id}` } } };
}
function eventoDoPrazo(p) {
  const dia = diaUm(p.vencimento);
  const prox = new Date(`${dia}T00:00:00Z`); prox.setUTCDate(prox.getUTCDate() + 1);
  return { summary: `Prazo: ${String(p.descricao).slice(0, 150)}${p.numero_cnj ? ` (${p.numero_cnj})` : ''}`, start: { date: dia }, end: { date: prox.toISOString().slice(0, 10) },
    description: 'Prazo enviado pelo Rito. Confira sempre no processo.', extendedProperties: { private: { rito: `prazo:${p.id}` } } };
}
const impressao = (ev) => crypto.createHash('sha256').update(JSON.stringify(ev)).digest('hex').slice(0, 32);

/**
 * Manda para o Google os compromissos futuros (não cancelados) e os prazos abertos; reenvia só o que mudou; tira da agenda o que foi
 * cancelado, cumprido ou apagado. Os prazos aqui são os que alguém cadastrou/confirmou no Rito (não as intimações cruas).
 */
export async function sincronizarAgenda({ usuario = null } = {}) {
  const cfg = await lerConfigGoogle();
  if (!estaConectado(cfg) || !cfg.agenda_ativa || !cfg.agenda_id) return { ativo: false, criados: 0, atualizados: 0, removidos: 0, erros: 0 };
  const contaId = await contaAtual();
  const { fusoAtual } = await import('./db.js');
  const fuso = fusoAtual();
  return emFila(contaId, async () => {
    const g = clienteDe(contaId, cfg);
    const comps = await linhas(`SELECT id, tipo, titulo, inicio, local FROM compromissos WHERE situacao NOT IN ('cancelado', 'realizado') AND inicio > now() - interval '1 day' ORDER BY inicio LIMIT 500`);
    const prazos = await linhas(`SELECT p.id, p.descricao, p.vencimento, pr.numero_cnj FROM prazos p LEFT JOIN processos pr ON pr.conta_id = p.conta_id AND pr.id = p.processo_id
      WHERE p.situacao = 'aberto' AND p.vencimento >= current_date - 1 ORDER BY p.vencimento LIMIT 500`);
    const alvos = [...comps.map((c) => ['compromisso', c.id, eventoDoCompromisso(c, fuso)]), ...prazos.map((p) => ['prazo', p.id, eventoDoPrazo(p)])];
    const existentes = new Map((await linhas('SELECT * FROM agenda_envios')).map((e) => [`${e.origem}:${e.origem_id}`, e]));
    const r = { ativo: true, criados: 0, atualizados: 0, removidos: 0, erros: 0 };
    let ultimoErro = null;
    for (const [origem, id, ev] of alvos) {
      const antes = existentes.get(`${origem}:${id}`); existentes.delete(`${origem}:${id}`);
      const imp = impressao(ev);
      if (antes && antes.resumo === imp && antes.agenda_id === cfg.agenda_id) continue;
      try {
        const s = await g.salvarEvento(cfg.agenda_id, ev, antes && antes.agenda_id === cfg.agenda_id ? antes.evento_id : null);
        await query(`INSERT INTO agenda_envios (origem, origem_id, agenda_id, evento_id, resumo) VALUES ($1,$2,$3,$4,$5)
          ON CONFLICT (conta_id, origem, origem_id) DO UPDATE SET agenda_id = $3, evento_id = $4, resumo = $5, enviado_em = now()`, [origem, id, cfg.agenda_id, s.id, imp]);
        if (antes) r.atualizados += 1; else r.criados += 1;
      } catch (e) { r.erros += 1; ultimoErro = e; }
    }
    for (const velho of existentes.values()) {
      try { await g.apagarEvento(velho.agenda_id, velho.evento_id); await query('DELETE FROM agenda_envios WHERE id = $1', [velho.id]); r.removidos += 1; } catch (e) { r.erros += 1; ultimoErro = e; }
    }
    if (ultimoErro) {
      const codigo = ultimoErro instanceof ErroGoogle ? ultimoErro.codigo : 'desconhecido';
      await registrarLog({ integracao: 'google_agenda', nivel: 'erro', etapa: 'Enviar compromissos e prazos', mensagem: `${r.erros} item(ns) não foram para o Google. ${ultimoErro.message}`.slice(0, 400), dica: dicaDe(codigo), detalhe: { ...r, codigo }, usuarioId: usuario?.id ?? null });
    } else if (r.criados || r.atualizados || r.removidos) {
      await registrarLog({ integracao: 'google_agenda', nivel: 'info', etapa: 'Enviar compromissos e prazos', mensagem: `Enviados: ${r.criados} novo(s), ${r.atualizados} atualizado(s), ${r.removidos} retirado(s).`, detalhe: r, usuarioId: usuario?.id ?? null });
    }
    return r;
  });
}

/** Evento avulso (ação de automação "Criar evento no Google Agenda"). */
export async function criarEventoAvulso({ titulo, inicio, duracaoMin = 60, descricao = '' }) {
  const { cfg, contaId } = await exigirConexao();
  if (!cfg.agenda_id) throw new ErroGoogle('Nenhuma agenda foi escolhida.', { codigo: 'sem_agenda', status: 409 });
  const { fusoAtual } = await import('./db.js');
  const ini = new Date(inicio);
  const ev = { summary: String(titulo).slice(0, 200), description: String(descricao || 'Criado por uma automação do Rito.').slice(0, 1000), start: { dateTime: ini.toISOString(), timeZone: fusoAtual() },
    end: { dateTime: new Date(ini.getTime() + duracaoMin * 60000).toISOString(), timeZone: fusoAtual() } };
  return emFila(contaId, () => registrando('google_agenda', 'Criar evento (automação)', () => clienteDe(contaId, cfg).salvarEvento(cfg.agenda_id, ev, null)));
}

/** Rodada do monitor: manda a agenda de cada escritório que ligou o envio. Uma falha num escritório não impede os outros. */
export async function sincronizarAgendasDeTodos() {
  const { banco, comConta } = await import('./db.js');
  const contas = (await banco().query('SELECT id FROM contas WHERE ativo ORDER BY id')).rows;
  for (const c of contas) {
    await comConta(c.id, () => sincronizarAgenda()).catch((e) => console.error(`Google Agenda (conta ${c.id}):`, e.message));
  }
}

// ---------- status para a tela Integrações ----------
export async function estadoDoGoogle() {
  const cfg = await lerConfigGoogle();
  const fila = await linha(`SELECT COUNT(*) FILTER (WHERE situacao = 'pendente')::int AS pendentes, COUNT(*) FILTER (WHERE situacao = 'erro')::int AS com_erro FROM drive_fila`);
  const agenda = await linha('SELECT COUNT(*)::int AS n, MAX(enviado_em) AS ultimo FROM agenda_envios');
  return { conectado: estaConectado(cfg), modo: cfg.modo, conta_google: cfg.conta_google, fila, agenda };
}
