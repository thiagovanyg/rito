// Vários números de WhatsApp no mesmo escritório (modelo do Zapflow, server/wa-numeros.mjs).
//
// O número principal continua sendo o de Conexões (wa_conexoes). Aqui ele aparece como a "Organização" (src/wa-principal.js):
// só nome, cor e limites mudam por aqui; não é apagado, desativado nem vira pessoal. Os outros ficam aqui, cada um com:
//   - o próprio provedor (simulador, API oficial da Meta, Evolution, WAHA, Z-API, UAZAPI) e credenciais cifradas
//     com contexto do PRÓPRIO número (copiar a credencial de um número para outro, no banco, não abre nada);
//   - o próprio token de webhook (a mensagem que chega por ele vai para este escritório e este número, só);
//   - as equipes que o atendem (wa_numero_setores): quem tem cargo com alcance "equipe" vê só as conversas dos
//     números das equipes dele (src/cargos.js, conversaNoAlcance).
// Número PESSOAL (src/wa-pessoal.js): é de quem o cadastrou (usuario_id), não tem equipe, e só essa pessoa mexe nele, conecta e vê as
// conversas. Quem cadastra números vê que ele existe e de quem é, e pode desativar. Não muda de pessoa nem de função.
// Cada conversa é de um número só (o mesmo contato em dois números são duas conversas), e a resposta sai por ele. Número não é
// apagado: é desativado, e as conversas dele continuam dele.
import crypto from 'node:crypto';
import { banco, comConta, comLixeira, linha, linhas, query, transacao } from './db.js';
import { falha, texto, inteiro, opcao, booleano } from './http.js';
import { exigirDono } from './auth.js';
import { cifrar, podeGuardarSegredos } from './segredos.js';
import { GATEWAYS, camposDecifrados, enviarModelo as enviarModeloGateway, enviar as enviarGateway, enviarMidia as enviarMidiaGateway, situacao } from './wa-provedores.js';
import { PROVEDORES_CONEXAO, validarUrlGateway, origemPublica } from './rotas-conexoes.js';
import { comCargo } from './cargos.js';
import { hashDoToken } from './webhook-whatsapp.js';
import { numeroDoJid, status as statusPrincipal } from './whatsapp.js';
import { registrarAuditoria } from './auditoria.js';
import { numeroPessoal } from './wa-pessoal.js';

const PROVEDORES = ['simulador', ...GATEWAYS];
// função do número (E10): o que ele faz no escritório. O pessoal nunca envia por automação nem IA.
export const FUNCOES = { geral: 'Geral', pessoal: 'Pessoal (só registra conversas)', campanhas: 'Campanhas e anúncios (SDR)', posvenda: 'Pós-venda e acompanhamento' };
export const limiteHoraPadrao = (funcao) => (funcao === 'posvenda' ? 20 : funcao === 'campanhas' ? 40 : 60);
export const contextoNumero = (contaId, numeroId, prov) => `wa:numero:${contaId}:${numeroId}:${prov}`;
const MAX_NUMEROS = 30;

/** Provedor e credenciais (decifradas, só para usar aqui) de um número. Chamar dentro do escritório. */
export async function provedorDoNumero(contaId, numeroId) {
  const n = await linha('SELECT id, nome, principal, provedor, config, ativo, conectado FROM wa_numeros WHERE id = $1', [numeroId]);
  if (!n) return null;
  return { ...n, cfg: GATEWAYS.includes(n.provedor) ? camposDecifrados(n.config, contextoNumero(contaId, n.id, n.provedor)) : {} };
}

