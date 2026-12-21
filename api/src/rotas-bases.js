// Rotas das bases de clientes e processos (E09): campos personalizados, importação do Infinitum e busca por OAB.
//  - GET  /api/bases/campos?alvo=cliente|processo        campos ativos (quem não vê valores em R$ não recebe os de moeda)
//  - PATCH /api/clientes/:id/valores, /api/processos/:id/valores   grava valores dos campos (processo: só advogado)
//  - POST /api/bases/importar-infinitum/previa           só o responsável: confere o arquivo SEM gravar
//  - POST /api/bases/importar-infinitum                  só o responsável: grava (precisa de confirmar: true)
//  - POST /api/bases/oab/buscar, GET /api/bases/oab/busca, POST /api/bases/oab/cadastrar   (advogado; só o DJEN)
// A importação não altera o que já existe (cliente com o mesmo código de origem ou CPF/CNPJ; processo com o mesmo
// código ou número): rodar duas vezes não duplica. Gravação toda numa transação: ou entra tudo, ou nada.
import crypto from 'node:crypto';
import { foraDoContexto, linha, linhas, query, transacao } from './db.js';
import { ErroHttp, falha, inteiro, texto } from './http.js';
import { ehJuridico, exigirAdvogado, exigirDono, exigirMembro } from './auth.js';
import { registrarAuditoria } from './auditoria.js';
import { hoje } from './datas.js';
import { consultarComunicacoes, normalizarComunicacao } from './djen.js';
import { calcularSemValores, escondeValores } from './fluxos.js';
import { permissoesDe } from './rotas-cobranca.js';
import { cadastrar } from './rotas-processos.js';
import {
  agruparPorProcesso, chavesDesconhecidas, lerArquivoImportacao, periodoAnterior, validarPeriodo, validarValores,
} from './bases.js';

const ALVOS = ['cliente', 'processo'];
const TABELA = { cliente: 'clientes', processo: 'processos' };
const auditar = (u, req, acao, entidade, entidadeId, depois = null) => registrarAuditoria({ usuario: u, acao, entidade, entidadeId, depois, req });

async function prepararPermissao(u) {
  if (u.__semValores === undefined) u.__semValores = calcularSemValores(u, await permissoesDe(u));
}
const camposDo = (alvo) => linhas('SELECT id, chave, rotulo, tipo, opcoes, ajuda, ativo FROM fluxo_campos WHERE alvo = $1 ORDER BY rotulo, id', [alvo]);

/** Valores de um cliente/processo para quem pede: sem os campos de moeda se o cargo não vê valores. */
export async function valoresVisiveis(u, alvo, valores) {
  await prepararPermissao(u);
  if (!escondeValores(u) || !valores) return valores || {};
  const moedas = new Set((await camposDo(alvo)).filter((c) => c.tipo === 'moeda').map((c) => c.chave));
  return Object.fromEntries(Object.entries(valores).filter(([k]) => !moedas.has(k)));
}

// ---------- importação ----------
function tratar(fn) {
  try { return { ok: fn() }; } catch (e) { if (e instanceof ErroHttp) return { erro: e.message }; throw e; }
}

