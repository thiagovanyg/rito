// O WhatsApp como secretária do escritório: confirma atendimento marcado, manda instruções antes da audiência,
// responde "1/2/SAIR" dos lembretes, avisa o horário de atendimento e diz quais processos cada cliente pode consultar.
//
// Regras dos lembretes (as mesmas de uma secretária cuidadosa):
//   • só para cliente que AUTORIZOU receber pelo WhatsApp (clientes.whatsapp_autorizado; LGPD) e tem telefone;
//   • um lembrete de cada tipo por compromisso, X horas antes (atendimento 24 h, audiência 48 h; ajustável);
//   • só sai dentro do horário permitido (08:00–20:00) e com pausa variável entre mensagens (o WhatsApp bloqueia
//     número que dispara mensagens em sequência), com limite por dia;
//   • antes de enviar, confere de novo: compromisso ainda marcado e cliente ainda autoriza;
//   • "1" confirma, "2" pede para remarcar (vai para a equipe no Radar), "SAIR" tira a autorização e cancela a fila.
//     1 e 2 só valem como resposta a um lembrete ainda sem resposta;
//   • a equipe respondeu na conversa: o assistente fica quieto ali por algumas horas (os lembretes continuam).
import { avisoAindaVale } from './cerebro.js';
import { banco, comConta, linha, linhas, query, transacao, fusoAtual } from './db.js';
import { falha, texto, inteiro, opcao, booleano } from './http.js';
import { ehJuridico, veTodosProcessos } from './auth.js';
import { jidDoTelefone, provedor } from './whatsapp.js';
import { lerAjustes } from './ajustes.js';

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// ---------- configuração ----------
export const MODELOS_PADRAO = {
  confirmacao: 'Olá, {nome}! Aqui é a secretaria do {escritorio}. Lembrete do seu {tipo} {quando}{com_quem}{onde}.\n\nResponda *1* para confirmar ou *2* se precisar remarcar.\n\n_Para não receber mais lembretes, responda SAIR._',
  instrucoes: 'Olá, {nome}! Aqui é a secretaria do {escritorio}. Sua {tipo}{do_processo} é {quando}{onde}.\n\nAlgumas orientações:\n{instrucoes}\n\nResponda *1* para confirmar que recebeu ou *2* se tiver algum imprevisto.\n\n_Para não receber mais lembretes, responda SAIR._',
  instrucoes_presencial: '• Chegue com 30 minutos de antecedência.\n• Leve documento oficial com foto (RG ou CNH).\n• Use roupa discreta: evite bermuda, chinelo e regata.\n• Se houver testemunhas, elas vão junto, com documento com foto.\n• Não converse sobre o processo com a outra parte sem o seu advogado.',
  instrucoes_online: '• Entre no link 15 minutos antes: {link}\n• Teste antes a câmera, o microfone e a internet; fique num lugar silencioso e iluminado.\n• Tenha à mão um documento oficial com foto.\n• Se houver testemunhas, combine com o escritório como elas vão entrar.\n• Se a conexão cair, entre de novo e avise o escritório.',
  confirmou: 'Obrigada, {nome}! Está confirmado: {tipo} {quando}. ✅',
  remarcar: 'Tudo bem, {nome}! Avisei a equipe e vamos falar com você para combinar um novo horário.',
  remarcar_audiencia: 'Certo, {nome}. Avisei o seu advogado, que vai falar com você ainda hoje. A data da audiência é do juízo: não deixe de ir sem falar com a gente.',
  sair: 'Pronto, {nome}: você não vai mais receber lembretes automáticos por aqui. Se mudar de ideia, é só avisar o escritório.',
  // saudação ao contato novo (lead), sem IA: variáveis {escritorio} e {nome} (primeiro nome do contato); também vale {{escritorio}}
  saudacao_lead: 'Olá! Recebemos sua mensagem no {escritorio}. Uma pessoa da equipe vai responder por aqui assim que possível.',
  fora_expediente: 'Nosso atendimento é {expediente}. Sua mensagem ficou registrada e respondemos assim que abrirmos.',
  // respostas automáticas ao cliente cadastrado (src/atendimento.js). {opcoes} = a lista numerada do menu, montada na hora
  cliente_menu: 'Olá, {nome}! Aqui é a secretaria virtual do {escritorio}.\nPosso ajudar com:\n{opcoes}\nResponda com o número.',
  cliente_atendente: 'Certo, {nome}! Avisei a equipe, que vai responder por aqui assim que possível.',
  cliente_sem_consulta: 'A consulta do andamento por aqui não está liberada para o seu cadastro. Avisei a equipe, que vai responder por aqui.',
  cliente_sem_compromisso: 'Não encontrei compromisso marcado para você. Se quiser marcar um atendimento, responda 2 que a equipe fala com você.',
  cliente_recebida: 'Recebi sua mensagem e passei para a equipe, que vai responder por aqui.',
};

export const CONFIG_PADRAO = {
  consulta_processos: 'alguns',                 // todos | nenhum | alguns (o advogado libera processo por processo)
  confirmar_atendimento: { ativo: true, horas: 24 },
  instrucoes_audiencia: { ativo: true, horas: 48 },
  janela: { ini: '08:00', fim: '20:00' },       // lembretes só saem nesse horário
  expediente: { dias: [1, 2, 3, 4, 5], ini: '09:00', fim: '18:00' },
  pausa_horas: 12,                              // a equipe respondeu: o assistente fica quieto por esse tempo
  intervalo_s: 20,                              // pausa entre lembretes (varia entre 1x e 2x)
  limite_dia: 150,
  // aviso automático ao cliente quando chega ato relevante no processo dele (src/cerebro.js):
  // automatico (vai pela fila) | revisar (fica esperando o advogado aprovar) | desligado; ia: a IA deixa o texto natural
  atualizar_cliente: { modo: 'automatico', ia: true },
  // ritmo das respostas automáticas da Organização (src/wa-ritmo.js): a espera é sorteada entre o mínimo e o máximo
  ritmo: { espera_min_s: 20, espera_max_s: 60, digitando: true, intervalo_s: 30 },
  saudacao_lead: { ativo: true },               // a mensagem de boas-vindas ao contato novo (texto em modelos.saudacao_lead)
  modelos: MODELOS_PADRAO,
};

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
export function mesclarConfig(salva = {}) {
  const c = structuredClone(CONFIG_PADRAO);
  for (const k of Object.keys(c)) {
    if (salva[k] === undefined) continue;
    c[k] = typeof c[k] === 'object' && !Array.isArray(c[k]) ? { ...c[k], ...salva[k] } : salva[k];
  }
  return c;
}

