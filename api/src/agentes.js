// Agentes de IA (E11 do plano): três tipos, cada um com versões e registro de execução.
//   peticionamento → gera o RASCUNHO de uma peça no estilo do escritório (o advogado revisa e aprova, pelo fluxo da E08);
//   atendimento    → responde no WhatsApp com prompt e ações permitidas (inclui o "Como está meu processo?");
//   análise        → classifica documento, resume publicação ou sugere valores para campos do cartão.
// Limites que valem para todos:
//   • cada agente escolhe a IA (Claude, ChatGPT, Gemini, DeepSeek, Grok, Ollama ou compatível); nuvem só com o aceite do dono POR provedor;
//   • todo texto de cliente ou processo passa por src/sigilo.js antes de sair; a resposta volta com os dados no lugar;
//   • a IA nunca aprova nem protocola: a peça nasce "rascunho" e a conferência de citações roda de novo no fim;
//   • julgado só existe se veio da pesquisa do Jusratio: o agente cita pelo identificador (J1, J2...) e o Rito troca
//     pelo dado guardado. O que a IA escrever por conta própria fica marcado "não verificado";
//   • cada execução grava a versão do agente usada, e a auditoria diz quem pediu (sem o texto do cliente).
import { linha, linhas, query, transacao } from './db.js';
import { falha, inteiro, opcao, texto as lerTexto, booleano } from './http.js';
import { ESFORCOS } from './ia.js';
import { PROVEDORES_AGENTE, IDS_PROVEDOR, modeloValido, provedorPronto, chamarModelo } from './ia-provedores.js';
import { ocultar, revelar, novoMapa, resumoDoMapa, semMarcadores, AVISO_MARCADORES } from './sigilo.js';
import { validarDoc } from './pecas-doc.js';
import { conferirPeca } from './pecas.js';
import { extrairCitacoes } from './legislacao-citacoes.js';
import { registrarAuditoria } from './auditoria.js';
import { lerConfigJusratio, pesquisarJulgados, conferirSuperacao, novoOrcamento } from './jusratio.js';
import { responderComoEstaMeuProcesso } from './agente-processo.js';

export const TIPOS = { peticionamento: 'Peticionamento', atendimento: 'Atendimento', analise: 'Análise' };
export const MODULOS_PECA = { inaugurais: 'Inaugurais', defesa: 'Defesa', intermediarias: 'Intermediárias', recursos: 'Recursos' };
export const ACOES_ATENDIMENTO = { consultar_processo: 'Consultar processo', marcar_reuniao: 'Marcar reunião', criar_card: 'Criar cartão', passar_humano: 'Passar para uma pessoa' };
export const TAREFAS_ANALISE = { classificar_documento: 'Classificar documento', resumir_publicacao: 'Resumir publicação', preencher_campos: 'Preencher campos do cartão',
  relato_conversa: 'Ler a conversa e montar o relato' };
/** Só roda quando uma pessoa pede, no cartão ou na conversa (src/relato-analise.js): nem automação, nem "Testar". */
export const TAREFA_RELATO = 'relato_conversa';
export const MODELOS_ATENDIMENTO = { como_esta_meu_processo: 'Como está meu processo? (pós-venda)' };

const MAX_TEXTO = 20000;
// chave estável: o jsonb do banco devolve as chaves em outra ordem
const canonico = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === 'object' && !Array.isArray(x) ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, x[k]])) : x));