/** Resposta da equipe saindo pelo número da conversa. Devolve { wa_id } ou lança erro (gravado na mensagem). */
// (a Organização não passa por aqui: src/whatsapp.js envia pela conexão principal)
export async function enviarPeloNumero(contaId, numeroId, jid, { texto: corpo = null, midia = null, modelo = null }) {
  const n = await comConta(contaId, () => provedorDoNumero(contaId, numeroId));
  if (!n || !n.ativo) throw Object.assign(new Error('O número do escritório desta conversa foi desligado. Ligue-o de novo ou responda por outro número.'), { status: 409 });
  if (n.provedor === 'simulador') {
    if (!n.conectado) throw Object.assign(new Error(`O número "${n.nome}" está desconectado.`), { status: 409 });
    return { wa_id: null, simulado: true };
  }
  const destino = numeroDoJid(jid);
  if (!destino) throw Object.assign(new Error('Contato sem telefone conhecido: responda pelo celular.'), { status: 409 });
  if (modelo && n.provedor === 'meta') return enviarModeloGateway(n.provedor, n.cfg, destino, modelo);
  return midia ? enviarMidiaGateway(n.provedor, n.cfg, destino, midia) : enviarGateway(n.provedor, n.cfg, destino, corpo);
}

/** Webhook de um número: token → { contaId, numeroId, prov, campos } (ou null). Sem login, fora do escritório. */
export async function destinoDoNumero(token) {
  const r = (await banco().query(`SELECT w.conta_id, w.numero_id FROM wa_numero_rotas w JOIN contas c ON c.id = w.conta_id
    WHERE w.token_hash = $1 AND c.ativo`, [hashDoToken(token)])).rows[0];
  if (!r) return null;
  const n = await comConta(r.conta_id, () => linha('SELECT id, provedor, config, webhook_token, ativo FROM wa_numeros WHERE id = $1', [r.numero_id]));
  if (!n?.ativo || !n.webhook_token || n.webhook_token.length !== token.length
    || !crypto.timingSafeEqual(Buffer.from(n.webhook_token), Buffer.from(token))) return null;
  if (!GATEWAYS.includes(n.provedor)) return { contaId: r.conta_id, numeroId: n.id, prov: null };
  return { contaId: r.conta_id, numeroId: n.id, prov: n.provedor, campos: camposDecifrados(n.config, contextoNumero(r.conta_id, n.id, n.provedor)) };
}

// número pessoal de outra pessoa (ou de ninguém, se veio de antes da migração 836)
const deOutraPessoa = (n, u) => n.funcao === 'pessoal' && (n.usuario_id == null || n.usuario_id !== u.id);

// o que a tela vê de um número: nunca o segredo (só os 4 últimos caracteres); o endereço do webhook só para quem cadastra
function apresentar(n, req, podeCadastrar, u) {
  const def = PROVEDORES_CONEXAO[n.principal ? n.provedor_real : n.provedor];
  const pessoa = n.funcao === 'pessoal' ? { pessoa: n.pessoa_nome ?? null, meu: !deOutraPessoa(n, u) } : {};
  // pessoal de outra pessoa: só o bastante para saber que existe e poder desativar
  if (deOutraPessoa(n, u)) {
    return { id: n.id, principal: false, nome: n.nome, cor: n.cor, telefone: null, provedor: n.provedor, provedor_nome: def?.label || n.provedor, funcao: 'pessoal',
      ativo: n.ativo, conectado: null, setores: [], conversas_abertas: null, envia_automacao: false, ...pessoa };
  }
  const campos = {};
  for (const f of n.principal ? [] : def?.fields || []) {
    if (f.secret) campos[f.key] = n.config?.[`${f.key}_cifrado`] ? { definido: true, fim: n.config?.[`${f.key}_fim`] || '' } : { definido: false };
    else campos[f.key] = n.config?.[f.key] ?? '';
  }
  return {
    id: n.id, principal: n.principal, nome: n.nome, cor: n.cor, telefone: n.telefone, provedor: n.provedor, provedor_nome: def?.label || n.provedor,
    funcao: n.funcao || 'geral', limite_hora: n.limite_hora ?? null, limite_hora_efetivo: n.limite_hora ?? limiteHoraPadrao(n.funcao),
    max_textos_iguais: n.max_textos_iguais ?? null, envia_automacao: !!n.envia_automacao,
    ativo: n.ativo, conectado: n.conectado, setores: n.setores || [], conversas_abertas: n.conversas_abertas, ...pessoa,
    ...(podeCadastrar ? {
      campos,
      webhook: n.webhook_token && !n.principal && n.provedor !== 'simulador' ? `${origemPublica(req)}/api/publico/webhook-whatsapp-numero/${n.webhook_token}` : null,
    } : {}),
  };
}