// fuso: o do escritório (Ajustes; AC/AM não são o horário de Brasília). Não é gravado com a config (vem dos Ajustes).
export async function lerConfig() {
  const cfg = mesclarConfig((await linha('SELECT config FROM wa_conexoes'))?.config || {});
  cfg.fuso = (await lerAjustes()).fuso;
  return cfg;
}

// Saudação e respostas ao cliente: textos que o dono edita em WhatsApp › Mensagens automáticas. Não podem ficar vazios,
// têm tamanho máximo e só aceitam as variáveis listadas. O menu precisa de {opcoes}, senão o cliente não sabe o que responder.
export const TEXTOS_EDITAVEIS = {
  saudacao_lead: { campo: 'texto da saudação', max: 500, variaveis: ['escritorio', 'nome'] },
  cliente_menu: { campo: 'texto do menu', max: 1000, variaveis: ['escritorio', 'nome', 'opcoes'], obrigatorias: ['opcoes'] },
  cliente_atendente: { campo: 'texto de quem pede para falar com alguém', max: 1000, variaveis: ['escritorio', 'nome'] },
  cliente_sem_consulta: { campo: 'texto do andamento não liberado', max: 1000, variaveis: ['escritorio', 'nome'] },
  cliente_sem_compromisso: { campo: 'texto de quando não há compromisso', max: 1000, variaveis: ['escritorio', 'nome'] },
  cliente_recebida: { campo: 'texto de "mensagem recebida"', max: 1000, variaveis: ['escritorio', 'nome'] },
};
export function validarTexto(chave, v) {
  const { campo, max, variaveis, obrigatorias = [] } = TEXTOS_EDITAVEIS[chave];
  const t = texto(v, { campo, max, obrigatorio: true });
  const usadas = [...t.matchAll(/\{\{?(\w+)\}?\}/g)].map(([, k]) => k);
  const estranha = usadas.find((k) => !variaveis.includes(k));
  if (estranha) falha(400, `Variável desconhecida no ${campo}: {${estranha}}. Use só ${variaveis.map((x) => `{${x}}`).join(', ')}.`);
  const falta = obrigatorias.find((k) => !usadas.includes(k));
  if (falta) falha(400, `O ${campo} precisa ter {${falta}}, que é onde entra a lista de opções.`);
  return t;
}
// monta o texto que sai; {{x}} e {x} valem igual. Sem nome, o "{nome}" some junto com a vírgula/espaço que vinha antes.
export function textoComNome(modelo, vars) {
  const m = String(modelo).replace(/\{\{(\w+)\}\}/g, '{$1}');
  return preencher(m.replace(/[ ,]*\{nome\}/g, /\p{L}/u.test(vars.nome || '') ? (x) => x : ''), vars).replace(/ {2,}/g, ' ').trim();
}
export const textoSaudacao = (modelo, { escritorio, nome }) => textoComNome(modelo || MODELOS_PADRAO.saudacao_lead, { escritorio, nome });

// limites do ritmo, em segundos. A tela usa os mesmos (GET /api/whatsapp/config → limites_ritmo)
export const LIMITES_RITMO = { espera_min_s: [5, 120], espera_max_s: [5, 180], intervalo_s: [0, 300] };
function validarRitmo(corpo, atual) {
  if (!corpo || typeof corpo !== 'object' || Array.isArray(corpo)) falha(400, 'ritmo: envie os campos da configuração.');
  const NOMES = { espera_min_s: 'a espera mínima', espera_max_s: 'a espera máxima', intervalo_s: 'o intervalo mínimo entre respostas' };
  const novo = { ...atual };
  for (const [k, [min, max]] of Object.entries(LIMITES_RITMO)) {
    if (corpo[k] === undefined) continue;
    if (!Number.isInteger(corpo[k]) || corpo[k] < min || corpo[k] > max) falha(400, `Para ${NOMES[k]}, use um número inteiro de ${min} a ${max} segundos.`);
    novo[k] = corpo[k];
  }
  if (corpo.digitando !== undefined) novo.digitando = booleano(corpo.digitando, true);
  if (novo.espera_min_s > novo.espera_max_s) falha(400, 'A espera mínima não pode ser maior que a máxima.');
  return novo;
}

