// Vários números de WhatsApp no mesmo escritório (modelo do Zapflow, server/wa-numeros.mjs).
//
// O número principal continua sendo o de Conexões (wa_conexoes). Aqui ele aparece como a "Organização" (src/wa-principal.js):
// só nome, cor e limites mudam por aqui; não é apagado, desativado nem vira pessoal. Os outros ficam aqui, cada um com:
//   - o próprio provedor (simulador, API oficial da Meta, Evolution, WAHA, Z-API, UAZAPI) e credenciais cifradas
//     com contexto do PRÓPRIO número (copiar a credencial de um número para outro, no banco, não abre nada);
//     ou, no pessoal, QR Code ('baileys'): uma conexão só dele, com pasta própria (src/whatsapp.js) e nada no banco;
//   - o próprio token de webhook (a mensagem que chega por ele vai para este escritório e este número, só);
//   - as equipes que o atendem (wa_numero_setores): quem tem cargo com alcance "equipe" vê só as conversas dos
//     números das equipes dele (src/cargos.js, conversaNoAlcance).
// Número PESSOAL (src/wa-pessoal.js): é de quem o cadastrou (usuario_id), não tem equipe, e só essa pessoa mexe nele, conecta e vê as
// conversas. Quem cadastra números vê que ele existe e de quem é, e pode desativar. Não muda de pessoa nem de função.
// Cada conversa é de um número só (o mesmo contato em dois números são duas conversas), e a resposta sai por ele. Número não é
// apagado: é desativado, e as conversas dele continuam dele.
import crypto from 'node:crypto';
import { comoRotina, banco, comConta, comLixeira, linha, linhas, query, transacao } from './db.js';
import { falha, texto, inteiro, opcao, booleano } from './http.js';
import { exigirDono } from './auth.js';
import { cifrar, podeGuardarSegredos } from './segredos.js';
import { GATEWAYS, camposDecifrados, enviarModelo as enviarModeloGateway, enviar as enviarGateway, enviarMidia as enviarMidiaGateway, situacao } from './wa-provedores.js';
import { PROVEDORES_CONEXAO, validarUrlGateway, origemPublica } from './rotas-conexoes.js';
import { comCargo, pode, temEspecial } from './cargos.js';
import { hashDoToken } from './webhook-whatsapp.js';
import { numeroDoJid, status as statusPrincipal, qrPessoalLigado, enviarPeloQrDoNumero, conectarNumero, situacaoDoNumero, resumoDoNumero, sairDoNumero, telefoneEmUso, recusaDeTelefone, jaTeveConversa, AVISO_EXTRA } from './whatsapp.js';
import { registrarAuditoria } from './auditoria.js';
import { numeroPessoal } from './wa-pessoal.js';
import { lerConfigCrm, resumoDoDestino, salvarDestino } from './crm.js';