async function planejar(arquivo) {
  const { clientes, processos, problemas } = lerArquivoImportacao(arquivo);
  const totalC = clientes.length + problemas.clientes.length;
  const totalP = processos.length + problemas.processos.length;
  const [camposC, camposP] = [await camposDo('cliente'), await camposDo('processo')];
  const faltando = { cliente: chavesDesconhecidas(clientes, camposC), processo: chavesDesconhecidas(processos, camposP) };

  const origensC = clientes.map((c) => c.origem_id);
  const docs = clientes.map((c) => c.cpf_cnpj).filter(Boolean);
  const jaC = await linhas('SELECT id, origem_id, cpf_cnpj FROM clientes WHERE origem_id = ANY($1) OR cpf_cnpj = ANY($2)', [origensC, docs]);
  const porOrigemC = new Map(jaC.filter((c) => c.origem_id).map((c) => [c.origem_id, c.id]));
  const porDocC = new Map(jaC.filter((c) => c.cpf_cnpj).map((c) => [c.cpf_cnpj, c.id]));

  const novosC = []; const existentesC = []; const mapaCliente = new Map(); // origem_id → id (existente) ou {novo: origem}
  const docNovo = new Map();
  for (const c of clientes) {
    if (porOrigemC.has(c.origem_id)) { existentesC.push(c.origem_id); mapaCliente.set(c.origem_id, porOrigemC.get(c.origem_id)); continue; }
    if (c.cpf_cnpj && porDocC.has(c.cpf_cnpj)) { existentesC.push(c.origem_id); mapaCliente.set(c.origem_id, porDocC.get(c.cpf_cnpj)); continue; }
    if (c.cpf_cnpj && docNovo.has(c.cpf_cnpj)) { existentesC.push(c.origem_id); mapaCliente.set(c.origem_id, { novo: docNovo.get(c.cpf_cnpj) }); continue; }
    const v = tratar(() => validarValores(camposC, c.valores));
    if (v.erro) { problemas.clientes.push({ ref: c.origem_id, motivo: v.erro }); continue; }
    novosC.push({ ...c, definir: v.ok.definir });
    mapaCliente.set(c.origem_id, { novo: c.origem_id });
    if (c.cpf_cnpj) docNovo.set(c.cpf_cnpj, c.origem_id);
  }

  const numeros = processos.map((p) => p.cnj.limpo);
  const jaP = await linhas('SELECT id, origem_id, numero_limpo FROM processos WHERE origem_id = ANY($1) OR numero_limpo = ANY($2)', [processos.map((p) => p.origem_id), numeros]);
  const origemP = new Set(jaP.map((p) => p.origem_id).filter(Boolean));
  const numeroP = new Set(jaP.map((p) => p.numero_limpo));
  const emails = [...new Set(processos.map((p) => p.responsavel_email).filter(Boolean))];
  const equipe = emails.length ? await linhas('SELECT id, lower(email) AS email FROM usuarios WHERE ativo AND lower(email) = ANY($1)', [emails]) : [];
  const porEmail = new Map(equipe.map((e) => [e.email, e.id]));

  const novosP = []; let existentesP = 0; let semCliente = 0; let semResponsavel = 0; let recompostos = 0;
  const numeroNovo = new Set();
  for (const p of processos) {
    if (origemP.has(p.origem_id) || numeroP.has(p.cnj.limpo)) { existentesP++; continue; }
    if (numeroNovo.has(p.cnj.limpo)) { problemas.processos.push({ ref: p.origem_id, motivo: 'número repetido no arquivo' }); continue; }
    const v = tratar(() => validarValores(camposP, p.valores));
    if (v.erro) { problemas.processos.push({ ref: p.origem_id, motivo: v.erro }); continue; }
    numeroNovo.add(p.cnj.limpo);
    const clientesDoProc = [...new Set(p.cliente_origem_ids.map((o) => mapaCliente.get(o)).filter((x) => x !== undefined)
      .map((x) => (typeof x === 'object' ? `n:${x.novo}` : `e:${x}`)))];
    if (!clientesDoProc.length) semCliente++;
    if (p.responsavel_email && !porEmail.has(p.responsavel_email)) semResponsavel++;
    if (p.cnj.recomposto) recompostos++;
    novosP.push({ ...p, definir: v.ok.definir, clientesDoProc, responsavel_id: porEmail.get(p.responsavel_email) ?? null });
  }
  const prev = {
    clientes: { no_arquivo: totalC, novos: novosC.length, ja_existem: existentesC.length, com_aviso: novosC.filter((c) => c.aviso).length, com_problema: problemas.clientes.length },
    processos: { no_arquivo: totalP, novos: novosP.length, ja_existem: existentesP, sem_cliente_ligado: semCliente, responsavel_nao_achado: semResponsavel, numero_recomposto: recompostos, com_problema: problemas.processos.length },
    campos_faltando: faltando,
    problemas: { clientes: problemas.clientes.slice(0, 100), processos: problemas.processos.slice(0, 100) },
    pode_gravar: !faltando.cliente.length && !faltando.processo.length && (novosC.length + novosP.length) > 0,
    motivo_bloqueio: faltando.cliente.length || faltando.processo.length ? 'Faltam campos personalizados: importe o modelo de campos (ou crie os campos) antes.'
      : (novosC.length + novosP.length) === 0 ? 'Não há nada novo para gravar.' : null,
  };
  return { prev, novosC, novosP };
}

async function gravarImportacao(plano, u) {
  const ids = new Map(); // origem_id do cliente novo → id
  return transacao(async () => {
    for (const c of plano.novosC) {
      const r = await linha(`INSERT INTO clientes (nome, tipo_pessoa, cpf_cnpj, telefone, email, observacoes, valores, origem_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [c.nome, c.tipo_pessoa, c.cpf_cnpj, c.telefone, c.email, c.observacoes, JSON.stringify(c.definir), c.origem_id]);
      ids.set(c.origem_id, r.id);
    }
    for (const p of plano.novosP) {
      const r = await linha(`INSERT INTO processos (numero_cnj, numero_limpo, tribunal, segmento, orgao_julgador, valor_causa, data_ajuizamento,
          anotacoes, valores, origem_id, responsavel_id, monitorar)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
      [p.cnj.formatado, p.cnj.limpo, p.cnj.tribunal, p.cnj.segmento, p.orgao_julgador, p.valor_causa, p.data_ajuizamento, p.anotacoes,
        JSON.stringify(p.definir), p.origem_id, p.responsavel_id ?? u.id, !!p.cnj.tribunal]);
      await query('UPDATE intimacoes SET processo_id = $1 WHERE numero_limpo = $2 AND processo_id IS NULL', [r.id, p.cnj.limpo]);
      for (const ref of p.clientesDoProc) {
        const clienteId = ref.startsWith('n:') ? ids.get(ref.slice(2)) : Number(ref.slice(2));
        if (!clienteId) continue;
        await query(`INSERT INTO processo_clientes (processo_id, cliente_id, polo, whatsapp_consulta) VALUES ($1, $2, 'ativo', false)
          ON CONFLICT (processo_id, cliente_id) DO NOTHING`, [r.id, clienteId]);
      }
    }
    return { clientes: plano.novosC.length, processos: plano.novosP.length };
  });
}