function validarConfig(corpo, atual) {
  const novo = structuredClone(atual);
  if (corpo.consulta_processos !== undefined) novo.consulta_processos = opcao(corpo.consulta_processos, ['todos', 'nenhum', 'alguns'], { campo: 'consulta_processos' });
  for (const k of ['confirmar_atendimento', 'instrucoes_audiencia']) {
    if (!corpo[k]) continue;
    if (corpo[k].ativo !== undefined) novo[k].ativo = booleano(corpo[k].ativo, true);
    if (corpo[k].horas !== undefined) novo[k].horas = inteiro(corpo[k].horas, { campo: `${k}.horas`, min: 1, max: 168 });
  }
  for (const k of ['janela', 'expediente']) {
    if (!corpo[k]) continue;
    for (const h of ['ini', 'fim']) {
      if (corpo[k][h] === undefined) continue;
      if (!HORA.test(corpo[k][h])) falha(400, `${k}.${h} precisa ser HH:MM.`);
      novo[k][h] = corpo[k][h];
    }
  }
  if (corpo.expediente?.dias !== undefined) {
    const d = corpo.expediente.dias;
    if (!Array.isArray(d) || !d.every((x) => Number.isInteger(x) && x >= 0 && x <= 6)) falha(400, 'expediente.dias: lista de 0 (domingo) a 6 (sábado).');
    novo.expediente.dias = [...new Set(d)].sort();
  }
  if (corpo.pausa_horas !== undefined) novo.pausa_horas = inteiro(corpo.pausa_horas, { campo: 'pausa_horas', min: 0, max: 72 }) ?? 0;
  if (corpo.intervalo_s !== undefined) novo.intervalo_s = inteiro(corpo.intervalo_s, { campo: 'intervalo_s', min: 10, max: 600 });
  if (corpo.atualizar_cliente) {
    if (corpo.atualizar_cliente.modo !== undefined) novo.atualizar_cliente.modo = opcao(corpo.atualizar_cliente.modo, ['automatico', 'revisar', 'desligado'], { campo: 'atualizar_cliente.modo' });
    if (corpo.atualizar_cliente.ia !== undefined) novo.atualizar_cliente.ia = booleano(corpo.atualizar_cliente.ia, true);
  }
  if (corpo.ritmo === null) novo.ritmo = { ...novo.ritmo, ...CONFIG_PADRAO.ritmo }; // "voltar ao padrão"
  else if (corpo.ritmo !== undefined) novo.ritmo = validarRitmo(corpo.ritmo, novo.ritmo);
  if (corpo.saudacao_lead?.ativo !== undefined) novo.saudacao_lead = { ...novo.saudacao_lead, ativo: booleano(corpo.saudacao_lead.ativo, true) };
  if (corpo.limite_dia !== undefined) novo.limite_dia = inteiro(corpo.limite_dia, { campo: 'limite_dia', min: 1, max: 1000 });
  if (corpo.modelos) {
    for (const [k, v] of Object.entries(corpo.modelos)) {
      if (!(k in MODELOS_PADRAO)) falha(400, `Modelo desconhecido: ${k}.`);
      if (Object.hasOwn(TEXTOS_EDITAVEIS, k)) { novo.modelos[k] = v === null ? MODELOS_PADRAO[k] : validarTexto(k, v); continue; }
      novo.modelos[k] = v === null || v === '' ? MODELOS_PADRAO[k] : texto(v, { campo: `modelo ${k}`, max: 2000, obrigatorio: true });
    }
  }
  return novo;
}

// ---------- datas no fuso do escritório ----------
// fuso: o do escritório (cfg.fuso, de lerConfig); sem ele, o do escritório atendido agora
const partes = (d, fuso) => Object.fromEntries(new Intl.DateTimeFormat('pt-BR', { timeZone: fuso, weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: false })
  .formatToParts(d).map((x) => [x.type, x.value]));
const diaLocal = (d, fuso) => new Date(d).toLocaleDateString('en-CA', { timeZone: fuso });
const horaTexto = (p) => (p.minute === '00' ? `${Number(p.hour)}h` : `${Number(p.hour)}h${p.minute}`);

// "hoje às 14h30" · "amanhã (sexta, 11/12) às 9h" · "na quarta, 16/12, às 10h"
export function quandoTexto(inicio, agora = new Date(), fuso = fusoAtual()) {
  const d = new Date(inicio);
  const p = partes(d, fuso);
  const dias = Math.round((Date.parse(diaLocal(d, fuso)) - Date.parse(diaLocal(agora, fuso))) / 86400000);
  const semana = p.weekday.replace('-feira', '');
  if (dias === 0) return `hoje às ${horaTexto(p)}`;
  if (dias === 1) return `amanhã (${semana}, ${p.day}/${p.month}) às ${horaTexto(p)}`;
  const artigo = ['sábado', 'domingo'].includes(semana) ? 'no' : 'na';
  return `${artigo} ${semana}, ${p.day}/${p.month}, às ${horaTexto(p)}`;
}

function agoraNoFuso(agora = new Date(), fuso = fusoAtual()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: fuso, weekday: 'short', hour: '2-digit', minute: '2-digit', hour12: false })
    .formatToParts(agora).map((x) => [x.type, x.value]));
  return { dia: { Sun: 0, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 }[p.weekday], min: (Number(p.hour) % 24) * 60 + Number(p.minute) };
}
const minutos = (hhmm) => { const [h, m] = String(hhmm).split(':').map(Number); return h * 60 + (m || 0); };
export const dentroDaJanela = (cfg, agora) => { const { min } = agoraNoFuso(agora, cfg.fuso || fusoAtual()); return min >= minutos(cfg.janela.ini) && min < minutos(cfg.janela.fim); };
export function foraDoExpediente(cfg, agora) {
  const { dia, min } = agoraNoFuso(agora, cfg.fuso || fusoAtual());
  return !cfg.expediente.dias.includes(dia) || min < minutos(cfg.expediente.ini) || min >= minutos(cfg.expediente.fim);
}
const NOMES_DIA = ['domingo', 'segunda', 'terça', 'quarta', 'quinta', 'sexta', 'sábado'];
export function expedienteTexto(cfg) {
  const d = cfg.expediente.dias;
  const seguidos = d.length > 1 && d.every((x, i) => i === 0 || x === d[i - 1] + 1);
  const dias = seguidos ? `de ${NOMES_DIA[d[0]]} a ${NOMES_DIA[d.at(-1)]}` : d.map((x) => NOMES_DIA[x]).join(', ');
  const h = (s) => horaTexto({ hour: s.slice(0, 2), minute: s.slice(3) });
  return `${dias}, das ${h(cfg.expediente.ini)} às ${h(cfg.expediente.fim)}`;
}