// ---------- configuração de cada versão ----------
const chaveCampo = /^[a-z0-9_]{1,60}$/;
export async function validarConfig(tipo, c = {}, { atual = {} } = {}) {
  const provedor = opcao(c.provedor ?? atual.provedor, IDS_PROVEDOR, { campo: 'o provedor de IA', padrao: 'claude' });
  // trocou de provedor sem escolher o modelo: vale o modelo padrão do novo provedor (o antigo não serve nele)
  const mudouProvedor = provedor !== (atual.provedor || 'claude');
  const pedido = c.modelo_ia ?? (mudouProvedor ? undefined : atual.modelo_ia);
  const modelo = String(pedido || PROVEDORES_AGENTE[provedor].modelo || '').trim();
  if (!modelo) falha(400, 'Informe o modelo de IA deste provedor.');
  if (!modeloValido(provedor, modelo)) falha(400, provedor === 'claude' ? 'Modelo do Claude inválido.' : 'Modelo de IA inválido (use só letras, números, ponto, traço, dois-pontos e barra).');
  const base = {
    provedor, modelo_ia: modelo,
    esforco: opcao(c.esforco ?? atual.esforco, ESFORCOS, { campo: 'o esforço', padrao: 'medium' }),
  };
  const pegar = (k, max, rotulo) => lerTexto(c[k] === undefined ? atual[k] : c[k], { campo: rotulo, max }) || '';
  if (tipo === 'peticionamento') {
    let modeloId = c.modelo_estilo_id === undefined ? atual.modelo_estilo_id ?? null : inteiro(c.modelo_estilo_id, { campo: 'o modelo de estilo' });
    if (modeloId && !(await linha('SELECT 1 FROM pecas_modelos WHERE id = $1', [modeloId]))) falha(400, 'Modelo de estilo não encontrado.');
    return { ...base, modulo: opcao(c.modulo ?? atual.modulo, Object.keys(MODULOS_PECA), { campo: 'o módulo', padrao: 'inaugurais' }),
      modelo_estilo_id: modeloId, modelo_estilo_texto: pegar('modelo_estilo_texto', MAX_TEXTO, 'o modelo de estilo'),
      instrucoes: pegar('instrucoes', 8000, 'as instruções'),
      usar_jurisprudencia: c.usar_jurisprudencia === undefined ? atual.usar_jurisprudencia !== false : booleano(c.usar_jurisprudencia, true) };
  }
  if (tipo === 'atendimento') {
    const acoesBrutas = c.acoes === undefined ? atual.acoes || [] : c.acoes;
    if (!Array.isArray(acoesBrutas)) falha(400, 'As ações permitidas são uma lista.');
    const acoes = [...new Set(acoesBrutas.map((a) => opcao(a, Object.keys(ACOES_ATENDIMENTO), { campo: 'a ação permitida' })))];
    const numeroId = c.wa_numero_id === undefined ? atual.wa_numero_id ?? null : inteiro(c.wa_numero_id, { campo: 'o número de WhatsApp' });
    if (numeroId) {
      const n = await linha('SELECT funcao, provedor, principal FROM wa_numeros WHERE id = $1', [numeroId]);
      if (!n) falha(400, 'Número de WhatsApp não encontrado.');
      if (n.funcao === 'pessoal') falha(400, 'O número pessoal não tem agente: nenhuma automação nem IA envia por ele.');
      if (n.provedor === 'baileys' && !n.principal) falha(400, 'Este número (QR Code) não tem agente: nada é enviado automaticamente por ele, só a equipe responde.');
    }
    const modelo = c.modelo === undefined ? atual.modelo ?? null : (c.modelo ? opcao(c.modelo, Object.keys(MODELOS_ATENDIMENTO), { campo: 'o modelo do agente' }) : null);
    const prompt = pegar('prompt', 8000, 'o prompt');
    if (!prompt && !modelo) falha(400, 'Escreva o prompt do agente (como ele deve atender).');
    return { ...base, avatar: pegar('avatar', 8, 'o avatar'), wa_numero_id: numeroId, prompt, acoes, modelo };
  }
  const tarefa = opcao(c.tarefa ?? atual.tarefa, Object.keys(TAREFAS_ANALISE), { campo: 'a tarefa' });
  if (!tarefa) falha(400, 'Escolha a tarefa do agente de análise.');
  if (tarefa === TAREFA_RELATO) {
    return { ...base, tarefa, instrucoes: pegar('instrucoes', 8000, 'as instruções'), campos_saida: [],
      // fotos e PDFs vão para a IA como estão; desligado, só o texto e os áudios transcritos
      enviar_arquivos: c.enviar_arquivos === undefined ? atual.enviar_arquivos !== false : booleano(c.enviar_arquivos, true) };
  }
  const camposBrutos = c.campos_saida === undefined ? atual.campos_saida || [] : c.campos_saida;
  if (!Array.isArray(camposBrutos) || camposBrutos.length > 30 || camposBrutos.some((k) => !chaveCampo.test(String(k)))) falha(400, 'Os campos de saída são uma lista de chaves de campos (até 30).');
  return { ...base, tarefa, instrucoes: pegar('instrucoes', 8000, 'as instruções'), campos_saida: camposBrutos };
}

const apresentar = (a, v) => ({ id: a.id, tipo: a.tipo, nome: a.nome, ativo: a.ativo, arquivado: a.arquivado, versao: a.versao_atual, criado_em: a.criado_em, atualizado_em: a.atualizado_em, ...(v ? { config: v.config } : {}) });

