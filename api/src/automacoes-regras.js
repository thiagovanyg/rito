// Automações dos quadros: as regras puras (o que é um gatilho, uma condição e uma ação, e como se conferem) e os
// textos com variáveis, como {{card.titulo}} ou {{hoje+3}}. Sem banco: quem chama entrega o que existe no escritório.
// O motor que executa está em src/automacoes.js.
import { booleano, falha, inteiro, opcao, texto } from './http.js';
import { somarDias } from './datas.js';
import { validarValor, vazio } from './fluxos.js';

export const GATILHOS = {
  card_criado: 'Um cartão é criado',
  entrou_fase: 'O cartão entra em uma fase',
  saiu_fase: 'O cartão sai de uma fase',
  campo_atualizado: 'Um campo é alterado',
  prazo_vence: 'O prazo fatal do cartão está para vencer',
  prazo_venceu: 'O prazo fatal do cartão venceu',
  agendado: 'Em um horário marcado',
  whatsapp_recebida: 'Chega mensagem no WhatsApp',
  intimacao_nova: 'Chega intimação nova',
  documento_assinado: 'Um contrato é assinado (ZapSign)',
  webhook: 'Outro sistema envia dados (webhook)',
};
export const ACOES = {
  mover: 'Mover para outra fase',
  enviar: 'Enviar para outro quadro',
  atualizar_campo: 'Preencher um campo',
  atribuir: 'Definir o responsável',
  criar_card: 'Criar um cartão',
  criar_tarefa: 'Criar uma tarefa',
  comentar: 'Escrever um comentário',
  criar_compromisso: 'Marcar na agenda',
  whatsapp: 'Enviar mensagem de WhatsApp',
  zapsign_contrato: 'Gerar contrato no ZapSign',
  drive_pasta: 'Criar pasta no Google Drive',
  drive_enviar: 'Enviar os arquivos do cartão ao Google Drive',
  google_evento: 'Criar evento no Google Agenda',
  ativar_cliente: 'Cadastrar cliente e abrir o caso (Ativação)',
  pedir_documentos: 'Pedir os documentos do tipo de ação',
  agente_ia: 'Rodar um agente de IA',
  webhook: 'Avisar outro sistema (webhook)',
  esperar: 'Esperar um tempo',
};
// já aparecem na tela, mas só funcionam quando a etapa delas ficar pronta
export const EM_BREVE = { gatilhos: {}, acoes: {} };
export const OPERADORES_AUTO = ['igual', 'diferente', 'preenchido', 'vazio', 'contem', 'maior', 'menor', 'antes_de', 'depois_de'];
export const CAMPOS_FIXOS = { titulo: 'texto_curto', fase_id: 'numero', responsavel_id: 'responsavel', tags: 'tag', prazo: 'data' };
export const ORIGENS = ['manual', 'automacao', 'webhook', 'whatsapp'];
export const BUSCAR_POR = ['telefone', 'cpf', 'id_externo'];
export const UNIDADES = { minutos: 60000, horas: 3600000, dias: 86400000 };
export const VARIAVEIS = ['hoje', 'card.titulo', 'card.fase', 'card.responsavel', 'card.prazo', 'card.id', 'cliente.nome',
  'contato.nome', 'contato.telefone', 'mensagem.texto', 'intimacao.processo', 'intimacao.tribunal', 'intimacao.tipo', 'intimacao.data'];
// tipos que automação e webhook não preenchem: apontam para registros do escritório (cliente, processo, arquivo...)
export const TIPOS_PROTEGIDOS = ['arquivo', 'responsavel', 'vinculo_cliente', 'vinculo_processo', 'vinculo_caso'];

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const VAR = /\{\{\s*([a-z0-9_.]+)(?:\s*([+-])\s*(\d{1,4}))?\s*\}\}/g;

// ---------- variáveis ----------
export const variaveisDe = (modelo) => [...String(modelo || '').matchAll(VAR)].map((m) => m[1]);