// ---------- textos ----------
const ROTULO_TIPO = { atendimento: 'atendimento', audiencia: 'audiência', pericia: 'perícia', outro: 'compromisso' };
const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || '';
export const preencher = (modelo, vars) => modelo.replace(/\{(\w+)\}/g, (_, k) => (vars[k] ?? ''));

async function varsDoCompromisso(c, cfg) {
  const escritorio = (await linha('SELECT nome FROM contas WHERE id = conta_atual()'))?.nome || 'escritório';
  const responsavel = c.responsavel_id ? (await linha('SELECT nome FROM usuarios WHERE id = $1', [c.responsavel_id]))?.nome : null;
  const processo = c.processo_id ? (await linha('SELECT numero_cnj FROM processos WHERE id = $1', [c.processo_id]))?.numero_cnj : null;
  const online = c.modalidade === 'online';
  const vars = {
    nome: primeiroNome(c.cliente_nome), escritorio, tipo: ROTULO_TIPO[c.tipo], quando: quandoTexto(c.inicio, undefined, cfg.fuso),
    com_quem: responsavel ? ` com ${responsavel}` : '',
    onde: c.modalidade === 'telefone' ? ', por telefone' : online ? (c.local ? ', on-line' : ', on-line (o link vai em seguida)') : c.local ? `, em ${c.local}` : '',
    do_processo: processo ? ` (processo ${processo})` : '', link: c.local || '(o escritório envia o link)', processo: processo || '',
  };
  const base = preencher(online ? cfg.modelos.instrucoes_online : cfg.modelos.instrucoes_presencial, vars);
  vars.instrucoes = c.instrucoes ? `${base}\n• ${c.instrucoes}` : base;
  return vars;
}

const TIPO_LEMBRETE = (tipo) => (['audiencia', 'pericia'].includes(tipo) ? 'instrucoes' : 'confirmacao');
export async function textoDoLembrete(c, cfg) {
  const tipo = TIPO_LEMBRETE(c.tipo);
  return { tipo, texto: preencher(cfg.modelos[tipo], await varsDoCompromisso(c, cfg)) };
}

// ---------- fila ----------
const SELECT_COMP = `SELECT c.*, cl.nome AS cliente_nome, cl.telefone, cl.whatsapp_autorizado, cl.ativo AS cliente_ativo
  FROM compromissos c JOIN clientes cl ON cl.id = c.cliente_id`;

export const LEMBRETE_EXCLUIDO = 'Conversa excluída.'; // motivo gravado no lembrete quando a conversa vai para a lixeira
// coloca na fila os lembretes que chegaram na hora (dentro da conta)
export async function enfileirarLembretes({ agora = new Date() } = {}) {
  const cfg = await lerConfig();
  const devidos = await linhas(`${SELECT_COMP}
    WHERE c.situacao = 'agendado' AND cl.ativo AND cl.whatsapp_autorizado AND c.inicio > $1
      AND ((c.tipo IN ('audiencia', 'pericia') AND $4 AND c.inicio <= $1::timestamptz + make_interval(hours => $3))
        OR (c.tipo IN ('atendimento', 'outro') AND $5 AND c.inicio <= $1::timestamptz + make_interval(hours => $2)))
      AND NOT EXISTS (SELECT 1 FROM wa_fila f WHERE f.compromisso_id = c.id AND f.tipo IN ('confirmacao', 'instrucoes')
        AND (f.situacao <> 'cancelada' OR f.erro = $6))`, // cancelado porque a conversa foi excluída: não volta sozinho (src/wa-lixeira.js)
  [agora.toISOString(), cfg.confirmar_atendimento.horas, cfg.instrucoes_audiencia.horas, cfg.instrucoes_audiencia.ativo, cfg.confirmar_atendimento.ativo, LEMBRETE_EXCLUIDO]);
  let n = 0;
  for (const c of devidos) if (await enfileirar(c, cfg)) n++;
  return n;
}

async function enfileirar(c, cfg) {
  const jid = jidDoTelefone(c.telefone);
  if (!jid) return null;
  const { tipo, texto: t } = await textoDoLembrete(c, cfg);
  return linha(`INSERT INTO wa_fila (tipo, cliente_id, compromisso_id, jid, texto) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT DO NOTHING RETURNING *`, [tipo, c.cliente_id, c.id, jid, t]);
}

// manda a próxima mensagem da fila (dentro da conta). Devolve o item tratado ou null.
let enviarFn = null; // injetado por atendimento.js (evita import circular)
export function definirEnvio(fn) { enviarFn = fn; }