export async function listarAgentes({ arquivados = false } = {}) {
  const l = await linhas(`SELECT * FROM agentes WHERE ($1::boolean OR NOT arquivado) ORDER BY arquivado, nome, id`, [arquivados]);
  return l.map((a) => apresentar(a));
}
export async function lerAgente(id) {
  const a = await linha('SELECT * FROM agentes WHERE id = $1', [id]);
  if (!a) falha(404, 'Agente não encontrado.');
  const v = await linha('SELECT * FROM agentes_versoes WHERE agente_id = $1 AND versao = $2', [id, a.versao_atual]);
  return { a, v };
}
export async function agenteApresentado(id) { const { a, v } = await lerAgente(id); return apresentar(a, v); }
export const versoesDoAgente = (id) => linhas('SELECT v.versao, v.config, v.criado_em, u.nome AS criado_por_nome FROM agentes_versoes v LEFT JOIN usuarios u ON u.id = v.criado_por WHERE v.agente_id = $1 ORDER BY v.versao DESC', [id]);

export async function criarAgente(u, corpo, req) {
  const tipo = opcao(corpo.tipo, Object.keys(TIPOS), { campo: 'o tipo de agente' });
  if (!tipo) falha(400, 'Escolha o tipo de agente.');
  const nome = lerTexto(corpo.nome, { campo: 'o nome do agente', max: 80, obrigatorio: true });
  const config = await validarConfig(tipo, corpo.config || {});
  const id = await transacao(async () => {
    const a = await linha('INSERT INTO agentes (tipo, nome, criado_por) VALUES ($1, $2, $3) RETURNING id', [tipo, nome, u.id]);
    await query('INSERT INTO agentes_versoes (agente_id, versao, config, criado_por) VALUES ($1, 1, $2, $3)', [a.id, JSON.stringify(config), u.id]);
    return a.id;
  });
  await registrarAuditoria({ usuario: u, acao: 'agente.criar', entidade: 'agentes', entidadeId: id, depois: { tipo, nome, versao: 1 }, req });
  return agenteApresentado(id);
}

/** Editar o conteúdo cria uma versão NOVA (a antiga continua guardada). Nome, ligar/desligar e arquivar não criam versão. */
export async function editarAgente(u, id, corpo, req) {
  const { a, v } = await lerAgente(id);
  const nome = corpo.nome === undefined ? a.nome : lerTexto(corpo.nome, { campo: 'o nome do agente', max: 80, obrigatorio: true });
  const ativo = corpo.ativo === undefined ? a.ativo : booleano(corpo.ativo, false);
  const arquivado = corpo.arquivado === undefined ? a.arquivado : booleano(corpo.arquivado, false);
  let versao = a.versao_atual;
  let config = null;
  if (corpo.config !== undefined) {
    config = await validarConfig(a.tipo, corpo.config, { atual: v.config });
    if (canonico(config) !== canonico({ provedor: 'claude', ...v.config })) versao += 1; else config = null;
  }
  await transacao(async () => {
    if (config) await query('INSERT INTO agentes_versoes (agente_id, versao, config, criado_por) VALUES ($1, $2, $3, $4)', [id, versao, JSON.stringify(config), u.id]);
    await query('UPDATE agentes SET nome = $2, ativo = $3, arquivado = $4, versao_atual = $5, atualizado_em = now() WHERE id = $1', [id, nome, ativo && !arquivado, arquivado, versao]);
  });
  await registrarAuditoria({ usuario: u, acao: config ? 'agente.editar' : ativo !== a.ativo ? (ativo ? 'agente.ligar' : 'agente.desligar') : 'agente.ajustar', entidade: 'agentes', entidadeId: id,
    antes: { nome: a.nome, ativo: a.ativo, versao: a.versao_atual }, depois: { nome, ativo: ativo && !arquivado, versao }, req });
  return agenteApresentado(id);
}

/** Nomes que não podem sair para a IA (cliente e partes do processo): entram no sigilo junto com CPF, telefone etc. */
export async function nomesDoContexto({ cliente_id: clienteId, processo_id: processoId }) {
  const nomes = [];
  if (clienteId) { const c = await linha('SELECT nome FROM clientes WHERE id = $1', [clienteId]); if (c) nomes.push(c.nome); }
  if (processoId) {
    for (const r of await linhas('SELECT c.nome FROM processo_clientes pc JOIN clientes c ON c.id = pc.cliente_id WHERE pc.processo_id = $1', [processoId])) nomes.push(r.nome);
    for (const r of await linhas('SELECT nome FROM processo_partes WHERE processo_id = $1', [processoId]).catch(() => [])) nomes.push(r.nome);
  }
  return nomes.filter(Boolean);
}

// ---------- chamada à IA escolhida, com sigilo ----------
// O provedor vem da versão do agente (sem o campo = Claude). Chave e aceite do dono são por provedor.
const iaDoEscritorio = (config) => provedorPronto(config.provedor || 'claude');

