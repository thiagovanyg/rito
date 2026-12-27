// Ativação (E10): quando o contrato é assinado, o cartão passa do CRM para a Ativação e o Rito faz o resto sozinho:
//   • cadastra (ou atualiza) o cliente e abre o caso, a partir dos dados do cartão — sem duplicar CPF;
//   • pede ao cliente os documentos certos para o tipo de ação (lista configurável) e acompanha o que já chegou.
// A configuração fica em ativacao_config (um registro por escritório). As duas etapas são passos das automações
// ("Cadastrar cliente e caso", "Pedir os documentos"), então o escritório decide em que fase cada uma acontece.
import { linha, linhas, query } from './db.js';
import { falha } from './http.js';
import { cnpjValido, cpfValido } from './sigilo.js';
import { dataValida } from './datas.js';

export async function lerConfigAtivacao() {
  const c = await linha('SELECT * FROM ativacao_config');
  return c || { campo_nome: null, campo_tipo_cliente: null, campo_cpf: 'cpf', campo_cnpj: null, campo_email: null, campo_telefone: 'whatsapp', campo_tipo_acao: null, campo_documentos: null, listas: {} };
}

const soDigitos = (v) => String(v ?? '').replace(/\D/g, '');
const textoDe = (v) => (Array.isArray(v) ? String(v[0] ?? '') : v && typeof v === 'object' ? '' : String(v ?? '')).trim();

/** Lista limpa: até 40 tipos de ação, cada um com até 60 documentos de até 120 letras; "*" vale para qualquer tipo. */
export function limparListas(entrada) {
  if (entrada === null || typeof entrada !== 'object' || Array.isArray(entrada)) falha(400, 'As listas de documentos estão em formato inválido.');
  const saida = {};
  const tipos = Object.keys(entrada);
  if (tipos.length > 40) falha(400, 'No máximo 40 tipos de ação.');
  for (const tipo of tipos) {
    const nome = String(tipo).trim().slice(0, 80);
    if (!nome) continue;
    const docs = Array.isArray(entrada[tipo]) ? entrada[tipo] : String(entrada[tipo] ?? '').split('\n');
    const limpos = [...new Set(docs.map((d) => String(d).trim().slice(0, 120)).filter(Boolean))];
    if (limpos.length > 60) falha(400, `"${nome}" tem documentos demais (máximo 60).`);
    if (limpos.length) saida[nome] = limpos;
  }
  return saida;
}

export const documentosDoTipo = (cfg, tipo) => {
  const listas = cfg.listas || {};
  const chave = Object.keys(listas).find((k) => k.toLowerCase() === String(tipo || '').toLowerCase());
  return [...new Set([...(listas['*'] || []), ...(chave && chave !== '*' ? listas[chave] : [])])];
};

const EMPRESA = /^\s*(pj\b|empresa|pessoa\s+jur[ií]dica)/i;

/**
 * Pessoa física ou empresa, e o documento certo de cada uma. Vale a escolha feita no cartão; sem ela, o documento
 * preenchido decide. O campo que não é do tipo escolhido é ignorado (pode ter sobrado de uma troca de escolha).
 */
export function pessoaDoCartao(valores, cfg) {
  const tipo = cfg.campo_tipo_cliente ? textoDe(valores[cfg.campo_tipo_cliente]) : '';
  const cpf = soDigitos(valores[cfg.campo_cpf]); // este campo também aceita CNPJ, para quem usa um campo só
  const cnpj = cfg.campo_cnpj ? soDigitos(valores[cfg.campo_cnpj]) : '';
  const pj = tipo ? EMPRESA.test(tipo) : cpf.length === 14 || (!cpf && !!cnpj);
  if (pj) {
    const doc = cnpj || (cpf.length === 14 ? cpf : '');
    if (!doc) falha(409, 'O cartão está como Pessoa Jurídica, mas sem CNPJ. Preencha o CNPJ e tente de novo.');
    if (!cnpjValido(doc)) falha(409, 'O CNPJ do cartão não é válido. Corrija o campo e tente de novo.');
    return { tipo_pessoa: 'PJ', doc };
  }
  if (tipo && cpf.length === 14) falha(409, 'O cartão está como Pessoa Física, mas com um CNPJ no campo do CPF. Corrija e tente de novo.');
  if (cpf && cpf.length !== 11) falha(409, 'O CPF/CNPJ do cartão não tem 11 nem 14 números. Corrija o campo e tente de novo.');
  if (cpf && !cpfValido(cpf)) falha(409, 'O CPF do cartão não é válido. Corrija o campo e tente de novo.');
  return { tipo_pessoa: 'PF', doc: cpf };
}

/**
 * Qualificação que o cartão traz (campos do modelo do escritório, pela chave). Endereço sem a rua não é montado: sairia
 * pela metade na petição. Empresa só leva o endereço.
 */
export function qualificacaoDoCartao(v, tipoPessoa) {
  const de = (chave, max = 100) => textoDe(v[chave]).slice(0, max) || null;
  const cep = soDigitos(v.cep);
  const cidade = [de('cidade'), de('uf')].filter(Boolean).join('/');
  const endereco = de('endereco', 200) && [de('endereco', 200), de('numero_complemento'), de('bairro'), cidade,
    cep.length === 8 ? `CEP ${cep.slice(0, 5)}-${cep.slice(5)}` : null].filter(Boolean).join(', ').slice(0, 400);
  if (tipoPessoa === 'PJ') return { endereco };
  const nascimento = de('data_nascimento');
  return { endereco, nacionalidade: de('nacionalidade'), estado_civil: de('estado_civil'), profissao: de('profissao'), rg: de('rg'),
    data_nascimento: dataValida(nascimento) ? nascimento : null };
}