const dataBr = (s) => String(s).replace(/^(\d{4})-(\d{2})-(\d{2})T?(.*)$/, (_, a, m, d, resto) => `${d}/${m}/${a}${resto ? ` ${resto.slice(0, 5)}` : ''}`);
export function formatar(valor, tipo) {
  if (valor === undefined || valor === null || valor === '') return '';
  if (Array.isArray(valor)) return valor.join(', ');
  if (tipo === 'declaracao' || typeof valor === 'boolean') return valor ? 'sim' : 'não';
  if (tipo === 'moeda') return `R$ ${(Number(valor) / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`;
  if (tipo === 'data' || tipo === 'vencimento' || tipo === 'data_hora') return dataBr(valor);
  if (tipo === 'mes_ano') return String(valor).replace(/^(\d{4})-(\d{2})$/, '$2/$1');
  return String(valor);
}

const deslocado = (r, sinal, n) => (sinal && r.valor && /^\d{4}-\d{2}-\d{2}/.test(r.valor)
  ? somarDias(String(r.valor).slice(0, 10), (sinal === '-' ? -1 : 1) * Number(n)) : r.valor);

/** Texto com as variáveis trocadas. `resolver(nome)` devolve { valor, tipo }. */
export function preencher(modelo, resolver) {
  return String(modelo ?? '').replace(VAR, (_, nome, sinal, n) => {
    const r = resolver(nome);
    return formatar(deslocado(r, sinal, n), r.tipo);
  });
}
/** Quando o texto é só uma variável ({{hoje+3}}), devolve o valor cru (data ISO, centavos, lista), para gravar em campo. */
export function valorDoModelo(modelo, resolver) {
  const t = String(modelo ?? '').trim();
  const m = t.match(new RegExp(`^${VAR.source}$`));
  if (!m) return preencher(modelo, resolver);
  const r = resolver(m[1]);
  return deslocado(r, m[2], m[3]) ?? '';
}

// ---------- condições ----------
function padronizar(v, tipo) {
  if (tipo === 'moeda' || tipo === 'numero') {
    try { const n = validarValor({ tipo, rotulo: 'valor' }, v); return n === null ? '' : String(n); } catch { return String(v).trim().toLowerCase(); }
  }
  if (tipo === 'telefone') return String(v).replace(/\D/g, '').replace(/^55(?=\d{10,11}$)/, '');
  if (tipo === 'cpf' || tipo === 'cnpj' || tipo === 'cpf_cnpj') return String(v).replace(/\D/g, '');
  if (tipo === 'declaracao') return /^(sim|s|true|1)$/i.test(String(v)) || v === true ? 'true' : 'false';
  return String(v).trim().toLowerCase();
}
const comoData = (v) => String(v).trim().replace(/^(\d{2})\/(\d{2})\/(\d{4})/, '$3-$2-$1').slice(0, 10);

export function comparar(operador, valor, tipo, alvo) {
  const semValor = vazio(valor, tipo);
  if (operador === 'vazio') return semValor;
  if (operador === 'preenchido') return !semValor;
  const itens = (Array.isArray(valor) ? valor : [valor ?? '']).map((x) => padronizar(x, tipo));
  const a = padronizar(alvo ?? '', tipo);
  if (operador === 'igual') return itens.includes(a);
  if (operador === 'diferente') return !itens.includes(a);
  if (operador === 'contem') return a !== '' && (Array.isArray(valor) ? itens.includes(a) : itens[0].includes(a));
  if (semValor || String(alvo ?? '').trim() === '') return false;
  if (operador === 'maior' || operador === 'menor') {
    const x = Number(itens[0]), y = Number(a);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
    return operador === 'maior' ? x > y : x < y;
  }
  const x = comoData(valor), y = comoData(alvo);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(x) || !/^\d{4}-\d{2}-\d{2}$/.test(y)) return false;
  return operador === 'antes_de' ? x < y : x > y;
}