async function perguntar(ia, { sistema, usuario, modelo, esforco, maxTokens }, mapa, fetchFn, chamar = (pedido) => chamarModelo(ia, pedido, fetchFn)) {
  // o que sai daqui já foi passado pelo sigilo; o aviso dos marcadores vai junto
  const r = await chamar({ sistema: `${sistema}\n\n${AVISO_MARCADORES}`, usuario, modelo, esforco, maxTokens });
  if (r.recusou) return { recusou: true, texto: '', uso: r.uso };
  if (['max_tokens', 'model_context_window_exceeded'].includes(r.parou)) return { texto: revelar(r.texto, mapa), cortado: true, uso: r.uso };
  return { texto: revelar(r.texto, mapa), uso: r.uso };
}

// ---------- peticionamento ----------
const textoDoDoc = (doc) => (doc?.blocos || []).map((b) => (b.t === 'lista' ? (b.itens || []).map((i) => i.map((x) => x.x).join('')).join('\n') : (b.c || []).map((x) => x.x).join(''))).join('\n\n');

export async function estiloDoAgente(config) {
  if (config.modelo_estilo_texto) return config.modelo_estilo_texto;
  if (config.modelo_estilo_id) {
    const m = await linha('SELECT conteudo FROM pecas_modelos WHERE id = $1', [config.modelo_estilo_id]);
    if (m) return textoDoDoc(m.conteudo).slice(0, MAX_TEXTO);
  }
  return '';
}

const referencia = (j) => [j.tribunal, j.numero].filter(Boolean).join(', ') + (j.data_julgamento ? ` (j. em ${j.data_julgamento})` : '');

/** Texto simples da IA → documento da peça. "# " título, "> " citação, "- " item de lista, o resto é parágrafo. */
export function marcacaoParaDoc(textoIa) {
  const blocos = [];
  let lista = null;
  for (const bruto of String(textoIa || '').replace(/\r\n?/g, '\n').split('\n')) {
    const l = bruto.trimEnd();
    const item = /^\s*(?:[-*•]|\d+[.)])\s+(.*)$/.exec(l);
    if (item) { (lista ||= []).push([{ x: item[1] }]); continue; }
    if (lista) { blocos.push({ t: 'lista', ordenada: false, itens: lista }); lista = null; }
    if (!l.trim()) continue;
    const limpo = (s) => s.replace(/\*\*/g, '').trim();
    if (/^#{1,3}\s+/.test(l)) blocos.push({ t: 'titulo', nivel: 1, c: [{ x: limpo(l.replace(/^#{1,3}\s+/, '')) }] });
    else if (/^>\s?/.test(l)) blocos.push({ t: 'citacao', c: [{ x: limpo(l.replace(/^>\s?/, '')) }] });
    else blocos.push({ t: 'p', c: [{ x: limpo(l) }] });
  }
  if (lista) blocos.push({ t: 'lista', ordenada: false, itens: lista });
  return { versao: 1, blocos };
}

const digitos = (s) => String(s || '').replace(/\D/g, '');
const paraComparar = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ');

/**
 * Troca [[J1]] pela referência guardada e marca "não verificado" tudo que parece julgado, súmula, tema ou ação de controle
 * e não veio da pesquisa. Devolve { doc, naoVerificados }.
 */
export function aplicarJulgados(doc, julgados) {
  const porIdent = new Map(julgados.map((j) => [j.ident, j]));
  const nao = [];
  const blocos = doc.blocos.map((b) => {
    const troca = (trechos) => trechos.map((t) => ({ ...t, x: t.x.replace(/\[\[\s*(J\d{1,2})\s*\]\]/gi, (_m, id) => {
      const j = porIdent.get(id.toUpperCase());
      if (j) return referencia(j);
      nao.push({ trecho: `[[${id}]]`, motivo: 'A IA citou um julgado que não está na pesquisa do Jusratio.' });
      return `[NÃO VERIFICADO: julgado ${id.toUpperCase()} inexistente]`;
    }) }));
    if (b.t === 'lista') return { ...b, itens: b.itens.map(troca) };
    return b.c ? { ...b, c: troca(b.c) } : b;
  });
  const numeros = julgados.map((j) => digitos(j.numero)).filter((n) => n.length >= 5);
  const ementas = paraComparar(julgados.map((j) => j.ementa).join(' '));
  const marcados = blocos.map((b, i) => {
    const textoBloco = b.t === 'lista' ? b.itens.map((it) => it.map((x) => x.x).join('')).join('\n') : (b.c || []).map((x) => x.x).join('');
    const achados = extrairCitacoes([{ texto: textoBloco, citacao: false }]).filter((c) => ['julgado', 'sumula', 'tema', 'controle'].includes(c.tipo));
    const sem = achados.filter((c) => {
      const d = digitos(c.trecho);
      if (d.length >= 3 && numeros.some((n) => n.includes(d) || d.includes(n))) return false;
      return !(c.tipo !== 'julgado' && ementas.includes(paraComparar(c.trecho)));
    });
    if (!sem.length) return b;
    for (const c of sem) nao.push({ trecho: c.trecho.slice(0, 200), motivo: 'Não veio da pesquisa do Jusratio: confira na fonte.' });
    const aviso = { x: ' [NÃO VERIFICADO: não veio da pesquisa do Jusratio]', n: true };
    if (b.t === 'lista') { const itens = b.itens.slice(); itens[itens.length - 1] = [...itens[itens.length - 1], aviso]; return { ...b, itens }; }
    return { ...b, c: [...(b.c || []), aviso] };
  });
  return { doc: { versao: 1, blocos: marcados }, naoVerificados: nao };
}