// ---------- busca por OAB (só o DJEN, que é público) ----------
const buscas = new Map(); // conta_id → busca em andamento ou a última concluída (fica na memória; some ao reiniciar)
const MAX_BUSCAS_JUNTAS = 3;
const VALIDADE_MS = 60 * 60 * 1000; // a busca pronta fica na memória por 1 hora

function iniciarBusca(u, { numero, uf, inicio, fim }) {
  const antiga = buscas.get(u.conta_id);
  if (antiga?.estado === 'buscando') falha(409, 'Já há uma busca em andamento. Espere terminar.');
  if ([...buscas.values()].filter((b) => b.estado === 'buscando').length >= MAX_BUSCAS_JUNTAS) falha(429, 'O sistema está atendendo muitas buscas. Tente em alguns minutos.');
  const b = { id: crypto.randomUUID(), estado: 'buscando', oab: { numero, uf }, periodo: { inicio, fim }, iniciada_em: Date.now(), itens: [], completo: null, erro: null, usuario_id: u.id };
  buscas.set(u.conta_id, b);
  // roda fora do contexto da requisição (não usa o banco): a fila do DJEN é única e respeita o limite de consultas
  foraDoContexto(() => setImmediate(() => {
    consultarComunicacoes({ numeroOab: numero, ufOab: uf, inicio, fim })
      .then((r) => { b.itens = agruparPorProcesso(r.itens.map(normalizarComunicacao)); b.completo = r.completo; b.estado = 'pronta'; })
      .catch((e) => { b.estado = 'erro'; b.erro = e.message || 'Falha ao consultar o DJEN.'; });
  }));
  return b;
}

async function apresentarBusca(b) {
  const base = { id: b.id, estado: b.estado, oab: b.oab, periodo: b.periodo, erro: b.erro };
  if (b.estado !== 'pronta') return base;
  const ja = new Set((await linhas('SELECT numero_limpo FROM processos WHERE numero_limpo = ANY($1)', [b.itens.map((i) => i.numero_limpo)])).map((x) => x.numero_limpo));
  const oabMonitorada = !!(await linha('SELECT 1 FROM oabs_monitoradas WHERE numero = $1 AND uf = $2', [b.oab.numero, b.oab.uf]));
  return {
    ...base, completo: b.completo, oab_monitorada: oabMonitorada, anterior: periodoAnterior(b.periodo.inicio),
    processos: b.itens.slice(0, 2000).map((i) => ({ ...i, ja_cadastrado: ja.has(i.numero_limpo) })),
    cortado: b.itens.length > 2000,
  };
}