export async function enviarProxima(contaId, { agora = new Date(), ignorarJanela = false } = {}) {
  const cfg = await lerConfig();
  if (!ignorarJanela && !dentroDaJanela(cfg, agora)) return null;
  const hoje = Number((await linha(`SELECT count(*) AS n FROM wa_fila WHERE situacao IN ('enviada', 'incerta') AND enviada_em > now() - interval '24 hours' AND tipo <> 'resposta'`)).n);
  if (hoje >= cfg.limite_dia) return null;
  // a linha fica travada até o fim do envio: outra rodada (ou o "enviar agora") pula para a próxima
  return transacao(async () => {
    const item = await linha(`SELECT * FROM wa_fila WHERE situacao = 'pendente' ORDER BY id LIMIT 1 FOR UPDATE SKIP LOCKED`);
    if (!item) return null;
    const cancelar = (motivo) => linha(`UPDATE wa_fila SET situacao = 'cancelada', erro = $2 WHERE id = $1 RETURNING *`, [item.id, motivo]);
    // aviso de novidade do processo: o cliente ainda está vinculado, autoriza e tem a consulta liberada?
    if (item.tipo === 'atualizacao') {
      // o escritório desligou os avisos, ou passou a revisar antes, depois de este entrar na fila
      if (cfg.atualizar_cliente?.modo === 'desligado') return cancelar('Os avisos ao cliente foram desligados pelo escritório.');
      if (cfg.atualizar_cliente?.modo === 'revisar' && !item.revisado_por) return linha(`UPDATE wa_fila SET situacao = 'revisao' WHERE id = $1 RETURNING *`, [item.id]);
      const dest = await avisoAindaVale(item, cfg);
      if (!dest) return cancelar('O cliente não pode mais receber avisos deste processo.');
      // telefone corrigido depois do aviso entrar na fila: vai para o número de agora, nunca para o antigo
      const jid = jidDoTelefone(dest.telefone);
      if (!jid) return cancelar('O cliente está sem telefone válido.');
      if (jid !== item.jid) { await query('UPDATE wa_fila SET jid = $2 WHERE id = $1', [item.id, jid]); item.jid = jid; }
    }
    if (item.compromisso_id) {
      // destinatário e texto conferidos AGORA (o compromisso pode ter mudado de cliente, local ou telefone)
      const c = await linha(`${SELECT_COMP} WHERE c.id = $1`, [item.compromisso_id]);
      // desligado depois de entrar na fila: não sai (volta a entrar sozinho se religarem a tempo). Com revisado_por é o
      // "Enviar lembrete agora": clique de uma pessoa, não é automático e sai de qualquer jeito
      const desligado = (item.tipo === 'confirmacao' && !cfg.confirmar_atendimento.ativo) || (item.tipo === 'instrucoes' && !cfg.instrucoes_audiencia.ativo);
      if (desligado && !item.revisado_por) return cancelar('Este lembrete foi desligado pelo escritório.');
      if (!c || c.situacao !== 'agendado') return cancelar('O compromisso mudou de situação.');
      if (new Date(c.inicio) <= agora) return cancelar('O compromisso já passou.');
      if (c.cliente_id !== item.cliente_id) return cancelar('O compromisso mudou de cliente.');
      if (!c.whatsapp_autorizado || !c.cliente_ativo) return cancelar('O cliente não autoriza mais mensagens.');
      const jid = jidDoTelefone(c.telefone);
      if (!jid) return cancelar('O cliente está sem telefone válido.');
      const { texto: atual } = await textoDoLembrete(c, cfg);
      if (jid !== item.jid || atual !== item.texto) {
        await query('UPDATE wa_fila SET jid = $2, texto = $3 WHERE id = $1', [item.id, jid, atual]);
        Object.assign(item, { jid, texto: atual });
      }
    }
    const r = await enviarFn(contaId, item);
    if (r.erro && r.desconectado) return { ...item, adiada: true }; // tenta de novo depois, sem gastar tentativa
    // erro certo: tenta até 3 vezes. Sem confirmação (r.incerto): a mensagem pode ter chegado, então não repete sozinho;
    // fica 'incerta' para a equipe conferir (enviada_em = hora da tentativa)
    return linha(`UPDATE wa_fila SET tentativas = tentativas + 1, mensagem_id = $2, erro = $3,
        situacao = CASE WHEN $3::text IS NULL THEN 'enviada' WHEN $4 THEN 'incerta' WHEN tentativas + 1 >= 3 THEN 'erro' ELSE 'pendente' END,
        enviada_em = CASE WHEN $3::text IS NULL OR $4 THEN now() END
      WHERE id = $1 RETURNING *`, [item.id, r.mensagem_id || null, r.erro || null, !!r.incerto]);
  });
}

// ---------- resposta do cliente a um lembrete ----------
export function interpretarLembrete(t) {
  const s = semAcento(t).replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (/^(sair|parar|pare|stop|descadastrar|nao quero (mais )?receber)\b/.test(s)) return 'sair';
  // "sim, mas preciso remarcar" é remarcar: olha isso antes do "sim"
  if (s.length > 60) return null; // mensagem longa é conversa, não resposta ao lembrete
  if (/^2$/.test(s) || /\b(remarc\w*|desmarc\w*|cancel\w*|nao (vou|posso|consigo)|imprevisto)\b/.test(s)) return 'remarcar';
  if (/^(1|sim|confirm\w*|ok|okay|pode confirmar|estarei la|vou sim|recebi)\b/.test(s) || String(t).trim() === '👍') return 'confirmou';
  return null;
}

// último lembrete enviado ao cliente cujo compromisso ainda está à espera de resposta (o sem confirmação entra: se o
// cliente respondeu, ele chegou)
// mensagemId: a mensagem do cliente pode ser antiga (recuperada); só responde a lembrete que saiu antes dela
export const lembreteSemResposta = (clienteId, mensagemId = null) => linha(`${SELECT_COMP}
  JOIN wa_fila f ON f.compromisso_id = c.id AND f.situacao IN ('enviada', 'incerta') AND f.tipo IN ('confirmacao', 'instrucoes')
  WHERE c.cliente_id = $1 AND c.situacao = 'agendado' AND c.inicio > now()
    AND ($2::int IS NULL OR f.enviada_em < (SELECT criado_em FROM wa_mensagens WHERE id = $2)) ORDER BY f.enviada_em DESC LIMIT 1`, [clienteId, mensagemId]);

