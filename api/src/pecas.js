// Rotas do editor de peças: peças, versões, modelos, preferências de formatação e .docx.
// Só a equipe jurídica (advogados e estagiários). Peça de processo que a pessoa não vê também some (RLS, migração 020).
import { fusoAtual, linha, linhas, query } from './db.js';
import { falha, texto, inteiro, opcao } from './http.js';
import { exigirJuridico, exigirDono, exigirInscrito } from './auth.js';
import { registrarAuditoria } from './auditoria.js';
import { consultarLegislacaoSeHouver } from './legislacao.js';
import { extrairCitacoes } from './legislacao-citacoes.js';
import { validarDoc, camposPendentes, preencherCampos, dataExtenso, formatarDocumento, gerarDocx, mesclarConfig, validarConfig, CONFIG_PADRAO, FONTES, validarTimbrado, TIMBRADO_VAZIO } from './pecas-doc.js';
import { MODELOS_PADRAO } from './pecas-modelos.js';
import { importarArquivo, timbradoDoDocx } from './pecas-importar.js';
import { gerarPdf, pdfDisponivel } from './pecas-pdf.js';
import { escondeValores } from './fluxos.js';

// resposta em arquivo (o servidor envia os bytes em vez de JSON)
export const ARQUIVO = Symbol.for('rito.arquivo');
const arquivo = (nome, tipo, dados) => ({ [ARQUIVO]: true, nome, tipo, dados });

const TIPOS = ['inicial', 'contestacao', 'recurso', 'manifestacao', 'procuracao', 'contrato', 'peticao', 'outro'];
const SITUACOES = ['rascunho', 'revisao', 'pronta', 'protocolada', 'arquivada'];
const INTERVALO_VERSAO_MIN = 5; // guarda uma versão a cada 5 min de edição (ou quando outra pessoa edita)

// timbrado do escritório (uma linha por conta); sem linha, o documento sai sem timbrado, como sempre saiu
export const lerTimbrado = async () => {
  const t = await linha('SELECT modo, imagem_pagina, imagem_topo, imagem_rodape, aparece FROM pecas_timbrado');
  return t || null;
};
// só dono e advogado mudam o timbrado (assistente, estagiário e secretaria só usam)
function exigirTimbrado(u) {
  if (u.papel !== 'dono' && u.papel !== 'advogado') falha(403, 'Só o responsável pelo escritório ou um advogado muda o timbrado.');
}
export const lerConfigPecas = async () => mesclarConfig((await linha('SELECT dados FROM pecas_config'))?.dados || {});