/**
 * Cadastra ou atualiza o cliente do cartão e abre o caso. Reaproveita o cliente que já tem o mesmo CPF/CNPJ (ou o que o
 * cartão já tem ligado). Não apaga nada: só preenche o que está vazio na ficha. Devolve o que aconteceu.
 */
export async function cadastrarClienteDoCartao(card, cfg) {
  const v = card.valores || {};
  const { tipo_pessoa: tipoPessoa, doc } = pessoaDoCartao(v, cfg);
  const nome = ((cfg.campo_nome ? textoDe(v[cfg.campo_nome]) : '') || String(card.titulo || '').trim()).slice(0, 200);
  const telefone = soDigitos(v[cfg.campo_telefone]) || null;
  const email = cfg.campo_email ? textoDe(v[cfg.campo_email]).toLowerCase().slice(0, 200) || null : null;

  let cliente = card.cliente_id ? await linha('SELECT * FROM clientes WHERE id = $1', [card.cliente_id]) : null;
  if (!cliente && doc) cliente = await linha('SELECT * FROM clientes WHERE cpf_cnpj = $1', [doc]);
  let criadoCliente = false;
  if (cliente) {
    // o tipo só muda junto com o documento que faltava na ficha
    await query(`UPDATE clientes SET tipo_pessoa = CASE WHEN cpf_cnpj IS NULL AND $2::text IS NOT NULL THEN $5 ELSE tipo_pessoa END,
      cpf_cnpj = COALESCE(cpf_cnpj, $2), telefone = COALESCE(telefone, $3), email = COALESCE(email, $4), atualizado_em = now() WHERE id = $1`,
      [cliente.id, doc || null, telefone, email, tipoPessoa]);
  } else {
    if (!nome) falha(409, 'O cartão não tem nome para cadastrar o cliente.');
    // se outro cartão cadastrou o mesmo CPF no mesmo instante, usa o que ele cadastrou (sem duplicar e sem falhar)
    cliente = await linha(`INSERT INTO clientes (nome, tipo_pessoa, cpf_cnpj, telefone, email, responsavel_id) VALUES ($1, $2, $3, $4, $5, $6)
      ON CONFLICT (conta_id, cpf_cnpj) DO NOTHING RETURNING *`, [nome, tipoPessoa, doc || null, telefone, email, card.responsavel_id || null]);
    criadoCliente = !!cliente;
    if (!cliente) cliente = await linha('SELECT * FROM clientes WHERE cpf_cnpj = $1', [doc]);
  }
  // só quando a ficha é da mesma pessoa do cartão: um cliente escolhido à mão pode ter outro CPF
  if (criadoCliente || (doc && cliente.cpf_cnpj === doc)) {
    const q = Object.entries(qualificacaoDoCartao(v, tipoPessoa)).filter(([, x]) => x);
    if (q.length) {
      cliente = await linha(`UPDATE clientes SET ${q.map(([k], i) => `${k} = COALESCE(${k}, $${i + 2})`).join(', ')}, atualizado_em = now()
        WHERE id = $1 RETURNING *`, [cliente.id, ...q.map(([, x]) => x)]);
    }
  }

  let caso = card.caso_id ? await linha('SELECT * FROM casos WHERE id = $1', [card.caso_id]) : null;
  let criadoCaso = false;
  if (!caso) {
    const tipo = cfg.campo_tipo_acao ? textoDe(v[cfg.campo_tipo_acao]) : '';
    caso = await linha(`INSERT INTO casos (cliente_id, titulo, area, responsavel_id) VALUES ($1, $2, $3, $4) RETURNING *`,
      [cliente.id, `${cliente.nome}${tipo ? ` — ${tipo}` : ''}`.slice(0, 200), tipo || null, card.responsavel_id || null]);
    criadoCaso = true;
  }
  return { cliente, caso, criadoCliente, criadoCaso };
}

/** Anota os documentos da lista do tipo de ação no cartão (sem repetir os que já foram pedidos). */
export async function pedirDocumentosDoCartao(card, cfg) {
  const tipo = cfg.campo_tipo_acao ? textoDe((card.valores || {})[cfg.campo_tipo_acao]) : '';
  const nomes = documentosDoTipo(cfg, tipo);
  if (!nomes.length) return { nomes: [], novos: [], tipo };
  const novos = [];
  for (const nome of nomes) {
    const r = await linha('INSERT INTO card_documentos_pedidos (card_id, nome) VALUES ($1, $2) ON CONFLICT (conta_id, card_id, nome) DO NOTHING RETURNING nome', [card.id, nome]);
    if (r) novos.push(r.nome);
  }
  return { nomes, novos, tipo };
}

export const textoDaLista = async (cardId) => {
  const faltam = await linhas('SELECT nome FROM card_documentos_pedidos WHERE card_id = $1 AND NOT recebido ORDER BY id', [cardId]);
  return faltam.map((d) => `• ${d.nome}`).join('\n');
};

export const documentosPedidos = (cardId) => linhas(
  'SELECT id, nome, recebido, arquivo_id, recebido_em, criado_em FROM card_documentos_pedidos WHERE card_id = $1 ORDER BY id', [cardId]);