// trata 1/2/SAIR; devolve { texto da resposta, ... } ou null se a mensagem não era sobre lembrete
export async function tratarRespostaLembrete(cliente, mensagem, { mensagemId = null } = {}) {
  const acao = interpretarLembrete(mensagem);
  if (!acao) return null;
  if (acao === 'sair') {
    if (!cliente.whatsapp_autorizado) return null;
    await query('UPDATE clientes SET whatsapp_autorizado = false, whatsapp_autorizado_em = NULL WHERE id = $1', [cliente.id]);
    await query(`UPDATE wa_fila SET situacao = 'cancelada', erro = 'Cliente pediu para não receber mensagens (SAIR).' WHERE cliente_id = $1 AND situacao = 'pendente'`, [cliente.id]);
    return { acao: 'sair', texto: await textoDoPedido({ acao: 'sair' }, cliente) };
  }
  const c = await lembreteSemResposta(cliente.id, mensagemId);
  if (!c) return null; // "1"/"2" sem lembrete pendente: é o menu do assistente
  if (acao === 'confirmou') await query(`UPDATE compromissos SET situacao = 'confirmado', confirmado_em = now(), atualizado_em = now() WHERE id = $1`, [c.id]);
  else await query(`UPDATE compromissos SET situacao = 'remarcar', remarcar_em = now(), atualizado_em = now() WHERE id = $1`, [c.id]);
  return { acao, compromisso_id: c.id, ...(acao === 'remarcar' ? { paraEquipe: true } : {}), texto: await textoDoPedido({ acao, compromisso_id: c.id }, cliente) };
}

// Texto que responde a um pedido já atendido. Com a espera (src/wa-ritmo.js), é montado só na hora de sair: null se, nesse meio-tempo,
// a equipe mudou a situação do compromisso (a resposta diria algo que não vale mais).
export async function textoDoPedido({ acao, compromisso_id: compromissoId = null }, cliente) {
  const cfg = await lerConfig();
  if (acao === 'sair') return preencher(cfg.modelos.sair, { nome: primeiroNome(cliente.nome) });
  const c = await linha(`${SELECT_COMP} WHERE c.id = $1`, [compromissoId]);
  if (c?.situacao !== (acao === 'confirmou' ? 'confirmado' : 'remarcar')) return null;
  const vars = await varsDoCompromisso(c, cfg);
  if (acao === 'confirmou') return preencher(cfg.modelos.confirmou, vars);
  return preencher(['audiencia', 'pericia'].includes(c.tipo) ? cfg.modelos.remarcar_audiencia : cfg.modelos.remarcar, vars);
}

// próximos compromissos do cliente, para "3 - meus compromissos"
export async function agendaDoCliente(clienteId, fuso = fusoAtual(), semCompromisso = MODELOS_PADRAO.cliente_sem_compromisso) {
  const cs = await linhas(`SELECT * FROM compromissos WHERE cliente_id = $1 AND situacao IN ('agendado', 'confirmado', 'remarcar') AND inicio > now()
    ORDER BY inicio LIMIT 3`, [clienteId]);
  if (!cs.length) return semCompromisso;
  return `Seus próximos compromissos:\n${cs.map((c) => `• ${ROTULO_TIPO[c.tipo][0].toUpperCase()}${ROTULO_TIPO[c.tipo].slice(1)} ${quandoTexto(c.inicio, undefined, fuso)}${c.modalidade === 'online' ? ' (on-line)' : c.local ? ` – ${c.local}` : ''}${c.situacao === 'confirmado' ? ' ✅' : c.situacao === 'remarcar' ? ' (remarcação pedida)' : ''}`).join('\n')}`;
}

// processos que o cliente pode consultar pelo WhatsApp, conforme a configuração do escritório
export async function processosConsultaveis(clienteId, cfg) {
  if (cfg.consulta_processos === 'nenhum') return [];
  return linhas(`SELECT p.id FROM processos p JOIN processo_clientes pc ON pc.processo_id = p.id
    WHERE pc.cliente_id = $1 AND p.arquivado_em IS NULL ${cfg.consulta_processos === 'alguns' ? 'AND pc.whatsapp_consulta' : ''}
    ORDER BY p.datajud_atualizado_em DESC NULLS LAST, p.id DESC LIMIT 3`, [clienteId]);
}

// ---------- rotina ----------
const proximoEnvio = new Map();
export async function rodadaSecretaria({ agora = new Date(), semPausa = false, ignorarJanela = false } = {}) {
  // percorre os escritórios ativos (wa_conexoes tem RLS: consultada fora do contexto, falhava com o papel da aplicação)
  const contas = (await banco().query('SELECT id AS conta_id FROM contas WHERE ativo ORDER BY id')).rows;
  const feitos = [];
  for (const { conta_id: id } of contas) {
    try {
      await comConta(id, () => enfileirarLembretes({ agora }));
      if (!semPausa && Date.now() < (proximoEnvio.get(id) || 0)) continue;
      // sem pausa (testes e "enviar agora"): esvazia a fila; com pausa: uma mensagem por vez, com intervalo variável
      for (let i = 0; i < (semPausa ? 50 : 1); i++) {
        const r = await comConta(id, () => enviarProxima(id, { agora, ignorarJanela }));
        if (!r || r.adiada) break;
        feitos.push(r);
        const cfg = await comConta(id, lerConfig);
        proximoEnvio.set(id, Date.now() + cfg.intervalo_s * 1000 * (1 + Math.random()));
      }
    } catch (e) { console.error(`Secretaria (conta ${id}):`, e.message); }
  }
  return feitos;
}
let timer = null;
export function iniciarSecretaria() {
  if (timer || process.env.MONITOR === '0') return;
  let rodando = false; // uma rodada por vez
  timer = setInterval(() => {
    if (rodando) return;
    rodando = true;
    rodadaSecretaria().catch((e) => console.error('Secretaria:', e.message)).finally(() => { rodando = false; });
  }, 60000);
  timer.unref();
}