// o que a peça aproveita do cartão de onde nasceu; quem não vê o cartão (ou os valores em R$) não recebe nada dele
async function valoresDoCartao(u, cardId) {
  if (!cardId) return {};
  const { buscarCard } = await import('./rotas-fluxos.js'); // na hora: evita importação circular
  const card = await buscarCard(cardId, u).catch((e) => { if (e.status === 404) return null; throw e; });
  if (!card) return {};
  const v = card.valores || {};
  const simples = (x) => (typeof x === 'string' ? x.trim() : '');
  const moeda = await linha("SELECT 1 FROM fluxo_campos WHERE chave = 'valor_causa' AND tipo = 'moeda'"); // guardada em centavos
  const causa = moeda && Number.isInteger(v.valor_causa) && !escondeValores(u)
    ? (v.valor_causa / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : null;
  return { parte_contraria: simples(v.parte_contraria).toUpperCase(), valor_causa: causa, 'caso.relato': simples(v.relato_fatos) };
}

// parágrafo só com {{caso.relato}} e cartão sem relato (ou peça sem cartão): sai, em vez de ficar pendente
const semRelatoVazio = (doc) => ({ ...doc, blocos: doc.blocos.filter((b) => !(b.c?.length === 1 && b.c[0].x.trim() === '{{caso.relato}}')) });

// valores dos campos {{...}} a partir do escritório, de quem está escrevendo, do cliente, do processo e do cartão
export async function valoresDosCampos(u, { processoId, clienteId, cardId } = {}) {
  const cfg = await lerConfigPecas();
  const conta = await linha('SELECT nome FROM contas WHERE id = conta_atual()');
  // o assistente jurídico não é advogado: a peça que ele gera leva o nome e a OAB do responsável, não os dele
  const eu = u.papel === 'assistente'
    ? await linha("SELECT nome, oab FROM usuarios WHERE papel = 'dono' AND ativo ORDER BY id LIMIT 1")
    : await linha('SELECT nome, oab FROM usuarios WHERE id = $1', [u.id]);
  const p = processoId ? await linha('SELECT numero_cnj, orgao_julgador, classe, tribunal FROM processos WHERE id = $1', [processoId]) : null;
  let c = clienteId ? await linha('SELECT nome, tipo_pessoa, cpf_cnpj, endereco, nacionalidade, estado_civil, profissao, rg FROM clientes WHERE id = $1', [clienteId]) : null;
  if (!c && processoId) {
    c = await linha(`SELECT c.nome, c.tipo_pessoa, c.cpf_cnpj, c.endereco, c.nacionalidade, c.estado_civil, c.profissao, c.rg FROM clientes c JOIN processo_clientes pc ON pc.cliente_id = c.id
      WHERE pc.processo_id = $1 ORDER BY c.id LIMIT 1`, [processoId]);
  }
  let qualificacao = null;
  if (c) {
    const doc = c.cpf_cnpj ? (c.tipo_pessoa === 'PJ' ? `, pessoa jurídica inscrita no CNPJ sob o nº ${formatarDocumento(c.cpf_cnpj)}` : `, inscrito(a) no CPF sob o nº ${formatarDocumento(c.cpf_cnpj)}`) : '';
    const end = c.endereco ? (c.tipo_pessoa === 'PJ' ? `, com sede em ${c.endereco}` : `, residente e domiciliado(a) em ${c.endereco}`) : '';
    const minuscula = (x) => x.charAt(0).toLowerCase() + x.slice(1);
    const pessoa = c.tipo_pessoa === 'PJ' ? '' : [...[c.nacionalidade, c.estado_civil, c.profissao].filter(Boolean).map(minuscula),
      c.rg && `portador(a) do RG nº ${c.rg}`].filter(Boolean).map((x) => `, ${x}`).join('');
    qualificacao = `${c.nome.toUpperCase()}${pessoa}${doc}${end}`;
  }
  const v = {
    'escritorio.nome': conta?.nome, 'escritorio.cidade': cfg.cidade || null,
    data: new Date().toLocaleDateString('pt-BR', { timeZone: fusoAtual() }), data_extenso: dataExtenso(),
    'advogado.nome': eu?.nome, 'advogado.oab': eu?.oab?.replace(/^\s*OAB\s*[/-]?\s*/i, ''), // os modelos já escrevem "OAB"
    'cliente.nome': c?.nome?.toUpperCase(), 'cliente.documento': c?.cpf_cnpj ? formatarDocumento(c.cpf_cnpj) : null,
    'cliente.endereco': c?.endereco, 'cliente.qualificacao': qualificacao,
    'processo.numero': p?.numero_cnj, 'processo.vara': p?.orgao_julgador ? p.orgao_julgador.toUpperCase() : null,
    'processo.classe': p?.classe, 'processo.tribunal': p?.tribunal?.toUpperCase(),
    ...(await valoresDoCartao(u, cardId)),
  };
  return Object.fromEntries(Object.entries(v).filter(([, x]) => x));
}

async function exigirVinculos(processoId, clienteId) {
  if (processoId && !(await linha('SELECT 1 FROM processos WHERE id = $1', [processoId]))) falha(400, 'Processo não encontrado.');
  if (clienteId && !(await linha('SELECT 1 FROM clientes WHERE id = $1', [clienteId]))) falha(400, 'Cliente não encontrado.');
}

const SELECT_PECA = `SELECT pc.*, p.numero_cnj, c.nome AS cliente_nome, ua.nome AS atualizado_por_nome
  FROM pecas pc LEFT JOIN processos p ON p.id = pc.processo_id LEFT JOIN clientes c ON c.id = pc.cliente_id
  LEFT JOIN usuarios ua ON ua.id = pc.atualizado_por`;
const resumo = ({ conteudo, ...r }) => r;

async function modeloPorId(id) {
  if (String(id).startsWith('padrao:')) {
    const m = MODELOS_PADRAO.find((x) => x.id === id);
    if (!m) falha(400, 'Modelo não encontrado.');
    return { ...m, modelo_id: null };
  }
  const n = inteiro(id, { campo: 'modelo', obrigatorio: true });
  const m = await linha('SELECT * FROM pecas_modelos WHERE id = $1', [n]);
  if (!m) falha(400, 'Modelo não encontrado.');
  return { ...m, modelo_id: m.id };
}

// salva o conteúdo novo; guarda a versão anterior no histórico quando faz sentido
// chave estável: o jsonb do banco devolve as chaves em outra ordem
const canonico = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

const textoDe = (trechos = []) => trechos.map((t) => t.x).join('');
const blocosDoConteudo = (doc) => (doc?.blocos || []).flatMap((b) => (b.t === 'lista'
  ? (b.itens || []).map((i) => ({ texto: textoDe(i), citacao: false }))
  : [{ texto: textoDe(b.c), citacao: b.t === 'citacao' }]));

/** Conferência das citações: o que não for achado (ou não der para conferir) volta como "não verificado". */
export async function conferirPeca(conteudo) {
  const blocos = blocosDoConteudo(conteudo);
  const r = blocos.some((b) => b.texto.trim()) ? await consultarLegislacaoSeHouver('conferir', { blocos }) : { citacoes: [] };
  const todas = r ? r.citacoes : extrairCitacoes(blocos);
  const naoVerificadas = todas.filter((c) => !r || c.nivel !== 'ok')
    .map((c) => ({ trecho: String(c.trecho).slice(0, 300), motivo: r ? c.mensagem : 'A base de legislação não está instalada: confira na fonte.' }));
  return { total: todas.length, acervo_disponivel: !!r, nao_verificadas: naoVerificadas };
}

/** Peça que perde a aprovação derruba também a aprovação das petições ainda não enviadas que saíram dela. */
const derrubarAprovacoes = (pecaId) => query(`UPDATE peticoes SET aprovada_por = NULL, aprovada_em = NULL, aprovada_conferencia = NULL
  WHERE peca_id = $1 AND situacao IN ('rascunho', 'recusada')`, [pecaId]);

async function salvar(peca, novo, u) {
  const ultima = await linha('SELECT autor_id, criado_em FROM pecas_versoes WHERE peca_id = $1 ORDER BY versao DESC LIMIT 1', [peca.id]);
  const guardar = !ultima || ultima.autor_id !== u.id || Date.now() - new Date(ultima.criado_em).getTime() > INTERVALO_VERSAO_MIN * 60000 || novo.forcarVersao;
  if (guardar) {
    await query(`INSERT INTO pecas_versoes (peca_id, versao, titulo, conteudo, autor_id) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (peca_id, versao) DO NOTHING`, [peca.id, peca.versao, peca.titulo, JSON.stringify(peca.conteudo), peca.atualizado_por || peca.criado_por]);
  }
  const titulo = novo.titulo ?? peca.titulo;
  const conteudo = novo.conteudo ?? peca.conteudo;
  const mudouTexto = titulo !== peca.titulo || canonico(conteudo) !== canonico(peca.conteudo);
  let situacao = novo.situacao ?? peca.situacao;
  // "pronta" e "protocolada" só nascem da aprovação e do protocolo; texto mudado volta para revisão
  if (situacao === 'pronta' || situacao === 'protocolada') {
    if (situacao !== peca.situacao) falha(403, situacao === 'pronta'
      ? 'Para deixar a peça pronta, um advogado aprova a versão final (botão "Aprovar").'
      : 'A peça fica protocolada quando o protocolo é feito ou registrado.');
    if (mudouTexto) situacao = 'revisao';
  }
  const continua = !!peca.aprovada_em && !mudouTexto && situacao === peca.situacao;
  const salva = await linha(`UPDATE pecas SET titulo = $2, conteudo = $3, situacao = $4, versao = versao + 1, atualizado_por = $5, atualizado_em = now(),
      aprovada_por = CASE WHEN $7 THEN aprovada_por END, aprovada_em = CASE WHEN $7 THEN aprovada_em END,
      aprovada_versao = CASE WHEN $7 THEN versao + 1 END, citacoes = CASE WHEN $7 THEN citacoes END
    WHERE id = $1 AND versao = $6 RETURNING *`,
  [peca.id, titulo, JSON.stringify(conteudo), situacao, u.id, peca.versao, continua]);
  if (salva && !continua && peca.aprovada_em) await derrubarAprovacoes(peca.id);
  // uma entrada por versão guardada (não uma a cada salvamento automático), e sempre que derrubar uma aprovação
  if (salva && mudouTexto && (guardar || peca.aprovada_em)) {
    await registrarAuditoria({ usuario: u, acao: 'peca.editar', entidade: 'pecas', entidadeId: peca.id,
      depois: { titulo, versao: salva.versao, ...(peca.aprovada_em ? { aprovacao: 'cancelada' } : {}) } });
  }
  return salva;
}

// cardId vem só de dentro do sistema (rotas-card-juridico.js, que já conferiu quem vê o cartão), nunca do corpo do pedido
export async function rotasPecas(req, caminho, corpo, u, params, { cardId = null } = {}) {
  if (!caminho.startsWith('/api/pecas')) return null;
  exigirJuridico(u);
  const m = req.method;
  let r;

  // ---------- preferências de formatação ----------
  if (caminho === '/api/pecas/config') {
    if (m === 'GET') return [200, { config: await lerConfigPecas(), padrao: CONFIG_PADRAO, fontes: FONTES }];
    if (m === 'PUT') {
      exigirDono(u);
      const novo = validarConfig(corpo, await lerConfigPecas());
      await query(`INSERT INTO pecas_config (dados) VALUES ($1) ON CONFLICT (conta_id) DO UPDATE SET dados = EXCLUDED.dados, atualizado_em = now()`, [JSON.stringify(novo)]);
      return [200, { config: novo }];
    }
  }

  // ---------- timbrado (vale para toda peça) ----------
  if (caminho === '/api/pecas/timbrado') {
    if (m === 'GET') return [200, { timbrado: await lerTimbrado(), pode_mudar: u.papel === 'dono' || u.papel === 'advogado', pdf_servidor: pdfDisponivel() }];
    if (m === 'PUT') {
      exigirTimbrado(u);
      const t = validarTimbrado(corpo || {});
      await query(`INSERT INTO pecas_timbrado (modo, imagem_pagina, imagem_topo, imagem_rodape, aparece, atualizado_por) VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (conta_id) DO UPDATE SET modo = EXCLUDED.modo, imagem_pagina = EXCLUDED.imagem_pagina, imagem_topo = EXCLUDED.imagem_topo,
        imagem_rodape = EXCLUDED.imagem_rodape, aparece = EXCLUDED.aparece, atualizado_por = EXCLUDED.atualizado_por, atualizado_em = now()`,
      [t.modo, t.imagem_pagina, t.imagem_topo, t.imagem_rodape, t.aparece, u.id]);
      await registrarAuditoria({ usuario: u, acao: 'peca.timbrado_salvar', entidade: 'pecas_timbrado', req, obrigatoria: true, depois: { modo: t.modo, aparece: t.aparece } });
      return [200, { timbrado: t }];
    }
    if (m === 'DELETE') {
      exigirTimbrado(u);
      await query('DELETE FROM pecas_timbrado');
      await registrarAuditoria({ usuario: u, acao: 'peca.timbrado_remover', entidade: 'pecas_timbrado', req, obrigatoria: true, depois: {} });
      return [200, { timbrado: null }];
    }
  }
  // tira as imagens do cabeçalho e do rodapé de um .docx (não grava: o painel mostra a prévia e o usuário confirma)
  if (caminho === '/api/pecas/timbrado/importar' && m === 'POST') {
    exigirTimbrado(u);
    const b64 = typeof corpo.conteudo_base64 === 'string' ? corpo.conteudo_base64.replace(/^data:[^,]*,/, '').replace(/\s+/g, '') : '';
    if (!b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) falha(400, 'Envie o arquivo em conteudo_base64.');
    return [200, timbradoDoDocx(Buffer.from(b64, 'base64'))];
  }

  // ---------- modelos ----------
  if (caminho === '/api/pecas/modelos' && m === 'GET') {
    const proprios = await linhas('SELECT id, nome, tipo, descricao, criado_em FROM pecas_modelos ORDER BY nome');
    return [200, { modelos: [...MODELOS_PADRAO.map(({ conteudo, ...x }) => ({ ...x, padrao: true })), ...proprios.map((x) => ({ ...x, padrao: false }))] }];
  }
  if (caminho === '/api/pecas/modelos' && m === 'POST') {
    // modelo do escritório: a partir de uma peça (de_peca) ou de um conteúdo
    const nome = texto(corpo.nome, { campo: 'o nome', max: 120, obrigatorio: true });
    let conteudo;
    if (corpo.de_peca !== undefined) {
      const pc = await linha('SELECT conteudo FROM pecas WHERE id = $1', [inteiro(corpo.de_peca, { campo: 'peça', obrigatorio: true })]);
      if (!pc) falha(404, 'Peça não encontrada.');
      conteudo = pc.conteudo;
    } else conteudo = validarDoc(corpo.conteudo);
    const novo = await linha(`INSERT INTO pecas_modelos (nome, tipo, descricao, conteudo, criado_por) VALUES ($1, $2, $3, $4, $5) RETURNING id, nome, tipo, descricao`,
      [nome, opcao(corpo.tipo, TIPOS, { campo: 'tipo', padrao: 'peticao' }), texto(corpo.descricao, { campo: 'descrição', max: 300 }), JSON.stringify(conteudo), u.id]);
    return [201, { modelo: novo }];
  }
  // subir um modelo do escritório: .docx (Word), .txt ou .md → documento do editor. Com so_previa, só mostra o resultado.
  if (caminho === '/api/pecas/modelos/importar' && m === 'POST') {
    const nomeArquivo = texto(corpo.nome_arquivo, { campo: 'o nome do arquivo', max: 200, obrigatorio: true });
    const b64 = typeof corpo.conteudo_base64 === 'string' ? corpo.conteudo_base64.replace(/^data:[^,]*,/, '').replace(/\s+/g, '') : '';
    if (!b64 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) falha(400, 'Envie o arquivo em conteudo_base64.');
    const imp = importarArquivo(Buffer.from(b64, 'base64'), nomeArquivo, { converter: corpo.converter_marcadores !== false });
    const previa = { campos: imp.campos, trocas: imp.trocas, avisos: imp.avisos, resumo: imp.resumo };
    if (corpo.so_previa === true) return [200, { ...previa, conteudo: imp.conteudo }];
    const nome = texto(corpo.nome, { campo: 'o nome', max: 120 }) || nomeArquivo.replace(/\.[a-z0-9]+$/i, '').slice(0, 120);
    const novo = await linha(`INSERT INTO pecas_modelos (nome, tipo, descricao, conteudo, criado_por) VALUES ($1, $2, $3, $4, $5) RETURNING id, nome, tipo, descricao, criado_em`,
      [nome, opcao(corpo.tipo, TIPOS, { campo: 'tipo', padrao: 'peticao' }), texto(corpo.descricao, { campo: 'descrição', max: 300 }) || `Importado de ${nomeArquivo}`, JSON.stringify(imp.conteudo), u.id]);
    return [201, { modelo: { ...novo, padrao: false }, ...previa }];
  }
  // ver um modelo (padrão ou do escritório) e trocar nome/descrição/tipo ou o conteúdo (a partir de uma peça)
  if ((r = caminho.match(/^\/api\/pecas\/modelos\/(padrao:[a-z_]+|\d+)$/)) && m === 'GET') {
    const mod = await modeloPorId(r[1]);
    if (!mod) falha(404, 'Modelo não encontrado.');
    return [200, { modelo: { id: r[1], nome: mod.nome, tipo: mod.tipo, descricao: mod.descricao ?? null, padrao: r[1].startsWith('padrao:'), conteudo: mod.conteudo } }];
  }
  if ((r = caminho.match(/^\/api\/pecas\/modelos\/(\d+)$/)) && m === 'PUT') {
    const atual = await linha('SELECT id FROM pecas_modelos WHERE id = $1', [Number(r[1])]);
    if (!atual) falha(404, 'Modelo não encontrado.');
    const sets = [], vals = [];
    if (corpo.nome !== undefined) { sets.push('nome'); vals.push(texto(corpo.nome, { campo: 'o nome', max: 120, obrigatorio: true })); }
    if (corpo.descricao !== undefined) { sets.push('descricao'); vals.push(texto(corpo.descricao, { campo: 'descrição', max: 300 })); }
    if (corpo.tipo !== undefined) { sets.push('tipo'); vals.push(opcao(corpo.tipo, TIPOS, { campo: 'tipo' })); }
    if (corpo.de_peca !== undefined) {
      const pc = await linha('SELECT conteudo FROM pecas WHERE id = $1', [inteiro(corpo.de_peca, { campo: 'peça', obrigatorio: true })]);
      if (!pc) falha(404, 'Peça não encontrada.');
      sets.push('conteudo'); vals.push(JSON.stringify(pc.conteudo));
    }
    if (!sets.length) falha(400, 'Nada para mudar.');
    const mod = await linha(`UPDATE pecas_modelos SET ${sets.map((c, i) => `${c} = $${i + 2}`).join(', ')} WHERE id = $1 RETURNING id, nome, tipo, descricao`, [Number(r[1]), ...vals]);
    return [200, { modelo: { ...mod, padrao: false } }];
  }
  if ((r = caminho.match(/^\/api\/pecas\/modelos\/(\d+)$/)) && m === 'DELETE') {
    const x = await linha('DELETE FROM pecas_modelos WHERE id = $1 RETURNING id', [Number(r[1])]);
    if (!x) falha(404, 'Modelo não encontrado.');
    return [200, { ok: true }];
  }

  // ---------- peças ----------
  if (caminho === '/api/pecas' && m === 'GET') {
    const proc = inteiro(params.get('processo'), { campo: 'processo' });
    const cli = inteiro(params.get('cliente'), { campo: 'cliente' });
    const arquivadas = params.get('arquivadas') === '1';
    const lista = await linhas(`${SELECT_PECA} WHERE ($1::int IS NULL OR pc.processo_id = $1) AND ($2::int IS NULL OR pc.cliente_id = $2)
      AND ($3::boolean OR pc.situacao <> 'arquivada') ORDER BY pc.atualizado_em DESC LIMIT 300`, [proc, cli, arquivadas]);
    return [200, { pecas: lista.map(resumo) }];
  }
  if (caminho === '/api/pecas' && m === 'POST') {
    const processoId = inteiro(corpo.processo_id, { campo: 'processo' });
    const clienteId = inteiro(corpo.cliente_id, { campo: 'cliente' });
    await exigirVinculos(processoId, clienteId);
    const modelo = corpo.modelo ? await modeloPorId(corpo.modelo) : { nome: 'Peça em branco', tipo: 'peticao', conteudo: { versao: 1, blocos: [{ t: 'p', c: [] }] }, modelo_id: null };
    const conteudo = semRelatoVazio(preencherCampos(validarDoc(modelo.conteudo), await valoresDosCampos(u, { processoId, clienteId, cardId })));
    const pc = await linha(`INSERT INTO pecas (titulo, tipo, processo_id, cliente_id, modelo_id, conteudo, criado_por, atualizado_por)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $7) RETURNING id`,
    [texto(corpo.titulo, { campo: 'o título', max: 200 }) || modelo.nome, opcao(corpo.tipo, TIPOS, { campo: 'tipo', padrao: modelo.tipo }),
      processoId, clienteId, modelo.modelo_id, JSON.stringify(conteudo), u.id]);
    await registrarAuditoria({ usuario: u, acao: 'peca.gerar', entidade: 'pecas', entidadeId: pc.id,
      depois: { titulo: conteudo && (texto(corpo.titulo, { campo: 'o título', max: 200 }) || modelo.nome), modelo: corpo.modelo ?? null } });
    const nova = await linha(`${SELECT_PECA} WHERE pc.id = $1`, [pc.id]);
    return [201, { peca: nova, pendentes: camposPendentes(nova.conteudo) }];
  }

  if ((r = caminho.match(/^\/api\/pecas\/(\d+)(?:\/(docx|pdf|versoes|restaurar|preencher|citacoes|aprovar))?(?:\/(\d+))?$/))) {
    const id = Number(r[1]);
    const peca = await linha(`${SELECT_PECA} WHERE pc.id = $1`, [id]);
    if (!peca) falha(404, 'Peça não encontrada.');
    const sub = r[2];

    if (!sub && m === 'GET') return [200, { peca, pendentes: camposPendentes(peca.conteudo), config: await lerConfigPecas() }];

    if (!sub && m === 'PUT') {
      // salvar: exige a versão que a pessoa abriu (se alguém salvou no meio, devolve 409 com a versão atual)
      const versao = inteiro(corpo.versao, { campo: 'versão', obrigatorio: true });
      if (versao !== peca.versao) falha(409, 'Esta peça foi alterada por outra pessoa. Recarregue para ver a versão atual.', { versao_atual: peca.versao, atualizado_por: peca.atualizado_por_nome });
      const novo = {
        titulo: corpo.titulo !== undefined ? texto(corpo.titulo, { campo: 'o título', max: 200, obrigatorio: true }) : undefined,
        conteudo: corpo.conteudo !== undefined ? validarDoc(corpo.conteudo) : undefined,
        situacao: corpo.situacao !== undefined ? opcao(corpo.situacao, SITUACOES, { campo: 'situação' }) : undefined,
      };
      const salva = await salvar(peca, novo, u);
      if (!salva) falha(409, 'Esta peça foi alterada por outra pessoa. Recarregue para ver a versão atual.');
      return [200, { peca: resumo(salva), versao: salva.versao, pendentes: camposPendentes(salva.conteudo) }];
    }
    if (!sub && m === 'DELETE') {
      await query(`UPDATE pecas SET situacao = 'arquivada', atualizado_por = $2, atualizado_em = now() WHERE id = $1`, [id, u.id]);
      return [200, { ok: true, arquivada: true }];
    }

    if (sub === 'citacoes' && m === 'GET') return [200, await conferirPeca(peca.conteudo)];
    if (sub === 'aprovar' && m === 'POST') {
      exigirInscrito(u);
      if (inteiro(corpo.versao, { campo: 'versão', obrigatorio: true }) !== peca.versao) falha(409, 'Esta peça mudou. Recarregue e leia a versão atual antes de aprovar.', { versao_atual: peca.versao });
      if (peca.situacao === 'arquivada' || peca.situacao === 'protocolada') falha(409, 'Esta peça não está em revisão.');
      if (camposPendentes(peca.conteudo).length) falha(409, 'Ainda há campos por preencher na peça.');
      const citacoes = await conferirPeca(peca.conteudo);
      if (citacoes.nao_verificadas.length && corpo.ciente_citacoes !== true) {
        falha(409, `Há ${citacoes.nao_verificadas.length} citação(ões) não verificada(s): confira na fonte e confirme que está ciente.`, { citacoes });
      }
      const ok = await query(`UPDATE pecas SET situacao = 'pronta', aprovada_por = $3, aprovada_em = now(), aprovada_versao = versao, citacoes = $4
        WHERE id = $1 AND versao = $2`, [id, peca.versao, u.id, JSON.stringify(citacoes)]);
      if (!ok.rowCount) falha(409, 'Esta peça mudou. Recarregue antes de aprovar.');
      await registrarAuditoria({ usuario: u, acao: 'peca.aprovar', entidade: 'pecas', entidadeId: id, req, obrigatoria: true,
        depois: { titulo: peca.titulo, versao: peca.versao, citacoes_nao_verificadas: citacoes.nao_verificadas.length } });
      return [200, { peca: await linha(`${SELECT_PECA} WHERE pc.id = $1`, [id]), citacoes }];
    }

    if (sub === 'docx' && m === 'GET') {
      const buf = gerarDocx(peca.conteudo, await lerConfigPecas(), { titulo: peca.titulo, autor: peca.atualizado_por_nome || 'Rito', timbrado: await lerTimbrado() });
      const nome = `${peca.titulo.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 80) || 'peca'}.docx`;
      return [200, arquivo(nome, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', buf)];
    }

    if (sub === 'pdf' && m === 'GET') {
      const buf = await gerarPdf(peca.conteudo, await lerConfigPecas(), { titulo: peca.titulo, timbrado: await lerTimbrado() });
      const nome = `${peca.titulo.normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^\w\- ]+/g, '').trim().replace(/\s+/g, '-').slice(0, 80) || 'peca'}.pdf`;
      return [200, arquivo(nome, 'application/pdf', buf)];
    }

    if (sub === 'versoes' && m === 'GET') {
      if (r[3]) {
        const v = await linha('SELECT versao, titulo, conteudo, criado_em FROM pecas_versoes WHERE peca_id = $1 AND versao = $2', [id, Number(r[3])]);
        if (!v) falha(404, 'Versão não encontrada.');
        return [200, { versao: v }];
      }
      return [200, { atual: peca.versao, versoes: await linhas(`SELECT v.versao, v.titulo, v.criado_em, u2.nome AS autor FROM pecas_versoes v
        LEFT JOIN usuarios u2 ON u2.id = v.autor_id WHERE v.peca_id = $1 ORDER BY v.versao DESC LIMIT 200`, [id]) }];
    }
    if (sub === 'restaurar' && m === 'POST') {
      const alvo = await linha('SELECT titulo, conteudo FROM pecas_versoes WHERE peca_id = $1 AND versao = $2', [id, inteiro(corpo.versao, { campo: 'versão', obrigatorio: true })]);
      if (!alvo) falha(404, 'Versão não encontrada.');
      if (inteiro(corpo.versao_atual, { campo: 'versão atual', obrigatorio: true }) !== peca.versao) falha(409, 'Esta peça mudou. Recarregue antes de restaurar.', { versao_atual: peca.versao });
      const salva = await salvar(peca, { titulo: alvo.titulo, conteudo: alvo.conteudo, forcarVersao: true }, u);
      // salvar() devolve null quando outra pessoa salvou entre a leitura e a gravação
      if (!salva) falha(409, 'Esta peça mudou. Recarregue antes de restaurar.');
      return [200, { peca: salva, versao: salva.versao }];
    }
    // preencher de novo os campos {{...}} com os dados atuais (ex.: o processo foi sincronizado e agora tem a vara)
    if (sub === 'preencher' && m === 'POST') {
      if (inteiro(corpo.versao, { campo: 'versão', obrigatorio: true }) !== peca.versao) falha(409, 'Esta peça mudou. Recarregue antes de preencher.', { versao_atual: peca.versao });
      const conteudo = preencherCampos(peca.conteudo, await valoresDosCampos(u, { processoId: peca.processo_id, clienteId: peca.cliente_id, cardId: peca.card_id }));
      const salva = await salvar(peca, { conteudo }, u);
      if (!salva) falha(409, 'Esta peça mudou. Recarregue antes de preencher.');
      return [200, { peca: salva, versao: salva.versao, pendentes: camposPendentes(salva.conteudo) }];
    }
  }
  return null;
}