const SELECT_NUMERO = `SELECT n.*, (SELECT us.nome FROM usuarios us WHERE us.id = n.usuario_id) AS pessoa_nome,
    COALESCE((SELECT array_agg(ns.setor_id ORDER BY ns.setor_id) FROM wa_numero_setores ns WHERE ns.numero_id = n.id), '{}') AS setores,
    (SELECT count(*)::int FROM wa_conversas c WHERE c.numero_id = n.id AND c.status <> 'resolvida') AS conversas_abertas
  FROM wa_numeros n`;

/** A Organização com a situação de verdade: telefone, provedor e conexão são os de Conexões (wa_conexoes). */
export async function comConexaoPrincipal(contaId, numeros) {
  if (!numeros.some((n) => n.principal)) return numeros;
  const st = await statusPrincipal(contaId);
  const provedor_real = st.provedor === 'qr' ? 'baileys' : st.provedor;
  return numeros.map((n) => (n.principal ? { ...n, provedor_real, telefone: st.numero ?? null, conectado: st.conectado } : n));
}
const verNumero = async (u, id, req) => apresentar((await comConexaoPrincipal(u.conta_id, [await linha(`${SELECT_NUMERO} WHERE n.id = $1`, [id])]))[0], req, true, u);

// quem cadastra número: o responsável; com cargo, quem tem "Cadastrar números de WhatsApp" (src/cargos.js já conferiu)
function exigirCadastrar(u) {
  if (!comCargo(u)) exigirDono(u);
}
const podeCadastrar = (u) => u.papel === 'dono' || (comCargo(u) && u.cargo.permissoes.especiais.includes('conectar_whatsapp'));

// função e limites de envio (vale para criar e editar). O pessoal não pode ser liberado para envio automático.
function lerFuncao(corpo, atual = {}) {
  const funcao = corpo.funcao !== undefined ? opcao(corpo.funcao, Object.keys(FUNCOES), { campo: 'a função do número' }) : (atual.funcao || 'geral');
  const limite = corpo.limite_hora !== undefined ? (corpo.limite_hora === null || corpo.limite_hora === '' ? null : inteiro(corpo.limite_hora, { campo: 'o limite por hora', min: 1, max: 500 })) : (atual.limite_hora ?? null);
  const iguais = corpo.max_textos_iguais !== undefined ? (corpo.max_textos_iguais === null || corpo.max_textos_iguais === '' ? null : inteiro(corpo.max_textos_iguais, { campo: 'o limite de textos iguais', min: 1, max: 50 })) : (atual.max_textos_iguais ?? null);
  return { funcao, limite, iguais };
}

// A Organização é o número principal: a conexão dela muda em Integrações › WhatsApp, e ela atende todas as equipes
function recusarNaOrganizacao(corpo) {
  if (corpo.funcao === 'pessoal') falha(409, 'A Organização é o número do escritório e não pode virar número pessoal. Cadastre o pessoal como outro número.');
  if (corpo.ativo !== undefined && !booleano(corpo.ativo)) falha(409, 'A Organização é o número principal e não pode ser desativada. Para desconectar, use Integrações › WhatsApp.');
  if (['provedor', 'campos', 'telefone', 'setores'].some((k) => corpo[k] !== undefined)) falha(409, 'A conexão da Organização muda em Integrações › WhatsApp, e ela atende todas as equipes. Aqui mudam só o nome, a cor, a função e os limites.');
}

// O pessoal é de quem cadastra, e não troca de função nem de pessoa (o banco também recusa: migração 836)
async function conferirPessoal(corpo, funcao, atual, u) {
  if (atual && atual.funcao === 'pessoal' && funcao !== 'pessoal') falha(409, 'Número pessoal não muda de função: as conversas dele apareceriam para a equipe. Desative este e cadastre outro.');
  if (funcao !== 'pessoal') return;
  if (corpo.usuario_id !== undefined && corpo.usuario_id !== null && Number(corpo.usuario_id) !== u.id) falha(403, 'O número pessoal é cadastrado pela própria pessoa, no acesso dela.');
  if (atual && atual.funcao !== 'pessoal' && await comLixeira(() => linha('SELECT 1 FROM wa_conversas WHERE numero_id = $1 LIMIT 1', [atual.id]))) { // conta também as da lixeira
    falha(409, 'Este número já tem conversas da equipe e não pode virar pessoal: elas sumiriam para todos. Cadastre o pessoal como outro número.');
  }
}