/** `obter(campo)` devolve { valor, tipo }; `resolver` troca as variáveis do valor comparado. */
export function condicoesAtendidas(condicoes, obter, resolver) {
  const itens = condicoes?.itens || [];
  if (!itens.length) return true;
  const um = (c) => {
    const { valor, tipo } = obter(c.campo);
    return comparar(c.operador, valor, tipo, c.valor === null || c.valor === undefined ? '' : valorDoModelo(c.valor, resolver));
  };
  return condicoes.modo === 'qualquer' ? itens.some(um) : itens.every(um);
}

// ---------- conferência da definição ----------
// ctx: { fluxo, fluxos: Map id → { id, nome, ativo, fases }, cat: { porChave }, membros: Set, numeros: Map, oabs: Set }
const exigirObjeto = (v, oque) => { if (!v || typeof v !== 'object' || Array.isArray(v)) falha(400, `${oque} inválido.`); return v; };
function exigirLista(v, oque, max, { min = 0 } = {}) {
  if (v === undefined || v === null) v = [];
  if (!Array.isArray(v) || v.length > max) falha(400, `${oque}: envie uma lista com até ${max} itens.`);
  if (v.length < min) falha(400, `${oque}: informe pelo menos ${min}.`);
  return v;
}

function faseDe(ctx, fluxoId, bruto, { obrigatoria = false, oque = 'a fase' } = {}) {
  const id = inteiro(bruto, { campo: oque, obrigatorio: obrigatoria });
  if (!id) return null;
  if (!ctx.fluxos.get(fluxoId)?.fases.some((f) => f.id === id)) falha(400, `Escolha ${oque} entre as fases do quadro.`);
  return id;
}

function campoDe(ctx, chave, { protegido = false } = {}) {
  const c = ctx.cat.porChave.get(String(chave || ''));
  if (!c) falha(400, `Campo não encontrado: ${String(chave || '').slice(0, 60) || '(vazio)'}.`);
  if (protegido && TIPOS_PROTEGIDOS.includes(c.tipo)) falha(400, `${c.rotulo}: este tipo de campo não pode ser preenchido por automação.`);
  return c.chave;
}

function membroDe(ctx, bruto, oque = 'o responsável') {
  const id = inteiro(bruto, { campo: oque });
  if (id && !ctx.membros.has(id)) falha(400, 'Responsável não encontrado na equipe do escritório.');
  return id || null;
}

function modelo(ctx, v, oque, { max = 500, obrigatorio = false } = {}) {
  const t = texto(v, { campo: oque, max, obrigatorio }) || '';
  if (t.replace(VAR, '').includes('{{')) falha(400, `${oque}: há uma variável mal escrita (use {{nome}}).`);
  for (const nome of variaveisDe(t)) {
    if (VARIAVEIS.includes(nome)) continue;
    if (nome.startsWith('campo.') && ctx.cat.porChave.has(nome.slice(6))) continue;
    falha(400, `${oque}: variável desconhecida {{${nome.slice(0, 60)}}}.`);
  }
  return t;
}

const quantidade = (v, oque, min, max) => {
  const n = v === undefined || v === null || v === '' ? null : Number(v);
  if (n === null || !Number.isInteger(n) || n < min || n > max) falha(400, `${oque}: informe um número de ${min} a ${max}.`);
  return n;
};