// ---------- rotas: configuração, agenda e fila ----------
const TIPOS = ['atendimento', 'audiencia', 'pericia', 'outro'];
async function corpoCompromisso(c, parcial) {
  const out = {};
  if (!parcial || c.tipo !== undefined) out.tipo = opcao(c.tipo, TIPOS, { campo: 'tipo', padrao: parcial ? undefined : 'atendimento' });
  if (!parcial || c.cliente_id !== undefined) {
    out.cliente_id = inteiro(c.cliente_id, { campo: 'o cliente', obrigatorio: true });
    if (!(await linha('SELECT 1 FROM clientes WHERE id = $1', [out.cliente_id]))) falha(400, 'Cliente não encontrado.');
  }
  if (c.processo_id !== undefined) {
    out.processo_id = inteiro(c.processo_id, { campo: 'processo' });
    if (out.processo_id && !(await linha('SELECT 1 FROM processos WHERE id = $1', [out.processo_id]))) falha(400, 'Processo não encontrado.');
  }
  if (c.responsavel_id !== undefined) {
    out.responsavel_id = inteiro(c.responsavel_id, { campo: 'responsável' });
    if (out.responsavel_id && !(await linha('SELECT 1 FROM usuarios WHERE id = $1', [out.responsavel_id]))) falha(400, 'Responsável não encontrado.');
  }
  if (!parcial || c.inicio !== undefined) {
    const d = new Date(c.inicio);
    if (!c.inicio || Number.isNaN(d.getTime())) falha(400, 'inicio precisa ser data e hora (ex.: 2026-12-10T14:30:00-03:00).');
    out.inicio = d.toISOString();
  }
  if (c.modalidade !== undefined) out.modalidade = opcao(c.modalidade, ['presencial', 'online', 'telefone'], { campo: 'modalidade' });
  for (const [k, max] of [['titulo', 200], ['local', 500], ['observacoes', 5000], ['instrucoes', 1000]]) if (c[k] !== undefined) out[k] = texto(c[k], { campo: k, max });
  return out;
}

const apresentarComp = (c, fuso) => ({ ...c, quando: quandoTexto(c.inicio, undefined, fuso) });
const fusoDoEscritorio = async () => (await lerAjustes()).fuso;
// data da query string: valor inválido é 400 (antes, new Date('x').toISOString() estourava RangeError e virava 500)
function dataDoParametro(v, padrao, campo) {
  if (!v) return padrao;
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) falha(400, `${campo} precisa ser uma data (ex.: 2026-12-10 ou 2026-12-10T14:30:00-03:00).`);
  return d;
}