async function conferirMaximo() {
  const total = await linha('SELECT count(*)::int AS n FROM wa_numeros WHERE ativo AND NOT principal');
  if (total.n >= MAX_NUMEROS) falha(409, `No máximo ${MAX_NUMEROS} números ativos por escritório.`);
}

async function gravarSetores(numeroId, setores) {
  if (!Array.isArray(setores)) return;
  const ids = [...new Set(setores.map((x) => inteiro(x, { campo: 'a equipe', min: 1 })))].slice(0, 50);
  if (ids.length) {
    const existem = await linhas('SELECT id FROM wa_setores WHERE id = ANY($1::int[])', [ids]);
    if (existem.length !== ids.length) falha(400, 'Equipe não encontrada no escritório.');
  }
  await query('DELETE FROM wa_numero_setores WHERE numero_id = $1', [numeroId]);
  for (const id of ids) await query('INSERT INTO wa_numero_setores (numero_id, setor_id) VALUES ($1, $2)', [numeroId, id]);
}

// campos do provedor: os secretos cifrados (contexto do número), os outros como vieram; obrigatórios conferidos
function montarConfig(contaId, numeroId, prov, anterior, campos) {
  const def = PROVEDORES_CONEXAO[prov];
  const novo = { ...(anterior || {}) };
  if (def.fields.some((f) => f.secret) && !podeGuardarSegredos()) falha(409, 'Defina RITO_CHAVE_SEGREDOS no servidor antes de guardar credenciais de provedor.');
  for (const f of def.fields) {
    const val = campos?.[f.key] !== undefined ? String(campos[f.key] || '').trim() : undefined;
    if (val !== undefined && val.length > 500) falha(400, `${f.label} é longo demais.`);
    if (f.secret) {
      if (val) {
        novo[`${f.key}_cifrado`] = cifrar(val, contextoNumero(contaId, numeroId, prov));
        novo[`${f.key}_fim`] = val.slice(-4);
      }
      if (f.required && !novo[`${f.key}_cifrado`]) falha(400, `Preencha o campo obrigatório: ${f.label}.`);
    } else {
      if (val !== undefined) novo[f.key] = val && f.isUrl ? validarUrlGateway(val, f.label) : val;
      if (f.required && !novo[f.key]) falha(400, `Preencha o campo obrigatório: ${f.label}.`);
    }
  }
  return novo;
}