export function lerGatilho(bruto, ctx) {
  const g = exigirObjeto(bruto, 'O "Quando"');
  if (EM_BREVE.gatilhos[g.tipo]) falha(400, `"${EM_BREVE.gatilhos[g.tipo]}" ainda não está disponível.`);
  if (!Object.hasOwn(GATILHOS, g.tipo)) falha(400, 'Escolha quando a automação deve rodar.');
  const tipo = g.tipo;
  const fase = (opcoes) => faseDe(ctx, ctx.fluxo.id, g.fase_id, opcoes);
  switch (tipo) {
    case 'card_criado': return { tipo, fase_id: fase(), origem: opcao(g.origem, ORIGENS, { campo: 'origem' }) || null };
    case 'entrou_fase': case 'saiu_fase': return { tipo, fase_id: fase({ obrigatoria: true }) };
    case 'campo_atualizado': return { tipo, modo: opcao(g.modo, ['qualquer', 'todos'], { campo: 'modo', padrao: 'qualquer' }),
      campos: [...new Set(exigirLista(g.campos, 'Campos alterados', 20, { min: 1 }).map((c) => campoDe(ctx, c)))] };
    case 'prazo_vence': return { tipo, fase_id: fase(), dias: quantidade(g.dias, 'Dias antes do vencimento', 0, 365) };
    case 'prazo_venceu': return { tipo, fase_id: fase() };
    case 'agendado': {
      if (!HORA.test(g.hora || '')) falha(400, 'Informe o horário (por exemplo, 08:00).');
      const dias = [...new Set(exigirLista(g.dias_semana, 'Dias da semana', 7, { min: 1 }).map((d) => quantidade(d, 'Dia da semana', 0, 6)))].sort();
      return { tipo, fase_id: fase(), hora: g.hora, dias_semana: dias };
    }
    case 'whatsapp_recebida': {
      const numero = inteiro(g.numero_id, { campo: 'o número' });
      if (numero && !ctx.numeros.has(numero)) falha(400, 'Número de WhatsApp não encontrado.');
      return { tipo, numero_id: numero || null };
    }
    case 'documento_assinado': return { tipo, fase_id: fase() };
    case 'intimacao_nova': {
      const oab = inteiro(g.oab_id, { campo: 'a OAB' });
      if (oab && !ctx.oabs.has(oab)) falha(400, 'OAB não encontrada.');
      return { tipo, oab_id: oab || null };
    }
    default: { // webhook recebido
      const buscar = opcao(g.buscar_por, BUSCAR_POR, { campo: 'a chave de busca' }) || null;
      const destinos = new Set();
      const mapa = exigirLista(g.mapa, 'Dados recebidos', 40, { min: 1 }).map((item) => {
        const de = texto(item?.de, { campo: 'o nome do dado recebido', max: 120, obrigatorio: true });
        if (!/^[\w-]+(\.[\w-]+){0,4}$/.test(de)) falha(400, `Nome de dado inválido: ${de.slice(0, 60)} (use letras, números, _ e ponto).`);
        let para = String(item?.para || '');
        if (para.startsWith('campo:')) para = `campo:${campoDe(ctx, para.slice(6), { protegido: true })}`;
        else if (para !== 'titulo' && para !== 'id_externo') falha(400, 'Escolha onde guardar cada dado recebido.');
        if (destinos.has(para)) falha(400, 'Dois dados recebidos apontam para o mesmo lugar.');
        destinos.add(para);
        return { de, para };
      });
      if (buscar === 'id_externo' && !destinos.has('id_externo')) falha(400, 'Para procurar pelo código externo, diga qual dado é o código.');
      if (buscar === 'telefone' || buscar === 'cpf') {
        const tem = [...destinos].some((d) => d.startsWith('campo:') && ctx.cat.porChave.get(d.slice(6))?.tipo === buscar);
        if (!tem) falha(400, `Para procurar por ${buscar === 'cpf' ? 'CPF' : 'telefone'}, um dos dados precisa ir para um campo desse tipo.`);
      }
      return { tipo, fase_id: fase(), buscar_por: buscar, mapa };
    }
  }
}