export async function rotasSecretaria(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;
  if (caminho === '/api/whatsapp/config') {
    if (m === 'GET') return [200, { config: await lerConfig(), padrao: CONFIG_PADRAO, limites_ritmo: LIMITES_RITMO }];
    if (m === 'PATCH') {
      if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório muda a configuração do WhatsApp.');
      const novo = validarConfig(corpo, await lerConfig());
      const antes = await lerConfig();
      const { fuso: _fuso, ...gravar } = novo; // o fuso vem dos Ajustes, não é gravado na config do WhatsApp
      await query(`INSERT INTO wa_conexoes (provedor, config) VALUES ($1, $2) ON CONFLICT (conta_id) DO UPDATE SET config = EXCLUDED.config, atualizado_em = now()`, [provedor(), JSON.stringify(gravar)]);
      // quem recebe informação de processo (consulta e aviso automático) é decisão sensível: fica na auditoria
      const { registrarAuditoria } = await import('./auditoria.js');
      // textos das mensagens: só os que mudaram, com o de antes e o de depois
      const editados = Object.keys(MODELOS_PADRAO).filter((k) => antes.modelos[k] !== novo.modelos[k]);
      const resumo = (c) => ({ consulta_processos: c.consulta_processos, atualizar_cliente: c.atualizar_cliente, janela: c.janela, limite_dia: c.limite_dia, ritmo: c.ritmo, saudacao_lead: c.saudacao_lead, saudacao_texto: c.modelos.saudacao_lead,
        confirmar_atendimento: c.confirmar_atendimento, instrucoes_audiencia: c.instrucoes_audiencia, textos: Object.fromEntries(editados.map((k) => [k, c.modelos[k]])) });
      await registrarAuditoria({ usuario: u, acao: 'whatsapp.config', entidade: 'wa_conexao', antes: resumo(antes), depois: resumo(novo), req });
      return [200, { config: novo }];
    }
  }
  if (caminho === '/api/whatsapp/fila' && m === 'GET') {
    const lista = await linhas(`SELECT f.*, cl.nome AS cliente_nome FROM wa_fila f LEFT JOIN clientes cl ON cl.id = f.cliente_id ORDER BY f.id DESC LIMIT 100`);
    // resposta e aviso de processo: só a equipe jurídica que vê todos os processos lê o texto (a mesma regra da caixa de entrada)
    const leResumo = ehJuridico(u) && veTodosProcessos(u);
    return [200, { fila: lista.map((f) => (f.tipo === 'atualizacao' && !leResumo ? { ...f, texto: '[aviso de processo ao cliente]', eventos: null }
      : f.tipo === 'resposta' && !ehJuridico(u) ? { ...f, texto: '[resposta]' } : f)) }];
  }
  // "enviar agora" (teste): manda o que está na fila sem esperar a pausa nem o horário permitido
  if (caminho === '/api/whatsapp/fila/enviar' && m === 'POST') {
    if (process.env.NODE_ENV === 'production') falha(404, 'Rota não encontrada.');
    if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório dispara a fila.');
    const feitos = [];
    for (let i = 0; i < 20; i++) { const x = await enviarProxima(u.conta_id, { ignorarJanela: true }); if (!x || x.adiada) break; feitos.push(x); }
    return [200, { tratados: feitos }];
  }

  if (caminho === '/api/compromissos' && m === 'GET') {
    const de = dataDoParametro(params.get('de'), new Date(Date.now() - 86400000), 'de');
    const ate = dataDoParametro(params.get('ate'), new Date(Date.now() + 60 * 86400000), 'ate');
    const cliente = inteiro(params.get('cliente'), { campo: 'cliente' });
    const lista = await linhas(`SELECT c.*, COALESCE(cl.nome, ld.nome, 'Novo contato') AS cliente_nome, cl.whatsapp_autorizado, p.numero_cnj,
        (SELECT situacao FROM wa_fila f WHERE f.compromisso_id = c.id AND f.situacao <> 'cancelada' ORDER BY f.id DESC LIMIT 1) AS lembrete
      FROM compromissos c LEFT JOIN clientes cl ON cl.id = c.cliente_id LEFT JOIN leads ld ON ld.id = c.lead_id LEFT JOIN processos p ON p.id = c.processo_id
      WHERE (c.cliente_id IS NOT NULL OR c.lead_id IS NOT NULL) AND c.inicio BETWEEN $1 AND $2 AND ($3::int IS NULL OR c.cliente_id = $3) ORDER BY c.inicio LIMIT 1000`, [de.toISOString(), ate.toISOString(), cliente]);
    const fuso = await fusoDoEscritorio();
    return [200, { compromissos: lista.map((c) => apresentarComp(c, fuso)) }];
  }
  if (caminho === '/api/compromissos' && m === 'POST') {
    const c = await corpoCompromisso(corpo, false);
    if (new Date(c.inicio) < Date.now() - 3600000) falha(400, 'A data já passou.');
    if (c.responsavel_id === undefined) c.responsavel_id = ehJuridico(u) ? u.id : null;
    c.criado_por = u.id;
    const k = Object.keys(c);
    const novo = await linha(`INSERT INTO compromissos (${k.join(', ')}) VALUES (${k.map((_, i) => `$${i + 1}`).join(', ')}) RETURNING *`, k.map((x) => c[x]));
    // se já está dentro da antecedência, o lembrete entra na fila agora
    await enfileirarLembretes();
    return [201, { compromisso: apresentarComp(novo, await fusoDoEscritorio()) }];
  }
  if ((r = caminho.match(/^\/api\/compromissos\/(\d+)$/))) {
    const id = Number(r[1]);
    if (m === 'GET') {
      const c = await linha(`${SELECT_COMP} WHERE c.id = $1`, [id]);
      if (!c) falha(404, 'Compromisso não encontrado.');
      const cfg = await lerConfig();
      return [200, { compromisso: apresentarComp(c, cfg.fuso), previa_lembrete: (await textoDoLembrete(c, cfg)).texto,
        fila: await linhas('SELECT id, tipo, situacao, erro, criado_em, enviada_em FROM wa_fila WHERE compromisso_id = $1 ORDER BY id', [id]) }];
    }
    if (m === 'PATCH') {
      const c = await corpoCompromisso(corpo, true);
      const k = Object.keys(c);
      if (!k.length) falha(400, 'Nada para alterar.');
      const novo = await linha(`UPDATE compromissos SET ${k.map((x, i) => `${x} = $${i + 2}`).join(', ')}, atualizado_em = now() WHERE id = $1 RETURNING *`, [id, ...k.map((x) => c[x])]);
      if (!novo) falha(404, 'Compromisso não encontrado.');
      // mudou a data: o lembrete antigo perde o sentido (sai de novo na nova antecedência)
      if (c.inicio) {
        await query(`UPDATE wa_fila SET situacao = 'cancelada', erro = 'Compromisso remarcado.' WHERE compromisso_id = $1 AND situacao IN ('pendente', 'enviada', 'erro', 'incerta')`, [id]);
        await query(`UPDATE compromissos SET situacao = 'agendado', confirmado_em = NULL, remarcar_em = NULL WHERE id = $1`, [id]);
        await enfileirarLembretes();
      }
      return [200, { compromisso: apresentarComp(await linha('SELECT * FROM compromissos WHERE id = $1', [id]), await fusoDoEscritorio()) }];
    }
  }
  if ((r = caminho.match(/^\/api\/compromissos\/(\d+)\/(confirmar|cancelar|realizado|reabrir|lembrete)$/)) && m === 'POST') {
    const id = Number(r[1]);
    const c = await linha(`${SELECT_COMP} WHERE c.id = $1`, [id]);
    if (!c) falha(404, 'Compromisso não encontrado.');
    if (r[2] === 'lembrete') {
      // manda o lembrete agora, sem esperar a antecedência (ex.: compromisso marcado de última hora)
      if (c.situacao !== 'agendado') falha(409, 'Só compromisso agendado (ainda sem resposta) recebe lembrete.');
      if (!c.whatsapp_autorizado) falha(409, 'O cliente não autorizou receber mensagens pelo WhatsApp.');
      await query(`UPDATE wa_fila SET situacao = 'cancelada', erro = 'Substituído por um envio manual.' WHERE compromisso_id = $1 AND situacao IN ('pendente', 'erro', 'incerta')`, [id]);
      const item = await enfileirar(c, await lerConfig());
      if (!item) falha(409, 'Este lembrete já foi enviado, ou o telefone do cliente é inválido.');
      // quem clicou fica no item: o lembrete pedido por uma pessoa sai mesmo com o automático desligado
      await query('UPDATE wa_fila SET revisado_por = $2 WHERE id = $1', [item.id, u.id]);
      return [202, { fila: { ...item, revisado_por: u.id }, aviso: 'Na fila: sai no próximo envio, dentro do horário permitido.' }];
    }
    const nova = { confirmar: 'confirmado', cancelar: 'cancelado', realizado: 'realizado', reabrir: 'agendado' }[r[2]];
    const novo = await linha(`UPDATE compromissos SET situacao = $2, atualizado_em = now(),
        confirmado_em = CASE WHEN $2 = 'confirmado' THEN now() ELSE confirmado_em END,
        remarcar_em = CASE WHEN $2 = 'agendado' THEN NULL ELSE remarcar_em END
      WHERE id = $1 RETURNING *`, [id, nova]);
    if (nova === 'cancelado') await query(`UPDATE wa_fila SET situacao = 'cancelada', erro = 'Compromisso cancelado.' WHERE compromisso_id = $1 AND situacao = 'pendente'`, [id]);
    return [200, { compromisso: apresentarComp(novo, await fusoDoEscritorio()), saiu_do_radar: true }];
  }
  return null;
}