// QR Code nos números pessoais e nos extras da Organização, e só com WA_QR_PESSOAL=1 no servidor. Quem já é por QR continua
// editável com ele desligado.
const provedores = (atual = null) => ['simulador', ...GATEWAYS, ...(qrPessoalLigado() || atual === 'baileys' ? ['baileys'] : [])];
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
  if (n.provedor === 'baileys') return enviarPeloQrDoNumero(contaId, n.id, jid, { texto: corpo, midia });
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
  // por QR: a situação é a da conexão aberta agora, com o motivo da última queda (só para a própria pessoa)
  const qr = n.provedor === 'baileys' ? resumoDoNumero(u.conta_id, n.id) : null;
  const campos = {};
  for (const f of n.principal ? [] : def?.fields || []) {
    if (f.secret) campos[f.key] = n.config?.[`${f.key}_cifrado`] ? { definido: true, fim: n.config?.[`${f.key}_fim`] || '' } : { definido: false };
    else campos[f.key] = n.config?.[f.key] ?? '';
  }
  return {
    id: n.id, principal: n.principal, nome: n.nome, cor: n.cor, telefone: n.telefone, provedor: n.provedor, provedor_nome: def?.label || n.provedor,
    funcao: n.funcao || 'geral', limite_hora: n.limite_hora ?? null, limite_hora_efetivo: n.limite_hora ?? limiteHoraPadrao(n.funcao),
    max_textos_iguais: n.max_textos_iguais ?? null, envia_automacao: !!n.envia_automacao, ...(n.destino ? { destino: n.destino } : {}),
    ativo: n.ativo, conectado: qr ? qr.conectado : n.conectado, setores: n.setores || [], conversas_abertas: n.conversas_abertas, ...pessoa,
    ...(qr ? { situacao: qr.situacao, motivo: qr.conectado ? null : qr.erro || n.ultimo_erro || null, conectado_em: n.conectado_em } : {}),
    ...(podeCadastrar ? {
      campos,
      webhook: n.webhook_token && !n.principal && !['simulador', 'baileys'].includes(n.provedor) ? `${origemPublica(req)}/api/publico/webhook-whatsapp-numero/${n.webhook_token}` : null,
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
// onde entram os contatos novos de cada número (src/crm.js); o do pessoal de outra pessoa não vai
async function comDestino(numeros, u) {
  const cfg = await lerConfigCrm();
  const saida = [];
  for (const n of numeros) saida.push(deOutraPessoa(n, u) ? n : { ...n, destino: await resumoDoDestino(n, u, cfg) });
  return saida;
}
const verNumero = async (u, id, req, podeCadastrar = true) => apresentar((await comDestino(await comConexaoPrincipal(u.conta_id, [await linha(`${SELECT_NUMERO} WHERE n.id = $1`, [id])]), u))[0], req, podeCadastrar, u);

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

// Limite de números pessoais por QR do escritório (só o dono muda). Baixar não desconecta quem já está. Dentro da transação que
// grava: a trava impede que dois cadastros ao mesmo tempo passem os dois.
const limitePessoais = async () => (await linha('SELECT max_pessoais_qr AS n FROM wa_conexoes'))?.n ?? 3;
const pessoaisEmUso = async (menos = 0) => (await linha("SELECT count(*)::int AS n FROM wa_numeros WHERE provedor = 'baileys' AND ativo AND id <> $1", [menos])).n;
const travarPessoais = () => query('SELECT pg_advisory_xact_lock(838, conta_atual())');
async function conferirLimitePessoais(menos = 0) {
  await travarPessoais();
  const limite = await limitePessoais();
  if (await pessoaisEmUso(menos) >= limite) falha(409, `O escritório já tem o máximo de números por QR Code (${limite}). O responsável pode aumentar o limite ou desativar um deles.`);
}
function conferirQr(prov, funcao) {
  if (prov === 'baileys' && funcao === 'campanhas') falha(400, 'O número de campanhas usa a API oficial da Meta, não o QR Code.');
}
// o telefone digitado (gateway ou API oficial) não pode ser o de outro número do escritório
async function conferirTelefone(contaId, telefone, menos = null) {
  const dono = telefone && await telefoneEmUso(contaId, menos, telefone);
  if (dono) falha(409, recusaDeTelefone(dono));
}

// Fecha a conexão por QR do número e conta à pessoa o que aconteceu no celular
async function desconectarQr(u, id, req) {
  const saiu = await sairDoNumero(u.conta_id, id);
  if (saiu !== null) await registrarAuditoria({ usuario: u, acao: 'whatsapp.numero.desconectar', entidade: 'wa_numero', entidadeId: id, req });
  return { aparelho_encerrado: saiu, aviso: saiu === false ? 'O número foi desconectado do Rito, mas o WhatsApp não confirmou. No celular, em Aparelhos conectados, remova o Rito se ele ainda aparecer.' : null };
}
// QR e desconectar: no pessoal, só a própria pessoa (a mesma resposta para número que não existe e para o de outra); no extra
// da Organização, quem cadastra números. Estas rotas não passam pela permissão de src/cargos.js: a conferência é esta.
async function exigirQr(id, u) {
  const n = await linha('SELECT id, provedor, funcao, principal, usuario_id FROM wa_numeros WHERE id = $1', [id]);
  if (!n || (n.funcao === 'pessoal' && (n.usuario_id == null || n.usuario_id !== u.id))) falha(404, 'Número não encontrado.');
  if (n.funcao !== 'pessoal' && !podeCadastrar(u)) falha(403, 'Só quem cadastra números de WhatsApp lê o QR Code ou desconecta este número.');
  if (n.provedor !== 'baileys') falha(409, 'Este número não usa QR Code.');
  return n;
}
// para a tela: a situação, o QR e o aviso certo para o tipo do número
const doQr = (u, n) => ({ ...situacaoDoNumero(u.conta_id, n.id), ...(n.funcao === 'pessoal' ? {} : { aviso: AVISO_EXTRA }) });
// Desconectado sem nenhuma conversa (por exemplo, leu o WhatsApp errado): o número lido deixa de ficar preso a este cadastro.
// Com conversas, fica preso: devolve o que a tela precisa dizer.
async function soltarTelefone(n) {
  // como rotina do servidor: o que ficou das conversas apagadas não aparece para a pessoa, e conta do mesmo jeito
  if (!(await comoRotina(() => jaTeveConversa(n.id)))) {
    await query('UPDATE wa_numeros SET telefone = NULL, telefone_conectado = NULL WHERE id = $1', [n.id]);
    return null;
  }
  return `${n.funcao === 'pessoal'
    ? 'Já entraram conversas deste WhatsApp (só você as vê). Exclua no Rito as que não quiser aqui.'
    : 'Já entraram conversas deste WhatsApp, e elas ficaram visíveis para a equipe. Exclua as que não forem do escritório.'} Este cadastro não aceita outro número: desative-o em Números e cadastre um novo.`;
}

// O cadastro em si (vale para /numeros e para /meu-numero). conferir roda dentro da transação, antes de gravar.
async function inserirNumero(u, req, { nome, cor, telefone, prov, fn, campos, setores, conferir }) {
  const token = crypto.randomBytes(24).toString('hex');
  const numero = await transacao(async () => {
    await conferir?.();
    const n = await linha('INSERT INTO wa_numeros (nome, cor, telefone, provedor, webhook_token, funcao, limite_hora, max_textos_iguais, usuario_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *',
      [nome, cor, telefone, prov, token, fn.funcao, fn.limite, fn.iguais, fn.funcao === 'pessoal' ? u.id : null]).catch((e) => { if (e.code === '23505') falha(409, 'Já existe um número com esse nome.'); throw e; });
    const config = montarConfig(u.conta_id, n.id, prov, {}, campos);
    await query('UPDATE wa_numeros SET config = $2 WHERE id = $1', [n.id, JSON.stringify(config)]);
    await query('INSERT INTO wa_numero_rotas (token_hash, conta_id, numero_id) VALUES ($1, $2, $3)', [hashDoToken(token), u.conta_id, n.id]);
    if (fn.funcao !== 'pessoal') await gravarSetores(n.id, setores);
    return n;
  });
  await registrarAuditoria({ usuario: u, acao: 'whatsapp.numero.criar', entidade: 'wa_numero', entidadeId: numero.id, req });
  return numero;
}

// desativa em vez de apagar: as conversas continuam deste número, sem se misturar com as de outro. O webhook dele deixa de
// valer na hora (destinoDoNumero confere "ativo").
async function desativarNumero(u, atual, req) {
  await query('UPDATE wa_numeros SET ativo = false, conectado = false, envia_automacao = false WHERE id = $1', [atual.id]);
  await registrarAuditoria({ usuario: u, acao: 'whatsapp.numero.desativar', entidade: 'wa_numero', entidadeId: atual.id, req });
  return { ok: true, ...(atual.provedor === 'baileys' ? await desconectarQr(u, atual.id, req) : {}) };
}

// liga por QR: quem chama já conferiu quem pode (a própria pessoa no pessoal; quem cadastra, no extra)
async function ligarPorQr(u, n) {
  if (!qrPessoalLigado()) falha(409, 'O número por QR Code ainda não está liberado neste servidor.');
  await conectarNumero(u.conta_id, n.id, u);
  const s = doQr(u, n);
  return { ...s, detalhe: s.conectado ? null : s.erro || (s.situacao === 'aguardando_qr' ? 'Leia o QR Code com o WhatsApp deste número.' : 'Conectando...') };
}

// ---------- o próprio número pessoal (/api/whatsapp/meu-numero) ----------
/** Quem liga o PRÓPRIO WhatsApp: dono, advogado, assistente jurídico, ou cargo com "Ligar o próprio WhatsApp". */
export function podeLigarMeuWhatsapp(u) {
  if (u.papel === 'dono') return true;
  if (comCargo(u) && !pode(u.cargo.permissoes, 'whatsapp', 'ver')) return false;
  return u.papel === 'advogado' || u.papel === 'assistente' || (comCargo(u) && temEspecial(u.cargo.permissoes, 'conectar_meu_whatsapp'));
}
function exigirPoderLigar(u) {
  if (!podeLigarMeuWhatsapp(u)) falha(403, 'Seu acesso não permite ligar um número próprio. O responsável pelo escritório pode liberar no seu cargo.');
}
// a mesma resposta para número que não existe e para o de outra pessoa
async function meuNumero(id, u) {
  const n = await linha("SELECT * FROM wa_numeros WHERE id = $1 AND funcao = 'pessoal'", [id]);
  if (!n || n.usuario_id == null || n.usuario_id !== u.id) falha(404, 'Número não encontrado.');
  if (n.provedor !== 'baileys') falha(409, 'Este número não usa QR Code.');
  return n;
}
const corValida = (cor, padrao) => (/^#[0-9a-fA-F]{6}$/.test(String(cor || '')) ? cor : padrao);

async function rotasMeuNumero(req, caminho, corpo, u) {
  const m = req.method;
  let r;
  if (caminho === '/api/whatsapp/meu-numero' && m === 'GET') {
    const liberado = qrPessoalLigado();
    const numeros = await linhas(`${SELECT_NUMERO} WHERE n.funcao = 'pessoal' AND n.usuario_id = $1 ORDER BY n.criado_em, n.id`, [u.id]);
    return [200, { liberado, pode: podeLigarMeuWhatsapp(u), limite_atingido: liberado && await pessoaisEmUso() >= await limitePessoais(),
      numeros: (await comDestino(numeros, u)).map((n) => apresentar(n, req, false, u)) }];
  }
  if (caminho === '/api/whatsapp/meu-numero' && m === 'POST') {
    exigirPoderLigar(u);
    if (!qrPessoalLigado()) falha(409, 'O número por QR Code ainda não está liberado neste servidor.');
    await conferirMaximo();
    // só nome e cor vêm da tela; o resto é sempre este (e o telefone vem do celular que ler o QR)
    const numero = await inserirNumero(u, req, {
      nome: texto(corpo.nome, { campo: 'o nome do número', max: 60, obrigatorio: true }), cor: corValida(corpo.cor, '#3f3f46'),
      telefone: null, prov: 'baileys', fn: { funcao: 'pessoal', limite: null, iguais: null }, campos: {},
      conferir: () => conferirLimitePessoais(),
    });
    return [201, { numero: await verNumero(u, numero.id, req, false) }];
  }
  if ((r = caminho.match(/^\/api\/whatsapp\/meu-numero\/(\d+)$/)) && m === 'PATCH') {
    exigirPoderLigar(u);
    const id = Number(r[1]);
    const atual = await meuNumero(id, u);
    if (corpo.ativo !== undefined && !booleano(corpo.ativo)) falha(400, 'Para desativar, use "Desativar".');
    const nome = corpo.nome !== undefined ? texto(corpo.nome, { campo: 'o nome do número', max: 60, obrigatorio: true }) : atual.nome;
    const reativar = corpo.ativo !== undefined && !atual.ativo;
    if (reativar) await conferirMaximo();
    await transacao(async () => {
      if (reativar) {
        await conferirLimitePessoais(id);
        // o telefone deste cadastro pode ter passado para outro enquanto ele estava desativado
        await conferirTelefone(u.conta_id, atual.provedor === 'baileys' ? atual.telefone_conectado : atual.telefone, id);
      }
      await query('UPDATE wa_numeros SET nome = $2, cor = $3, ativo = $4 WHERE id = $1', [id, nome, corValida(corpo.cor, atual.cor), atual.ativo || reativar])
        .catch((e) => { if (e.code === '23505') falha(409, 'Já existe um número com esse nome.'); throw e; });
    });
    await registrarAuditoria({ usuario: u, acao: 'whatsapp.numero.editar', entidade: 'wa_numero', entidadeId: id, req });
    return [200, { numero: await verNumero(u, id, req, false) }];
  }
  // o destino do próprio número: só sugere o quadro no "Criar cartão". Vale para a pessoa dele, com qualquer cargo
  if ((r = caminho.match(/^\/api\/whatsapp\/meu-numero\/(\d+)\/destino$/)) && m === 'PUT') {
    const id = Number(r[1]);
    const n = await linha("SELECT * FROM wa_numeros WHERE id = $1 AND funcao = 'pessoal'", [id]);
    if (!n || n.usuario_id == null || n.usuario_id !== u.id) falha(404, 'Número não encontrado.');
    await salvarDestino(u, n, corpo, req);
    return [200, { numero: await verNumero(u, id, req, false) }];
  }
  if ((r = caminho.match(/^\/api\/whatsapp\/meu-numero\/(\d+)\/conectar$/)) && m === 'POST') {
    exigirPoderLigar(u);
    const n = await meuNumero(Number(r[1]), u);
    if (!n.ativo) falha(409, 'Ligue o número antes de conectar.');
    return [200, await ligarPorQr(u, n)];
  }
  // desativar o próprio vale mesmo sem a permissão (quem a perdeu precisa poder desligar)
  if ((r = caminho.match(/^\/api\/whatsapp\/meu-numero\/(\d+)$/)) && m === 'DELETE') {
    return [200, await desativarNumero(u, await meuNumero(Number(r[1]), u), req)];
  }
  return null;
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
  if (caminho.startsWith('/api/whatsapp/meu-numero')) return rotasMeuNumero(req, caminho, corpo, u);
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
    const lista = provedores().map((id) => ({ id, nome: PROVEDORES_CONEXAO[id].label, dica: PROVEDORES_CONEXAO[id].hint,
      campos: PROVEDORES_CONEXAO[id].fields.map((f) => ({ key: f.key, label: f.label, secret: f.secret, required: f.required, placeholder: f.placeholder })) }));
    const pode = podeCadastrar(u);
    // o pessoal de outra pessoa só aparece para quem cadastra números
    if (!pode) numeros = numeros.filter((n) => !deOutraPessoa(n, u));
    const qr = qrPessoalLigado() && pode ? { limite_pessoais_qr: await limitePessoais(), pessoais_qr_em_uso: await pessoaisEmUso() } : {};
    return [200, { numeros: (await comDestino(numeros, u)).map((n) => apresentar(n, req, pode, u)), provedores: lista, pode_cadastrar: pode, ...qr }];
  }

  if (caminho === '/api/whatsapp/numeros/limite' && m === 'PUT') {
    exigirDono(u);
    const limite = inteiro(corpo.limite_pessoais_qr, { campo: 'o limite de números pessoais', min: 0, max: MAX_NUMEROS });
    const antes = await limitePessoais();
    await query('INSERT INTO wa_conexoes (max_pessoais_qr) VALUES ($1) ON CONFLICT (conta_id) DO UPDATE SET max_pessoais_qr = EXCLUDED.max_pessoais_qr', [limite]);
    if (limite !== antes) await registrarAuditoria({ usuario: u, acao: 'whatsapp.numero.limite', entidade: 'wa_numero', entidadeId: null, antes: { limite_pessoais_qr: antes }, depois: { limite_pessoais_qr: limite }, req });
    return [200, { limite_pessoais_qr: limite, pessoais_qr_em_uso: await pessoaisEmUso() }];
  }

  if (caminho === '/api/whatsapp/numeros' && m === 'POST') {
    exigirCadastrar(u);
    await conferirMaximo();
    const nome = texto(corpo.nome, { campo: 'o nome do número', max: 60, obrigatorio: true });
    const cor = /^#[0-9a-fA-F]{6}$/.test(String(corpo.cor || '')) ? corpo.cor : '#3f3f46';
    let telefone = corpo.telefone ? String(corpo.telefone).replace(/\D/g, '') : null;
    if (telefone && !/^[0-9]{8,15}$/.test(telefone)) falha(400, 'Telefone: DDI + DDD + número, só dígitos.');
    const prov = opcao(corpo.provedor, provedores(), { campo: 'o provedor', padrao: 'simulador' });
    if (prov === 'baileys') telefone = null; // vem do celular que ler o QR
    if (prov === 'simulador' && process.env.NODE_ENV === 'production') falha(400, 'Simulador não existe em produção: escolha um provedor.');
    const fn = lerFuncao(corpo);
    await conferirPessoal(corpo, fn.funcao, null, u);
    conferirQr(prov, fn.funcao);
    await conferirTelefone(u.conta_id, telefone);
    const numero = await inserirNumero(u, req, { nome, cor, telefone, prov, fn, campos: corpo.campos, setores: corpo.setores,
      conferir: prov === 'baileys' ? () => conferirLimitePessoais() : null });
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
    const prov = corpo.provedor !== undefined ? opcao(corpo.provedor, provedores(atual.provedor), { campo: 'o provedor' }) : atual.provedor;
    // por QR, o telefone vem do celular que leu; até ler, fica vazio
    if (prov === 'baileys') telefone = atual.provedor === 'baileys' ? atual.telefone : null;
    // trocou de provedor: as credenciais do anterior não servem (nem abririam: o contexto tem o provedor)
    const config = corpo.campos !== undefined || prov !== atual.provedor
      ? montarConfig(u.conta_id, id, prov, prov === atual.provedor ? atual.config : {}, corpo.campos) : atual.config;
    const fn = lerFuncao(corpo, atual);
    await conferirPessoal(corpo, fn.funcao, atual, u);
    conferirQr(prov, fn.funcao);
    if (atual.provedor === 'baileys' && atual.funcao !== 'pessoal' && fn.funcao === 'pessoal') falha(409, 'Número ligado por QR Code não vira pessoal. Desative este e ligue o seu em "Ligar meu WhatsApp".');
    if (ativo && (telefone !== atual.telefone || !atual.ativo) && prov !== 'baileys') await conferirTelefone(u.conta_id, telefone, id);
    const eraQr = atual.provedor === 'baileys' && atual.ativo;
    const ficaQr = prov === 'baileys' && ativo;
    await transacao(async () => {
      if (ficaQr && !eraQr) {
        await conferirLimitePessoais(id);
        // o que ele leu antes pode estar hoje em outro cadastro: religaria, e o de lá cairia na próxima queda
        await conferirTelefone(u.conta_id, atual.telefone_conectado, id);
      }
      await query(`UPDATE wa_numeros SET nome = $2, cor = $3, telefone = $4, ativo = $5, provedor = $6, config = $7,
        funcao = $8, limite_hora = $9, max_textos_iguais = $10,
        envia_automacao = CASE WHEN $8 = 'pessoal' OR $6 = 'baileys' THEN false ELSE envia_automacao END,
        destino_fluxo_id = CASE WHEN $8 = 'pessoal' AND funcao <> 'pessoal' THEN NULL ELSE destino_fluxo_id END,
        destino_fase_id = CASE WHEN $8 = 'pessoal' AND funcao <> 'pessoal' THEN NULL ELSE destino_fase_id END,
        destino_auto = CASE WHEN $8 = 'pessoal' AND funcao <> 'pessoal' THEN NULL ELSE destino_auto END, usuario_id = CASE WHEN $8 = 'pessoal' AND funcao <> 'pessoal' THEN $11::int ELSE usuario_id END,
        conectado = CASE WHEN $6 <> provedor OR NOT $5 THEN false ELSE conectado END, situacao = CASE WHEN $6 = 'baileys' THEN situacao END,
        ultimo_erro = CASE WHEN $6 = 'baileys' THEN ultimo_erro END WHERE id = $1`,
      [id, nome, cor, telefone, ativo, prov, JSON.stringify(config), fn.funcao, fn.limite, fn.iguais, u.id])
        .catch((e) => { if (e.code === '23505') falha(409, 'Já existe um número com esse nome.'); throw e; });
      if (fn.funcao === 'pessoal') await gravarSetores(id, []);
      else if (corpo.setores !== undefined) await gravarSetores(id, corpo.setores);
    });
    await registrarAuditoria({ usuario: u, acao: 'whatsapp.numero.editar', entidade: 'wa_numero', entidadeId: id, req });
    // desativou ou trocou de provedor: só depois de gravado, para a conexão não voltar sozinha
    const saida = atual.provedor === 'baileys' && !ficaQr ? await desconectarQr(u, id, req) : {};
    return [200, { numero: await verNumero(u, id, req), ...saida }];
  }

  // destino dos contatos novos da Organização e dos extras: muda o que o CRM faz sozinho, então é só do dono (a regra do CRM)
  if ((r = caminho.match(/^\/api\/whatsapp\/numeros\/(\d+)\/destino$/)) && m === 'PUT') {
    exigirDono(u);
    const id = Number(r[1]);
    const atual = await linha('SELECT * FROM wa_numeros WHERE id = $1', [id]);
    if (!atual || deOutraPessoa(atual, u)) falha(404, 'Número não encontrado.');
    if (atual.funcao === 'pessoal') falha(409, 'O destino do número pessoal é escolhido pela própria pessoa, em "Meu WhatsApp".');
    await salvarDestino(u, atual, corpo, req);
    return [200, { numero: await verNumero(u, id, req) }];
  }

  if ((r = caminho.match(/^\/api\/whatsapp\/numeros\/(\d+)$/)) && m === 'DELETE') {
    exigirCadastrar(u);
    const id = Number(r[1]);
    const atual = await linha('SELECT id, principal, provedor FROM wa_numeros WHERE id = $1', [id]);
    if (!atual) falha(404, 'Número não encontrado.');
    if (atual.principal) falha(409, 'A Organização é o número principal e não pode ser desativada. Para desconectar, use Integrações › WhatsApp.');
    return [200, await desativarNumero(u, atual, req)]; // para voltar: PATCH { ativo: true }
  }

  // QR Code: no pessoal, só a própria pessoa, com qualquer cargo; no extra da Organização, quem cadastra números. POST até
  // para consultar: a resposta traz o QR, que não pode ficar em cache nem ao alcance de token de API.
  if ((r = caminho.match(/^\/api\/whatsapp\/numeros\/(\d+)\/qr\/consultar$/)) && m === 'POST') {
    return [200, doQr(u, await exigirQr(Number(r[1]), u))];
  }
  if ((r = caminho.match(/^\/api\/whatsapp\/numeros\/(\d+)\/sair$/)) && m === 'POST') {
    const n = await exigirQr(Number(r[1]), u);
    const saida = await desconectarQr(u, n.id, req);
    const preso = await soltarTelefone(n);
    return [200, { ...doQr(u, n), ...saida, preso }];
  }

  // conectar: o simulador liga na hora; os gateways são conferidos no provedor; por QR, devolve o QR ou a sessão que religou
  if ((r = caminho.match(/^\/api\/whatsapp\/numeros\/(\d+)\/conectar$/)) && m === 'POST') {
    exigirCadastrar(u);
    const id = Number(r[1]);
    const n = await provedorDoNumero(u.conta_id, id);
    if (!n) falha(404, 'Número não encontrado.');
    if (n.principal) falha(409, 'A Organização conecta em Integrações › WhatsApp.');
    const pessoal = await numeroPessoal(id);
    if (pessoal && pessoal.usuario_id !== u.id) falha(403, 'Este é o número pessoal de outra pessoa: só ela conecta.');
    if (!n.ativo) falha(409, 'Ligue o número antes de conectar.');
    if (n.provedor === 'baileys') return [200, await ligarPorQr(u, { id, funcao: pessoal ? 'pessoal' : 'geral' })];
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