export function lerCondicoes(bruto, ctx) {
  if (bruto === undefined || bruto === null) return { modo: 'todas', itens: [] };
  const c = exigirObjeto(bruto, 'O "Se"');
  return {
    modo: opcao(c.modo, ['todas', 'qualquer'], { campo: 'modo', padrao: 'todas' }),
    itens: exigirLista(c.itens, 'Condições', 20).map((item) => {
      const campo = Object.hasOwn(CAMPOS_FIXOS, item?.campo) ? item.campo : campoDe(ctx, item?.campo);
      const operador = opcao(item?.operador, OPERADORES_AUTO, { campo: 'comparação', padrao: 'igual' });
      const semValor = operador === 'vazio' || operador === 'preenchido';
      return { campo, operador, valor: semValor ? null : modelo(ctx, item?.valor === null || item?.valor === undefined ? '' : String(item.valor), 'Valor da condição', { max: 200 }) };
    }),
  };
}

function lerAcao(a, ctx) {
  exigirObjeto(a, 'Ação');
  if (EM_BREVE.acoes[a.tipo]) falha(400, `"${EM_BREVE.acoes[a.tipo]}" ainda não está disponível.`);
  if (!Object.hasOwn(ACOES, a.tipo)) falha(400, 'Ação desconhecida.');
  const tipo = a.tipo;
  switch (tipo) {
    case 'mover': {
      // a fase pode ser deste quadro ou de outro (cartão que já foi enviado para lá)
      const id = inteiro(a.fase_id, { campo: 'a fase', obrigatorio: true });
      if (![...ctx.fluxos.values()].some((f) => f.fases.some((x) => x.id === id))) falha(400, 'Fase não encontrada.');
      return { tipo, fase_id: id };
    }
    case 'enviar': {
      const fluxoId = inteiro(a.fluxo_id, { campo: 'o quadro de destino', obrigatorio: true });
      if (!ctx.fluxos.has(fluxoId)) falha(400, 'Quadro de destino não encontrado.');
      return { tipo, fluxo_id: fluxoId, fase_id: faseDe(ctx, fluxoId, a.fase_id) };
    }
    case 'atualizar_campo': {
      const campo = ['titulo', 'tags', 'prazo'].includes(a.campo) ? a.campo : campoDe(ctx, a.campo, { protegido: true });
      return { tipo, campo, valor: modelo(ctx, a.valor === null || a.valor === undefined ? '' : String(a.valor), 'Valor do campo', { max: 5000 }) };
    }
    case 'atribuir': return { tipo, usuarios: [...new Set(exigirLista(a.usuarios, 'Responsáveis', 30, { min: 1 }).map((x) => membroDe(ctx, x)).filter(Boolean))] };
    case 'criar_card': {
      const fluxoId = inteiro(a.fluxo_id, { campo: 'o quadro' }) || ctx.fluxo.id;
      if (!ctx.fluxos.has(fluxoId)) falha(400, 'Quadro não encontrado.');
      return { tipo, fluxo_id: fluxoId, fase_id: faseDe(ctx, fluxoId, a.fase_id), titulo: modelo(ctx, a.titulo, 'Título do novo cartão', { max: 200, obrigatorio: true }),
        valores: exigirLista(a.valores, 'Campos do novo cartão', 30).map((v) => ({ campo: campoDe(ctx, v?.campo, { protegido: true }), valor: modelo(ctx, String(v?.valor ?? ''), 'Valor do campo', { max: 5000 }) })),
        so_sem_cartao: booleano(a.so_sem_cartao, true) };
    }
    case 'criar_tarefa': return { tipo, titulo: modelo(ctx, a.titulo, 'Título da tarefa', { max: 200, obrigatorio: true }),
      descricao: modelo(ctx, a.descricao, 'Descrição da tarefa', { max: 5000 }) || null, responsavel_id: membroDe(ctx, a.responsavel_id),
      prazo_dias_uteis: a.prazo_dias_uteis === null || a.prazo_dias_uteis === undefined || a.prazo_dias_uteis === '' ? null : quantidade(a.prazo_dias_uteis, 'Prazo da tarefa (dias úteis)', 0, 365),
      // vencer antes de uma data do cartão (ex.: 3 dias antes do fatal); sem a data, vence no dia
      ...(a.data_do_campo ? { data_do_campo: a.data_do_campo === 'prazo' ? 'prazo' : campoDe(ctx, a.data_do_campo), dias_antes: quantidade(a.dias_antes ?? 0, 'Quantos dias antes', 0, 365) } : {}),
      ...(booleano(a.sempre_com_responsavel, false) ? { sempre_com_responsavel: true } : {}),
      ...(booleano(a.so_sem_tarefa, false) ? { so_sem_tarefa: true } : {}) };
    case 'comentar': return { tipo, texto: modelo(ctx, a.texto, 'Comentário', { max: 5000, obrigatorio: true }) };
    case 'criar_compromisso': {
      if (!HORA.test(a.hora || '')) falha(400, 'Informe o horário do compromisso (por exemplo, 14:00).');
      return { tipo, tipo_compromisso: opcao(a.tipo_compromisso, ['atendimento', 'audiencia', 'pericia', 'outro'], { campo: 'o tipo', padrao: 'outro' }),
        titulo: modelo(ctx, a.titulo, 'Título do compromisso', { max: 200, obrigatorio: true }), em_dias_uteis: quantidade(a.em_dias_uteis ?? 0, 'Daqui a quantos dias úteis', 0, 365),
        hora: a.hora, responsavel_id: membroDe(ctx, a.responsavel_id) };
    }
    case 'zapsign_contrato': case 'ativar_cliente': case 'pedir_documentos': case 'drive_enviar': return { tipo };
    case 'drive_pasta': return { tipo, ...(a.campo_link ? { campo_link: campoDe(ctx, a.campo_link, { protegido: true }) } : {}) }; // o link da pasta pode ir para um campo do cartão
    case 'google_evento': {
      if (!HORA.test(a.hora || '')) falha(400, 'Informe o horário do evento (por exemplo, 14:00).');
      return { tipo, titulo: modelo(ctx, a.titulo, 'Título do evento', { max: 200, obrigatorio: true }), em_dias_uteis: quantidade(a.em_dias_uteis ?? 0, 'Daqui a quantos dias úteis', 0, 365),
        hora: a.hora, duracao_min: quantidade(a.duracao_min ?? 60, 'Duração (minutos)', 5, 1440) };
    }
    case 'agente_ia': {
      const agenteId = inteiro(a.agente_id, { campo: 'o agente', obrigatorio: true });
      const ag = ctx.agentes?.get(agenteId);
      if (!ag) falha(400, 'Agente não encontrado (ou arquivado).');
      if (ag.tipo === 'atendimento') falha(400, 'Agente de atendimento responde no WhatsApp: aqui use um de peticionamento ou de análise.');
      // peticionamento sempre gera o RASCUNHO da peça (quem aprova é um advogado); análise escreve um comentário ou preenche campos
      const saida = ag.tipo === 'peticionamento' ? 'peca' : opcao(a.saida, ['comentario', 'campo', 'campos'], { campo: 'o que fazer com o resultado', padrao: 'comentario' });
      return { tipo, agente_id: agenteId, entrada: modelo(ctx, a.entrada, 'O texto para o agente', { max: 5000, obrigatorio: true }), tese: modelo(ctx, a.tese ?? '', 'A tese a pesquisar', { max: 600 }), saida,
        ...(saida === 'campo' ? { campo: campoDe(ctx, a.campo, { protegido: true }) } : {}) };
    }
    case 'whatsapp': {
      const numero = inteiro(a.numero_id, { campo: 'o número que envia', obrigatorio: true });
      const n = ctx.numeros.get(numero);
      if (!n) falha(400, 'Número de WhatsApp não encontrado.');
      if (n.funcao === 'pessoal') falha(400, `O número "${n.nome}" é pessoal: nenhuma automação nem IA envia por ele.`);
      if (!n.envia_automacao) falha(400, `O número "${n.nome}" não está liberado para envio automático.`);
      // modelo aprovado pela Meta: usado só quando o contato está fora da janela de 24 h (API oficial)
      let modeloMeta = null;
      if (a.modelo_meta && (a.modelo_meta.nome || a.modelo_meta.idioma)) {
        const nome = texto(a.modelo_meta.nome, { campo: 'o nome do modelo da Meta', max: 100, obrigatorio: true });
        if (!/^[a-z0-9_]{1,100}$/.test(nome)) falha(400, 'O nome do modelo da Meta usa só letras minúsculas, números e _.');
        const idioma = texto(a.modelo_meta.idioma || 'pt_BR', { campo: 'o idioma do modelo', max: 10 });
        if (!/^[a-z]{2}(_[A-Z]{2})?$/.test(idioma)) falha(400, 'Idioma do modelo inválido (exemplo: pt_BR).');
        const variaveis = (Array.isArray(a.modelo_meta.variaveis) ? a.modelo_meta.variaveis : []).slice(0, 10)
          .map((v) => modelo(ctx, v, 'Variável do modelo', { max: 300, obrigatorio: true }));
        modeloMeta = { nome, idioma, variaveis };
      }
      let campoTelefone = a.telefone_campo || null;
      if (campoTelefone) {
        campoTelefone = campoDe(ctx, campoTelefone);
        if (ctx.cat.porChave.get(campoTelefone).tipo !== 'telefone') falha(400, 'O destinatário precisa ser um campo de telefone.');
      }
      return { tipo, numero_id: numero, telefone_campo: campoTelefone, texto: modelo(ctx, a.texto, 'Mensagem', { max: 2000, obrigatorio: true }),
        ...(modeloMeta ? { modelo_meta: modeloMeta } : {}) };
    }
    case 'webhook': {
      let gravar = null;
      if (a.gravar?.caminho || a.gravar?.campo) {
        const caminho = texto(a.gravar.caminho, { campo: 'o nome do dado da resposta', max: 120, obrigatorio: true });
        if (!/^[\w-]+(\.[\w-]+){0,4}$/.test(caminho)) falha(400, 'Nome do dado da resposta inválido.');
        gravar = { caminho, campo: campoDe(ctx, a.gravar.campo, { protegido: true }) };
      }
      return { tipo, url: a.url, campos: [...new Set(exigirLista(a.campos, 'Campos enviados', 50).map((c) => campoDe(ctx, c)))], gravar };
    }
    default: { // esperar
      const unidade = opcao(a.unidade, Object.keys(UNIDADES), { campo: 'a unidade', padrao: 'minutos' });
      return { tipo, unidade, quantidade: quantidade(a.quantidade, 'Tempo de espera', 1, 999) };
    }
  }
}

export const lerAcoes = (bruto, ctx) => exigirLista(bruto, 'Ações', 20, { min: 1 }).map((a) => lerAcao(a, ctx));

/** Campos personalizados citados pela automação (para barrar quem não pode ver valores em R$). */
export function camposCitados({ gatilho, condicoes, acoes }) {
  const chaves = new Set();
  const doTexto = (t) => { for (const v of variaveisDe(t)) if (v.startsWith('campo.')) chaves.add(v.slice(6)); };
  for (const c of gatilho.campos || []) chaves.add(c);
  for (const m of gatilho.mapa || []) if (m.para.startsWith('campo:')) chaves.add(m.para.slice(6));
  for (const c of condicoes.itens) { chaves.add(c.campo); doTexto(c.valor); }
  for (const a of acoes) {
    for (const t of [a.valor, a.titulo, a.descricao, a.texto]) doTexto(t);
    if (a.tipo === 'atualizar_campo') chaves.add(a.campo);
    for (const v of a.valores || []) { chaves.add(v.campo); doTexto(v.valor); }
    for (const c of a.campos || []) chaves.add(c);
    if (a.gravar) chaves.add(a.gravar.campo);
    if (a.campo_link) chaves.add(a.campo_link);
  }
  return chaves;
}