// ---------- roteador ----------
export async function rotasBases(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;

  if (caminho === '/api/bases/campos' && m === 'GET') {
    const alvo = params.get('alvo');
    if (!ALVOS.includes(alvo)) falha(400, 'Informe o alvo: cliente ou processo.');
    await prepararPermissao(u);
    const campos = (await camposDo(alvo)).filter((c) => c.ativo && !(c.tipo === 'moeda' && escondeValores(u)));
    return [200, { campos }];
  }

  if ((r = caminho.match(/^\/api\/(clientes|processos)\/(\d+)\/valores$/)) && m === 'GET') {
    const alvo = r[1] === 'clientes' ? 'cliente' : 'processo';
    if (alvo === 'processo' && !ehJuridico(u)) falha(403, 'Sem acesso aos dados jurídicos.');
    const atual = await linha(`SELECT valores FROM ${TABELA[alvo]} WHERE id = $1`, [Number(r[2])]);
    if (!atual) falha(404, alvo === 'cliente' ? 'Cliente não encontrado.' : 'Processo não encontrado.');
    return [200, { valores: await valoresVisiveis(u, alvo, atual.valores) }];
  }

  if ((r = caminho.match(/^\/api\/(clientes|processos)\/(\d+)\/valores$/)) && m === 'PATCH') {
    const alvo = r[1] === 'clientes' ? 'cliente' : 'processo';
    if (alvo === 'processo') exigirAdvogado(u);
    const id = Number(r[2]);
    const atual = await linha(`SELECT id, valores FROM ${TABELA[alvo]} WHERE id = $1`, [id]);
    if (!atual) falha(404, alvo === 'cliente' ? 'Cliente não encontrado.' : 'Processo não encontrado.');
    await prepararPermissao(u);
    const campos = await camposDo(alvo);
    const bloquear = escondeValores(u) ? campos.filter((c) => c.tipo === 'moeda').map((c) => c.chave) : [];
    const { definir, apagar } = validarValores(campos, corpo.valores, { bloquear });
    const novos = { ...atual.valores, ...definir };
    for (const k of apagar) delete novos[k];
    await query(`UPDATE ${TABELA[alvo]} SET valores = $2${alvo === 'cliente' ? ', atualizado_em = now()' : ''} WHERE id = $1`, [id, JSON.stringify(novos)]);
    await auditar(u, req, `${alvo}.valores`, alvo, id, { campos: [...Object.keys(definir), ...apagar] });
    return [200, { valores: await valoresVisiveis(u, alvo, novos) }];
  }

  if (caminho === '/api/bases/importar-infinitum/previa' && m === 'POST') {
    exigirDono(u);
    const { prev } = await planejar(corpo.arquivo);
    return [200, { previa: prev }];
  }
  if (caminho === '/api/bases/importar-infinitum' && m === 'POST') {
    exigirDono(u);
    if (corpo.confirmar !== true) falha(400, 'Confirme a importação depois de ver a prévia (confirmar: true).');
    const plano = await planejar(corpo.arquivo);
    if (!plano.prev.pode_gravar) falha(409, plano.prev.motivo_bloqueio || 'Nada a gravar.');
    const feito = await gravarImportacao(plano, u);
    await auditar(u, req, 'importacao.infinitum', 'importacao', null, feito);
    return [201, { importado: feito, previa: plano.prev }];
  }

  if (caminho === '/api/bases/oab/buscar' && m === 'POST') {
    exigirAdvogado(u);
    const numero = String(texto(corpo.numero, { campo: 'o número da OAB', max: 12, obrigatorio: true })).replace(/\D/g, '').replace(/^0+/, '');
    const uf = String(texto(corpo.uf, { campo: 'a UF da OAB', max: 2, obrigatorio: true })).toUpperCase();
    if (!numero || !/^[A-Z]{2}$/.test(uf)) falha(400, 'Informe o número da OAB (só dígitos) e a UF (duas letras).');
    const { inicio, fim } = validarPeriodo(corpo.inicio, corpo.fim, hoje());
    const b = iniciarBusca(u, { numero, uf, inicio, fim });
    return [202, { busca: await apresentarBusca(b) }];
  }
  if (caminho === '/api/bases/oab/busca' && m === 'GET') {
    exigirAdvogado(u);
    const b = buscas.get(u.conta_id);
    if (!b || Date.now() - b.iniciada_em > VALIDADE_MS) return [200, { busca: null }];
    return [200, { busca: await apresentarBusca(b) }];
  }
  if (caminho === '/api/bases/oab/cadastrar' && m === 'POST') {
    exigirAdvogado(u);
    const numeros = Array.isArray(corpo.numeros) ? [...new Set(corpo.numeros.map((n) => String(n).replace(/\D/g, '')))] : [];
    if (!numeros.length) falha(400, 'Marque pelo menos um processo.');
    if (numeros.length > 200) falha(400, 'Cadastre no máximo 200 processos por vez.');
    const b = buscas.get(u.conta_id);
    if (!b || b.estado !== 'pronta') falha(409, 'Faça a busca antes de cadastrar.');
    const achados = new Set(b.itens.map((i) => i.numero_limpo));
    const responsavel = corpo.responsavel_id == null ? u.id : await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }), u.conta_id);
    const resultado = { cadastrados: [], repetidos: [], fora_da_busca: [] };
    for (const n of numeros) {
      if (!achados.has(n)) { resultado.fora_da_busca.push(n); continue; }
      try {
        const p = await cadastrar(n, u, { responsavel_id: responsavel });
        resultado.cadastrados.push({ id: p.id, numero: n });
      } catch (e) {
        if (e.code !== '23505' && !(e instanceof ErroHttp && e.status === 409)) throw e;
        resultado.repetidos.push(n);
      }
    }
    await auditar(u, req, 'processo.cadastro_por_oab', 'processo', null, { oab: `${b.oab.numero}/${b.oab.uf}`, cadastrados: resultado.cadastrados.length });
    return [201, resultado];
  }
  return null;
}