// quantas letras entram e quanto a IA pode escrever. Quem chama com mais confere o tamanho ANTES: aqui o excesso é cortado
const LIMITES_PECA = { fatos: 30000, fatosDaTese: 6000, saidaDaTese: 800, saida: 16000 };

/**
 * Pesquisa e redação, sem gravar a peça. A petição a partir do relato (src/relato-peticao.js) usa as mesmas regras, em segundo plano:
 * ela troca como o banco é aberto (noBanco), como a IA é chamada (chamar), o sigilo (mapa e esconder) e os limites, e acompanha as etapas.
 */
export async function redigirPeca(ctx) {
  const { config, entrada, ia, fetchFn, execId, noBanco = (fn) => fn(), etapa = async () => {} } = ctx;
  const mapa = ctx.mapa || novoMapa();
  const esconder = ctx.esconder || ((t) => ocultar(t, mapa, { nomes: entrada.nomes || [] }));
  const limites = { ...LIMITES_PECA, ...ctx.limites };
  const fatos = esconder(String(entrada.texto || '').slice(0, limites.fatos));
  if (!fatos.trim()) falha(400, 'Informe os fatos do caso para o agente redigir a peça.');

  // 1. a tese jurídica (só ela vai ao Jusratio): a que a pessoa escreveu, ou uma que a IA formula SEM dado do caso
  let julgados = []; let avisoJus = null; let consultas = 0;
  const cfgJus = await noBanco(lerConfigJusratio);
  if (config.usar_jurisprudencia && cfgJus.ativo) {
    let tese = lerTexto(entrada.tese, { campo: 'a tese', max: 600 }) || '';
    if (!tese) {
      await etapa('tese');
      const t = await perguntar(ia, { sistema: 'Você resume, em até 2 frases, a TESE JURÍDICA genérica de um caso (o tema de direito a pesquisar), sem nomes, datas, valores, números nem fatos pessoais. Responda só com a tese.',
        usuario: fatos.slice(0, limites.fatosDaTese), modelo: config.modelo_ia, esforco: 'low', maxTokens: limites.saidaDaTese }, mapa, fetchFn, ctx.chamar);
      tese = t.recusou ? '' : t.texto.slice(0, 500);
    }
    // só o tema de direito sai para o Jusratio: nome, documento ou campo a completar que tenha entrado na tese é retirado
    tese = semMarcadores(esconder(tese)).replace(/\{\{[^{}]*\}\}/g, '').replace(/\s+/g, ' ').trim();
    if (tese) {
      await etapa('pesquisa');
      const orc = novoOrcamento(cfgJus.teto_por_peca);
      const pesq = await pesquisarJulgados(ctx.contaId, tese, { orcamento: orc, fetchFn: ctx.fetchJus, cfg: cfgJus });
      avisoJus = pesq.aviso;
      julgados = await conferirSuperacao(ctx.contaId, pesq.julgados, tese, { orcamento: orc, fetchFn: ctx.fetchJus, cfg: cfgJus });
      consultas = orc.usadas;
    } else avisoJus = 'Não consegui formular a tese para pesquisar.';
  } else if (config.usar_jurisprudencia) avisoJus = 'A pesquisa no Jusratio está desligada: nenhum julgado foi usado.';

  const superados = julgados.filter((j) => j.superado === true);
  const usaveis = julgados.filter((j) => j.superado !== true).map((j, i) => ({ ...j, ident: `J${i + 1}` }));
  if (usaveis.length) await noBanco(async () => { for (const j of usaveis) {
    await query(`INSERT INTO pecas_jurisprudencia (execucao_id, ident, tribunal, numero, data_julgamento, ementa, link, fonte_id, superado) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
      [execId, j.ident, j.tribunal, j.numero, j.data_julgamento, j.ementa, j.link, j.fonte_id, j.superado]);
  } });

  // 2. a redação
  const estilo = esconder(await noBanco(() => estiloDoAgente(config)));
  const apontamentos = entrada.apontamentos ? esconder(entrada.apontamentos) : '';
  const sistema = [
    `Você é redator(a) jurídico(a) de um escritório de advocacia brasileiro. Escreva um RASCUNHO de peça (módulo: ${MODULOS_PECA[config.modulo]}), em português do Brasil, no estilo do modelo do escritório. Um advogado vai revisar tudo antes de qualquer uso.`,
    'Regras obrigatórias:',
    '- Use SOMENTE os fatos do texto recebido. Não invente fatos, datas, valores, nomes nem documentos. Onde faltar um dado, escreva um campo a preencher no formato {{nome_do_dado}} (minúsculas e sublinhado).',
    '- Cite lei só quando tiver certeza do artigo; o advogado vai conferir.',
    usaveis.length
      ? '- Jurisprudência: cite SOMENTE os julgados da lista "JULGADOS PESQUISADOS", escrevendo apenas o identificador entre colchetes duplos, como [[J1]], no ponto do texto. Nunca escreva por conta própria número de processo, súmula, tema, ementa ou nome de relator.'
      : '- Jurisprudência: não há julgados pesquisados. NÃO cite nenhum julgado, súmula, tema nem ação de controle.',
    '- Formato: "# " antes de um título de seção; "> " antes de uma citação longa; "- " antes de cada item de lista; parágrafos separados por linha em branco. Sem negrito, sem outro markdown.',
    ...(ctx.regras || []),
    config.instrucoes ? `Instruções do escritório:\n${esconder(config.instrucoes)}` : '',
  ].filter(Boolean).join('\n');
  const usuario = [
    estilo ? `MODELO DE ESTILO DO ESCRITÓRIO (imite a estrutura e o tom, não os fatos):\n${estilo}` : '',
    usaveis.length ? `JULGADOS PESQUISADOS (cite só estes):\n${usaveis.map((j) => `${j.ident}: ${referencia(j)}\nEmenta: ${(j.ementa || '').slice(0, 900)}`).join('\n\n')}` : '',
    `FATOS DO CASO:\n${fatos}`,
    apontamentos ? `APONTAMENTOS INTERNOS DA EQUIPE:\n${apontamentos}` : '',
  ].filter(Boolean).join('\n\n');
  await etapa('redacao');
  const r = await perguntar(ia, { sistema, usuario, modelo: config.modelo_ia, esforco: config.esforco, maxTokens: limites.saida }, mapa, fetchFn, ctx.chamar);
  if (r.recusou) return { recusou: true, detalhes: { consultas_jusratio: consultas } };
  if (!r.texto.trim()) throw Object.assign(new Error('A IA não devolveu texto.'), { status: 502 });

  // 3. o rascunho: julgados trocados pelo dado guardado e o que não veio da pesquisa marcado
  const { doc, naoVerificados } = aplicarJulgados(validarDoc(marcacaoParaDoc(r.texto)), usaveis);
  return { doc, naoVerificados, usaveis, superados, avisoJus, cortado: !!r.cortado,
    detalhes: { marcadores: resumoDoMapa(mapa), consultas_jusratio: consultas, julgados: usaveis.length, superados: superados.length, aviso_jusratio: avisoJus, uso: r.uso } };
}

const TIPO_DA_PECA = { recursos: 'recurso', defesa: 'contestacao', inaugurais: 'inicial' };
/** A peça nasce SEMPRE rascunho (o padrão da tabela): aprovar e protocolar são atos de gente, em outro lugar. */
export const gravarPeca = ({ titulo, modulo, processoId, clienteId, cardId = null, doc, usuarioId, execId, relato = null }) => linha(`INSERT INTO pecas
    (titulo, tipo, processo_id, cliente_id, card_id, conteudo, criado_por, atualizado_por, agente_execucao_id, relato_id, relato_versao)
  VALUES ($1, $2, $3, $4, $5, $6, $7, $7, $8, $9, $10) RETURNING id, situacao`,
[titulo, TIPO_DA_PECA[modulo] || 'manifestacao', processoId || null, clienteId || null, cardId, JSON.stringify(doc), usuarioId ?? null, execId, relato?.id ?? null, relato?.versao ?? null]);

async function executarPeticionamento(ctx) {
  const { config, entrada, execId } = ctx;
  const p = await redigirPeca(ctx);
  if (p.recusou) return p;
  const { doc, naoVerificados, usaveis, superados, avisoJus } = p;
  const titulo = lerTexto(entrada.titulo, { campo: 'o título', max: 200 }) || `${ctx.nomeAgente} (rascunho)`;
  const peca = await gravarPeca({ titulo, modulo: config.modulo, processoId: entrada.processo_id, clienteId: entrada.cliente_id, doc, usuarioId: ctx.usuario?.id, execId });
  const conferencia = await conferirPeca(doc);
  return {
    saidaTipo: 'peca', pecaId: peca.id, texto: textoDoDoc(doc).slice(0, 4000),
    resultado: { peca_id: peca.id, situacao: peca.situacao, nao_verificadas: [...naoVerificados, ...conferencia.nao_verificadas],
      julgados: usaveis.map((j) => ({ ident: j.ident, tribunal: j.tribunal, numero: j.numero, data_julgamento: j.data_julgamento, link: j.link, superado: j.superado })),
      superados: superados.map((j) => ({ tribunal: j.tribunal, numero: j.numero })), aviso_jusratio: avisoJus, cortado: p.cortado },
    detalhes: p.detalhes,
  };
}

// ---------- atendimento ----------
async function executarAtendimento(ctx) {
  const { config, entrada, ia, fetchFn } = ctx;
  if (config.modelo === 'como_esta_meu_processo') {
    return responderComoEstaMeuProcesso(ctx);
  }
  const mapa = novoMapa();
  const msg = ocultar(String(entrada.texto || '').slice(0, 4000), mapa, { nomes: entrada.nomes || [] });
  if (!msg.trim()) falha(400, 'Escreva a mensagem do cliente para testar.');
  const permitidas = config.acoes;
  const sistema = [
    ocultar(config.prompt, mapa),
    'Responda SEMPRE em JSON, sem texto fora dele, neste formato: {"resposta": "texto para o cliente", "acao": null}.',
    `"acao" só pode ser uma destas: ${permitidas.length ? permitidas.map((a) => `"${a}"`).join(', ') : 'nenhuma (use null)'}; use null quando nenhuma for necessária.`,
    'Não prometa resultado de processo e não dê conselho jurídico. Dúvida jurídica ou reclamação: acao "passar_humano" (se permitida).',
  ].join('\n');
  const r = await perguntar(ia, { sistema, usuario: msg, modelo: config.modelo_ia, esforco: config.esforco, maxTokens: 2000 }, mapa, fetchFn);
  if (r.recusou) return { recusou: true };
  let j = null;
  try { j = JSON.parse(r.texto.slice(r.texto.indexOf('{'), r.texto.lastIndexOf('}') + 1)); } catch { /* resposta fora do formato */ }
  const resposta = typeof j?.resposta === 'string' ? j.resposta : r.texto;
  const pedida = typeof j?.acao === 'string' ? j.acao : null;
  return { saidaTipo: 'resposta', texto: resposta, resultado: { resposta, acao_pedida: pedida, acao_permitida: pedida ? permitidas.includes(pedida) : null,
    aviso: pedida && !permitidas.includes(pedida) ? 'A IA pediu uma ação que este agente não pode fazer; foi ignorada.' : null },
  detalhes: { marcadores: resumoDoMapa(mapa), uso: r.uso } };
}

// ---------- análise ----------
const TAREFA_PROMPT = {
  classificar_documento: 'Classifique o documento em UMA categoria curta (por exemplo: petição inicial, contestação, sentença, decisão, despacho, procuração, comprovante). Responda só com a categoria.',
  resumir_publicacao: 'Resuma a publicação em até 5 linhas, em português simples, dizendo o que aconteceu e se há prazo citado no texto. Use só o que está no texto.',
  preencher_campos: 'Extraia do texto os valores para os campos pedidos. Responda SÓ com um objeto JSON cujas chaves são as dos campos; omita o campo se o texto não trouxer o dado. Não invente.',
};
async function executarAnalise(ctx) {
  const { config, entrada, ia, fetchFn } = ctx;
  const mapa = novoMapa();
  const corpo = ocultar(String(entrada.texto || '').slice(0, 30000), mapa, { nomes: entrada.nomes || [] });
  if (!corpo.trim()) falha(400, 'Informe o texto para analisar.');
  const sistema = [TAREFA_PROMPT[config.tarefa],
    config.tarefa === 'preencher_campos' ? `Campos permitidos: ${config.campos_saida.join(', ') || '(nenhum)'}.` : '',
    config.instrucoes ? `Instruções do escritório:\n${ocultar(config.instrucoes, mapa)}` : ''].filter(Boolean).join('\n');
  const r = await perguntar(ia, { sistema, usuario: corpo, modelo: config.modelo_ia, esforco: config.esforco, maxTokens: 4000 }, mapa, fetchFn);
  if (r.recusou) return { recusou: true };
  let campos = null;
  if (config.tarefa === 'preencher_campos') {
    try {
      const j = JSON.parse(r.texto.slice(r.texto.indexOf('{'), r.texto.lastIndexOf('}') + 1));
      campos = Object.fromEntries(Object.entries(j).filter(([k, v]) => config.campos_saida.includes(k) && ['string', 'number', 'boolean'].includes(typeof v)).map(([k, v]) => [k, v]));
    } catch { campos = {}; }
  }
  return { saidaTipo: 'analise', texto: r.texto.trim(), campos, resultado: { texto: r.texto.trim(), campos }, detalhes: { marcadores: resumoDoMapa(mapa), uso: r.uso } };
}

const POR_TIPO = { peticionamento: executarPeticionamento, atendimento: executarAtendimento, analise: executarAnalise };

/**
 * Roda a versão atual do agente. origem: teste | automacao | manual | whatsapp. Agente desligado só roda como teste.
 * Devolve { execucao_id, ...saída }. Nunca aprova nem protocola nada.
 */
export async function executarAgente(id, entrada, { origem = 'manual', usuario = null, contaId, cardId = null, fetchFn = fetch, fetchJus = fetch, meta = {} } = {}) {
  const { a, v } = await lerAgente(id);
  if (v.config.tarefa === TAREFA_RELATO) falha(409, 'Este agente lê uma conversa: peça a análise na aba "Relato do caso" do cartão.');
  if (a.arquivado) falha(409, 'Este agente está arquivado.');
  if (!a.ativo && origem !== 'teste') falha(409, 'Este agente está desligado. Teste e ligue na tela de Agentes de IA.');
  const ia = await iaDoEscritorio(v.config);
  const exec = await linha(`INSERT INTO agentes_execucoes (agente_id, versao, origem, usuario_id, card_id) VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [id, a.versao_atual, origem, usuario?.id ?? null, cardId]);
  try {
    const r = await POR_TIPO[a.tipo]({ config: v.config, entrada, ia, fetchFn, fetchJus, execId: exec.id, contaId, usuario, nomeAgente: a.nome, origem });
    if (r.recusou) {
      await query(`UPDATE agentes_execucoes SET situacao = 'recusada', erro = $2, detalhes = $3 WHERE id = $1`, [exec.id, `${PROVEDORES_AGENTE[ia.provedor].nome} recusou o pedido.`, JSON.stringify(r.detalhes || {})]);
      await registrarAuditoria({ usuario, acao: 'agente.executar', entidade: 'agentes', entidadeId: id, depois: { execucao: exec.id, versao: a.versao_atual, origem, situacao: 'recusada', ...meta } });
      falha(422, `${PROVEDORES_AGENTE[ia.provedor].nome} recusou este pedido. Reescreva o texto ou peça a uma pessoa.`, { execucao_id: exec.id });
    }
    await query(`UPDATE agentes_execucoes SET situacao = 'ok', saida_tipo = $2, peca_id = $3, detalhes = $4 WHERE id = $1`,
      [exec.id, r.saidaTipo, r.pecaId || null, JSON.stringify({ provedor: ia.provedor, modelo: v.config.modelo_ia, esforco: v.config.esforco, ...(r.detalhes || {}) })]);
    await registrarAuditoria({ usuario, acao: 'agente.executar', entidade: 'agentes', entidadeId: id,
      depois: { execucao: exec.id, versao: a.versao_atual, origem, saida: r.saidaTipo, ...(cardId ? { card_id: cardId } : {}), ...meta } });
    if (r.pecaId) await registrarAuditoria({ usuario, acao: 'peca.gerar', entidade: 'pecas', entidadeId: r.pecaId, depois: { por_agente: id, agente_versao: a.versao_atual, execucao: exec.id, ...meta } });
    return { execucao_id: exec.id, agente: { id, nome: a.nome, versao: a.versao_atual }, ...r };
  } catch (e) {
    if (e.status !== 422) {
      await query(`UPDATE agentes_execucoes SET situacao = 'erro', erro = $2 WHERE id = $1`, [exec.id, String(e.status ? e.message : 'Erro interno.').slice(0, 300)]).catch(() => {});
      if (!e.status) console.error(`Agente ${id}:`, e);
    }
    throw e.status ? e : Object.assign(new Error('Não consegui rodar o agente agora. Tente de novo em instantes.'), { status: 502 });
  }
}

export const execucoesDoAgente = (id) => linhas(`SELECT e.id, e.versao, e.origem, e.situacao, e.saida_tipo, e.peca_id, e.card_id, e.erro, e.criado_em, u.nome AS usuario_nome,
    (e.detalhes->>'consultas_jusratio')::int AS consultas_jusratio
  FROM agentes_execucoes e LEFT JOIN usuarios u ON u.id = e.usuario_id WHERE e.agente_id = $1 ORDER BY e.id DESC LIMIT 50`, [id]);