export async function rotasNumeros(req, caminho, corpo, u) {
  if (!caminho.startsWith('/api/whatsapp/numeros')) return null;
  const m = req.method;
  let r;

  if (caminho === '/api/whatsapp/numeros' && m === 'GET') {
    let numeros = await comConexaoPrincipal(u.conta_id, await linhas(`${SELECT_NUMERO} ORDER BY n.principal DESC, n.criado_em, n.id`));
    // quem tem cargo sem "todas do escritório" vê só os números das equipes dele (nem o nome dos outros) e a Organização,
    // que é de todos, sem o total de conversas (inclui as que a pessoa não vê)
    if (comCargo(u) && u.cargo.permissoes.alcance !== 'escritorio') {
      const minhas = (await linhas('SELECT setor_id FROM equipe_membros WHERE usuario_id = $1', [u.id])).map((x) => x.setor_id);
      numeros = numeros.filter((n) => n.principal || n.funcao === 'pessoal' || (n.setores || []).some((id) => minhas.includes(id)))
        .map((n) => (n.principal ? { ...n, conversas_abertas: null } : n));
    }
    const provedores = PROVEDORES.map((id) => ({ id, nome: PROVEDORES_CONEXAO[id].label, dica: PROVEDORES_CONEXAO[id].hint,
      campos: PROVEDORES_CONEXAO[id].fields.map((f) => ({ key: f.key, label: f.label, secret: f.secret, required: f.required, placeholder: f.placeholder })) }));
    const pode = podeCadastrar(u);
    // o pessoal de outra pessoa só aparece para quem cadastra números
    if (!pode) numeros = numeros.filter((n) => !deOutraPessoa(n, u));
    return [200, { numeros: numeros.map((n) => apresentar(n, req, pode, u)), provedores, pode_cadastrar: pode }];
  }

  if (caminho === '/api/whatsapp/numeros' && m === 'POST') {
    exigirCadastrar(u);
    await conferirMaximo();
    const nome = texto(corpo.nome, { campo: 'o nome do número', max: 60, obrigatorio: true });
    const cor = /^#[0-9a-fA-F]{6}$/.test(String(corpo.cor || '')) ? corpo.cor : '#3f3f46';
    const telefone = corpo.telefone ? String(corpo.telefone).replace(/\D/g, '') : null;
    if (telefone && !/^[0-9]{8,15}$/.test(telefone)) falha(400, 'Telefone: DDI + DDD + número, só dígitos.');
    const prov = opcao(corpo.provedor, PROVEDORES, { campo: 'o provedor', padrao: 'simulador' });
    if (prov === 'simulador' && process.env.NODE_ENV === 'production') falha(400, 'Simulador não existe em produção: escolha um provedor.');
    const token = crypto.randomBytes(24).toString('hex');
    const fn = lerFuncao(corpo);
    await conferirPessoal(corpo, fn.funcao, null, u);
    const numero = await transacao(async () => {
      const n = await linha('INSERT INTO wa_numeros (nome, cor, telefone, provedor, webhook_token, funcao, limite_hora, max_textos_iguais, usuario_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *',
        [nome, cor, telefone, prov, token, fn.funcao, fn.limite, fn.iguais, fn.funcao === 'pessoal' ? u.id : null]).catch((e) => { if (e.code === '23505') falha(409, 'Já existe um número com esse nome.'); throw e; });
      const config = montarConfig(u.conta_id, n.id, prov, {}, corpo.campos);
      await query('UPDATE wa_numeros SET config = $2 WHERE id = $1', [n.id, JSON.stringify(config)]);
      await query('INSERT INTO wa_numero_rotas (token_hash, conta_id, numero_id) VALUES ($1, $2, $3)', [hashDoToken(token), u.conta_id, n.id]);
      if (fn.funcao !== 'pessoal') await gravarSetores(n.id, corpo.setores);
      return n;
    });
    await registrarAuditoria({ usuario: u, acao: 'whatsapp.numero.criar', entidade: 'wa_numero', entidadeId: numero.id, req });
    return [201, { numero: await verNumero(u, numero.id, req) }];
  }

  if ((r = caminho.match(/^\/api\/whatsapp\/numeros\/(\d+)$/)) && m === 'PATCH') {
    exigirCadastrar(u);
    const id = Number(r[1]);
    const atual = await linha('SELECT * FROM wa_numeros WHERE id = $1', [id]);
    if (!atual) falha(404, 'Número não encontrado.');
    if (atual.principal) recusarNaOrganizacao(corpo);
    // o pessoal de outra pessoa: quem cadastra números só pode desativar
    if (deOutraPessoa(atual, u) && !(Object.keys(corpo).length === 1 && corpo.ativo !== undefined && !booleano(corpo.ativo))) {
      falha(403, 'Este é o número pessoal de outra pessoa: só ela muda ou liga. Você pode desativá-lo.');
    }
    const nome = corpo.nome !== undefined ? texto(corpo.nome, { campo: 'o nome do número', max: 60, obrigatorio: true }) : atual.nome;
    const cor = corpo.cor !== undefined && /^#[0-9a-fA-F]{6}$/.test(String(corpo.cor)) ? corpo.cor : atual.cor;
    let telefone = atual.telefone;
    if (corpo.telefone !== undefined) {
      telefone = corpo.telefone ? String(corpo.telefone).replace(/\D/g, '') : null;
      if (telefone && !/^[0-9]{8,15}$/.test(telefone)) falha(400, 'Telefone: DDI + DDD + número, só dígitos.');
    }
    const ativo = corpo.ativo !== undefined ? booleano(corpo.ativo) : atual.ativo;
    if (ativo && !atual.ativo) await conferirMaximo();
    const prov = corpo.provedor !== undefined ? opcao(corpo.provedor, PROVEDORES, { campo: 'o provedor' }) : atual.provedor;
    // trocou de provedor: as credenciais do anterior não servem (nem abririam: o contexto tem o provedor)
    const config = corpo.campos !== undefined || prov !== atual.provedor
      ? montarConfig(u.conta_id, id, prov, prov === atual.provedor ? atual.config : {}, corpo.campos) : atual.config;
    const fn = lerFuncao(corpo, atual);
    await conferirPessoal(corpo, fn.funcao, atual, u);
    await transacao(async () => {
      await query(`UPDATE wa_numeros SET nome = $2, cor = $3, telefone = $4, ativo = $5, provedor = $6, config = $7,
        funcao = $8, limite_hora = $9, max_textos_iguais = $10,
        envia_automacao = CASE WHEN $8 = 'pessoal' THEN false ELSE envia_automacao END, usuario_id = CASE WHEN $8 = 'pessoal' AND funcao <> 'pessoal' THEN $11::int ELSE usuario_id END,
        conectado = CASE WHEN $6 <> provedor OR NOT $5 THEN false ELSE conectado END WHERE id = $1`,
      [id, nome, cor, telefone, ativo, prov, JSON.stringify(config), fn.funcao, fn.limite, fn.iguais, u.id])
        .catch((e) => { if (e.code === '23505') falha(409, 'Já existe um número com esse nome.'); throw e; });
      if (fn.funcao === 'pessoal') await gravarSetores(id, []);
      else if (corpo.setores !== undefined) await gravarSetores(id, corpo.setores);
    });
    await registrarAuditoria({ usuario: u, acao: 'whatsapp.numero.editar', entidade: 'wa_numero', entidadeId: id, req });
    return [200, { numero: await verNumero(u, id, req) }];
  }

  if ((r = caminho.match(/^\/api\/whatsapp\/numeros\/(\d+)$/)) && m === 'DELETE') {
    exigirCadastrar(u);
    const id = Number(r[1]);
    const atual = await linha('SELECT id, principal FROM wa_numeros WHERE id = $1', [id]);
    if (!atual) falha(404, 'Número não encontrado.');
    if (atual.principal) falha(409, 'A Organização é o número principal e não pode ser desativada. Para desconectar, use Integrações › WhatsApp.');
    // desativa em vez de apagar: as conversas continuam deste número, sem se misturar com as de outro. O webhook dele deixa de
    // valer na hora (destinoDoNumero confere "ativo"). Para voltar: PATCH { ativo: true }.
    await query('UPDATE wa_numeros SET ativo = false, conectado = false, envia_automacao = false WHERE id = $1', [id]);
    await registrarAuditoria({ usuario: u, acao: 'whatsapp.numero.desativar', entidade: 'wa_numero', entidadeId: id, req });
    return [200, { ok: true }];
  }

  // conectar: o simulador liga na hora; os gateways são conferidos no provedor
  if ((r = caminho.match(/^\/api\/whatsapp\/numeros\/(\d+)\/conectar$/)) && m === 'POST') {
    exigirCadastrar(u);
    const id = Number(r[1]);
    const n = await provedorDoNumero(u.conta_id, id);
    if (!n) falha(404, 'Número não encontrado.');
    if (n.principal) falha(409, 'A Organização conecta em Integrações › WhatsApp.');
    const pessoal = await numeroPessoal(id);
    if (pessoal && pessoal.usuario_id !== u.id) falha(403, 'Este é o número pessoal de outra pessoa: só ela conecta.');
    if (!n.ativo) falha(409, 'Ligue o número antes de conectar.');
    let st = { conectado: true };
    if (n.provedor !== 'simulador') {
      try { st = await situacao(n.provedor, n.cfg); } catch (e) { st = { conectado: false, detalhe: e.message }; }
    }
    await query('UPDATE wa_numeros SET conectado = $2 WHERE id = $1', [id, !!st.conectado]);
    return [200, { conectado: !!st.conectado, detalhe: st.detalhe || null }];
  }
  return null;
}

// a rota do webhook dos números fica em src/webhook-whatsapp.js (mesmas travas do número principal)
