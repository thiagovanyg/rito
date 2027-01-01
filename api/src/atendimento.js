// Atendimento pelo WhatsApp: o que fazer com cada mensagem que chega.
//
// Regras (Provimento OAB 205/2021, Código de Ética e LGPD):
//   • Número que não é de cliente → vira LEAD (aparece no Radar) e recebe só uma mensagem fixa, sem IA, no máximo
//     1 vez a cada 24 h. Exceção: o assistente de atendimento (src/triagem.js, quando o escritório liga; o
//     escritório pode desligar) — ele acolhe, faz a triagem sem falar de preço nem opinar sobre o caso e marca a reunião; a equipe
//     assume quando quiser (e sempre nos casos urgentes).
//   • Cliente → menu de secretária: 1 andamento do processo (só os processos liberados: a configuração do escritório
//     diz se TODOS os clientes podem consultar, NENHUM, ou só ALGUNS, que o advogado libera processo por processo),
//     2 falar com a equipe, 3 próximos compromissos. Qualquer outra pergunta (dúvida jurídica, valores, chances) vai
//     para a equipe, que vê no Radar.
//   • Lembretes de agenda (src/secretaria.js) só para quem autorizou (clientes.whatsapp_autorizado); 1/2/SAIR
//     respondem ao lembrete.
//   • Processo em segredo de justiça → nada de detalhe pelo WhatsApp; vai para a equipe.
//   • A equipe assumiu a conversa (ia_pausada) → o assistente fica quieto até alguém religar. A equipe respondeu
//     → o assistente fica quieto por algumas horas (pausa_horas).
//   • Fora do expediente, quem escreve fica sabendo o horário de atendimento.
//   • Mensagem RECUPERADA (chegou com o Rito fora do ar) entra com a hora em que foi escrita, como não lida e na fila da
//     equipe. Cria lead e cartão, como qualquer outra, mas nada é enviado por causa dela: nem saudação, nem resposta do
//     assistente, nem mensagem de automação (src/automacoes.js pula o passo de WhatsApp).
//   • Mensagem escrita pela equipe NO CELULAR entra como saída da equipe e vale como resposta: tira da fila e deixa o
//     assistente quieto. Não cria lead e nunca envia nada.
//   • Mensagem EDITADA mostra o texto novo e guarda o anterior (wa_mensagens_edicoes). Pelo Rito, só quem escreveu edita, no
//     prazo do WhatsApp. Edição que chega do WhatsApp só troca o texto: não mexe na fila nem aciona o assistente ou automação.
//   • A conversa é por NÚMERO do escritório + contato (migração 835): quem escreve para dois números tem duas conversas, e cada
//     resposta sai pelo número da conversa. O que o Rito manda por conta própria (lembrete, aviso de processo, aviso ao lead do
//     anúncio) sai sempre pela Organização (src/wa-principal.js), mesmo que o contato só tenha escrito para outro número.
//   • NÚMERO PESSOAL (src/wa-pessoal.js): guarda a conversa de qualquer contato, visível só para a pessoa do número. Fica fora da
//     esteira do escritório: não cria nem atualiza lead, não entra em equipe, não aciona automação, assistente nem transcrição, e
//     não influi no que a Organização faz com o mesmo contato. Só a própria pessoa responde por ele.
//   • CONVERSA EXCLUÍDA (src/wa-lixeira.js): mensagem do contato que o Rito não tinha tira a conversa da lixeira, mesmo escrita antes
//     da exclusão. A escrita no celular só tira se for de depois; a de antes entra na conversa e a deixa lá. Se a conversa já foi
//     apagada de vez, mensagem de antes da exclusão é descartada.
//     Contato ignorado: nada é guardado, só a contagem.
//   • RITMO (src/wa-ritmo.js, só na Organização): a mensagem é gravada e tudo o que não é resposta acontece na hora (arquivo, lead,
//     cartão, automação, fila da equipe, pedido de SAIR, 1 e 2 do lembrete). A resposta automática espera, junta as mensagens seguidas
//     e é decidida só na hora de sair (decidir). O que a equipe escreve nunca espera.
import { comConta, comLixeira, linha, linhas, query, transacao } from './db.js';
import { enviarTexto, enviarMidia, editarTexto, editaMensagens, jidDoTelefone, soDigitos, status as statusWhatsapp } from './whatsapp.js';
import { gravarArquivo } from './wa-midia.js';
import { garantirPrincipal, idPrincipal } from './wa-principal.js';
import { falha } from './http.js';
import { exigirPessoaDoNumero, naoPessoal, numeroPessoal, soPelaPessoa } from './wa-pessoal.js';
import { lerConfig, tratarRespostaLembrete, textoDoPedido, processosConsultaveis, agendaDoCliente, foraDoExpediente, expedienteTexto, preencher, textoSaudacao, textoComNome, definirEnvio } from './secretaria.js';
import { resumoParaCliente, RODAPE } from './resumo.js';
import { ehJuridico, veTodosProcessos } from './auth.js';
import { atenderNovoContato, iaDoAssistente, pedePessoa, pediuParar, soCumprimento } from './triagem.js';
import { cancelarEspera, entrarNaEspera } from './wa-ritmo.js';
import { contatoIgnorado, conversaApagada, lembretesDeVolta, voltarParaEscrever } from './wa-lixeira.js';

// ---------- o que cada pessoa da equipe lê na conversa ----------
// Resumo de processo enviado ao cliente (pela IA/modelo, ou pelo advogado na tela do processo: resumo_processo) só para
// quem é jurídico E vê todos os processos. Secretaria e quem vê só processos selecionados veem que saiu, sem o texto.
export const podeLerResumo = (u) => ehJuridico(u) && veTodosProcessos(u);
const ehResumo = (autor, resumo) => ['ia', 'modelo'].includes(autor) || resumo === true;
// O provedor recebeu o pedido e não confirmou (demora, conexão que caiu no meio): a mensagem PODE ter chegado. A tela pede
// para conferir no celular antes de repetir, em vez de afirmar que não saiu. Textos de src/wa-provedores.js, src/meta.js, src/integracao.js e src/wa-ritmo.js.
export const envioIncerto = (erro) => /não respondeu a tempo|conexão com o provedor caiu|cortou a resposta|A Meta não respondeu agora|sem confirmação do painel|O Rito parou no meio do envio/i.test(String(erro || ''));
export const AVISO_ENVIO_INCERTO = 'Envio não confirmado: a mensagem pode ter chegado. Confira no celular antes de mandar de novo.';
export const avisoDeFalha = (erro) => (envioIncerto(erro) ? AVISO_ENVIO_INCERTO : erro);
// na lista de conversas: a última mensagem é nossa e não saiu (ou não dá para saber)
export const falhaDaUltima = (erro) => (!erro ? null : envioIncerto(erro) ? 'incerta' : 'falhou');
const comFalha = (m) => (m.erro ? { ...m, envio_incerto: envioIncerto(m.erro) } : m);
export const apresentarMensagem = (m, u) => comFalha(mascararMensagem(m, u));
const mascararMensagem = (m, u) => (podeLerResumo(u) || m.direcao === 'entrada' || !ehResumo(m.autor, m.resumo_processo)
  ? m : { ...m, texto: '[resumo do processo enviado ao cliente]', ...(m.edicoes ? { edicoes: null } : {}) });
// última mensagem na lista de conversas (ultimo_autor + ultimo_resumo vêm da consulta)
export const ultimaMensagemVisivel = (c, u) => (podeLerResumo(u) || !ehResumo(c.ultimo_autor, c.ultimo_resumo) ? c.ultima_mensagem : '[resumo do processo]');

const semAcento = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();

// O que o cliente quer. Palavras simples: não precisa de IA para isso (e não erra de forma criativa).
export function entenderPedido(texto) {
  const t = semAcento(texto).replace(/[^\w\s]/g, ' ').replace(/\s+/g, ' ').trim();
  if (!t) return 'outro';
  if (/^(2|atendente|advogad[oa]|humano|pessoa)$/.test(t) || /\b(falar com|quero falar|chama[r]? (o|a|um|uma)|atendente|advogad[oa])\b/.test(t)) return 'atendente';
  if (/^(3|agenda|compromisso|compromissos|audiencia|horario)$/.test(t)
    || /\b(minha audiencia|meu atendimento|meus compromissos|proximo compromisso|quando e (a|minha|o)|horario marcado|minha agenda)\b/.test(t)) return 'agenda';
  if (/^(1|resumo|processo|processos|andamento|status|novidade|novidades)$/.test(t)
    || /\b(meu processo|meus processos|andamento|como (esta|ta|anda)|alguma novidade|novidades?|resum[oa]|situacao do)\b/.test(t)) return 'processo';
  if (/^(oi|ola|bom dia|boa tarde|boa noite|menu|inicio|ajuda|opa|e ai|eai)( .*)?$/.test(t) && t.split(' ').length <= 4) return 'menu';
  return 'outro';
}

// Chave para comparar telefones do Brasil: DDD + 8 últimos dígitos (resolve o 9º dígito e o +55).
export function chaveTelefone(tel) {
  let d = soDigitos(tel);
  if ((d.length === 12 || d.length === 13) && d.startsWith('55')) d = d.slice(2);
  if (d.length !== 10 && d.length !== 11) return null;
  return `${d.slice(0, 2)}${d.slice(-8)}`;
}

export async function acharCliente(numero) {
  const chave = chaveTelefone(numero);
  if (!chave) return null;
  const candidatos = await linhas(`SELECT id, telefone FROM clientes WHERE ativo AND telefone IS NOT NULL
    AND right(regexp_replace(telefone, '\\D', '', 'g'), 8) = $1 ORDER BY id`, [chave.slice(2)]);
  const iguais = candidatos.filter((c) => chaveTelefone(c.telefone) === chave);
  // dois clientes com o mesmo telefone: não adivinha (a conversa vai para a equipe como contato novo)
  return iguais.length === 1 ? iguais[0] : null;
}

const nomeEscritorio = async () => (await linha('SELECT nome FROM contas WHERE id = conta_atual()'))?.nome || 'escritório';
const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || '';

// id do WhatsApp na mensagem já enviada. Se o provedor repetir um id (único por conversa), a mensagem saiu do mesmo
// jeito: fica sem o id em vez de virar "erro de envio". Devolve true se gravou.
async function gravarWaId(mensagemId, waId, chave = null) {
  try {
    // transacao(): dentro de outra transação vira SAVEPOINT (a falha aqui não estraga a de fora, ex.: fila da secretaria)
    await transacao(async () => {
      await query('UPDATE wa_mensagens SET wa_id = $2 WHERE id = $1', [mensagemId, waId]);
      await guardarChave(mensagemId, chave);
    });
    return true;
  } catch (e) {
    if (e.code === '23505') return false;
    throw e;
  }
}

// a chave que veio na mensagem: sem ela, não dá para abrir a edição feita no celular ou pelo contato (só no QR Code)
const guardarChave = (mensagemId, chave) => (chave?.length
  ? query('INSERT INTO wa_mensagens_chaves (mensagem_id, chave) VALUES ($1, $2) ON CONFLICT DO NOTHING', [mensagemId, Buffer.from(chave)]) : null);

// Grava e envia uma mensagem do escritório. autor: ia | modelo | equipe | sistema. resumoProcesso: conteúdo de processo
// (a caixa de entrada mascara para quem não lê processo)
export async function responder(contaId, conversa, texto, { autor, usuarioId = null, resumoProcesso = false, modelo = null } = {}) {
  // número pessoal: só a pessoa dele manda. Nem automação, nem assistente, nem lembrete, nem outra pessoa da equipe.
  const pessoal = await numeroPessoal(conversa.numero_id);
  if (pessoal && (autor !== 'equipe' || !usuarioId || pessoal.usuario_id !== usuarioId)) {
    throw Object.assign(new Error('O número pessoal nunca envia mensagem automática: só a pessoa dele pode responder.'), { status: 409 });
  }
  // número extra por QR Code: a mesma trava para o que sairia sozinho (este é o único caminho das mensagens de texto)
  if ((autor !== 'equipe' || !usuarioId) && await soPelaPessoa(conversa.numero_id)) {
    throw Object.assign(new Error('Por este número (QR Code) nada é enviado automaticamente: só a equipe responde.'), { status: 409 });
  }
  const m = await linha(`INSERT INTO wa_mensagens (conversa_id, direcao, autor, usuario_id, texto, resumo_processo) VALUES ($1, 'saida', $2, $3, $4, $5) RETURNING *`,
    [conversa.id, autor, usuarioId, texto, resumoProcesso]);
  try {
    const r = await enviarTexto(contaId, conversa.jid, texto, { mensagemId: m.id, numeroId: conversa.numero_id ?? null, modelo });
    if (r.wa_id && await gravarWaId(m.id, r.wa_id, r.chave)) m.wa_id = r.wa_id;
  } catch (e) {
    await query('UPDATE wa_mensagens SET erro = $2 WHERE id = $1', [m.id, e.message]);
    m.erro = e.message;
  }
  // só o que saiu conta como resposta: com falha, a conversa continua na fila ("Sua vez")
  if (!m.erro) await query('UPDATE wa_conversas SET ultima_saida_em = now() WHERE id = $1', [conversa.id]);
  return m;
}

const paraEquipe = (conversaId, pausar = false) => query(`UPDATE wa_conversas SET aguardando_equipe_desde = COALESCE(aguardando_equipe_desde, now())
  ${pausar ? ', ia_pausada = true' : ''} WHERE id = $1`, [conversaId]);

// ---------- setores da caixa de entrada (tela de Atendimento) ----------
export const SETORES_PADRAO = [
  { nome: 'Recepção', cor: '#4f46e5', descricao: 'Triagem inicial, novos contatos e agendamentos', ordem: 1 },
  { nome: 'Cível & Família', cor: '#0d9488', descricao: 'Ações cíveis, contratos, pensão e inventário', ordem: 2 },
  { nome: 'Trabalhista', cor: '#d97706', descricao: 'Reclamações trabalhistas, acordos e audiências', ordem: 3 },
  { nome: 'Financeiro', cor: '#db2777', descricao: 'Honorários, boletos, faturas e comprovantes', ordem: 4 },
];
// cria os setores padrão na primeira vez (dentro de comConta)
export async function garantirSetoresPadrao() {
  if (await linha('SELECT 1 FROM wa_setores LIMIT 1')) return;
  for (const x of SETORES_PADRAO) {
    await query('INSERT INTO wa_setores (nome, cor, descricao, ordem) VALUES ($1, $2, $3, $4) ON CONFLICT DO NOTHING', [x.nome, x.cor, x.descricao, x.ordem]);
  }
}
// sugestão de setor pelas palavras da mensagem (a equipe pode transferir depois)
export function classificarSetorPorTexto(txt, setores) {
  const t = String(txt || '').toLowerCase();
  // o nome da equipe vale primeiro; a descrição mantém a triagem quando o escritório muda o nome
  const achar = (re, naDescricao = re) => setores.find((x) => re.test(x.nome.toLowerCase())) || setores.find((x) => naDescricao.test(String(x.descricao || '').toLowerCase()));
  if (/(trabalh|clt|rescis|fgts|demiss|hora extra)/.test(t)) return achar(/trabalh/) || null;
  if (/(boleto|pix|pagar|pagamento|honor[áa]rio|fatura|parcela|quanto custa)/.test(t)) return achar(/financ/, /financ|honor[áa]rio|boleto/) || null;
  if (/(pens[ãa]o|div[óo]rcio|guarda|invent[áa]rio|contrato|processo|andamento|despacho|juiz)/.test(t)) return achar(/c[íi]vel|fam[íi]lia/, /c[íi]ve(l|is)|fam[íi]lia/) || null;
  return achar(/recep/, /recep|triagem/) || setores[0] || null;
}

// Respostas automáticas por conversa e por hora: mensagem forjada ou em laço não vira enxurrada para o cliente nem gasta
// a IA. Resumo (IA/modelo) tem o teto menor; o teto geral conta também os textos fixos (menu, agenda, lembretes).
const limiteResumosHora = () => Math.max(1, Number(process.env.WA_RESUMOS_HORA) || 6);
export const limiteAutomaticasHora = () => Math.max(1, Number(process.env.WA_RESPOSTAS_AUTO_HORA) || 30);
export const automaticasNaHora = (conversaId) => linha(`SELECT count(*) FILTER (WHERE autor IN ('ia', 'modelo'))::int AS resumos, count(*)::int AS todas
  FROM wa_mensagens WHERE conversa_id = $1 AND direcao = 'saida' AND autor IN ('ia', 'modelo', 'sistema') AND criado_em > now() - interval '1 hour'`, [conversaId]);

// hora da mensagem: a informada (nunca no futuro) ou agora
const HORA = (p) => `LEAST(COALESCE(${p}::timestamptz, now()), now())`;

// Endereço da conversa deste contato. O mesmo contato pode vir ora com o telefone, ora com o "@lid" (só no QR): se já há
// conversa com o mesmo telefone NESTE número do escritório, a mensagem entra nela em vez de abrir outra.
async function jidDaConversa(jid, numero, unir, numeroId) {
  if (!unir || !numero) return jid;
  return (await linha(`SELECT jid FROM wa_conversas WHERE (jid = $1 OR numero = $2) AND canal = 'whatsapp' AND numero_id = $3
    ORDER BY (jid = $1) DESC, GREATEST(ultima_entrada_em, ultima_saida_em, criado_em) DESC LIMIT 1`, [jid, numero, numeroId]))?.jid || jid;
}

// Esta mensagem já entrou por este número? (Uma mensagem entre dois números do escritório tem o mesmo id nos dois lados.)
const jaGravada = async (waId, numeroId) => !!waId && !!(await linha(`SELECT 1 FROM wa_mensagens m JOIN wa_conversas c ON c.id = m.conversa_id
  WHERE m.wa_id = $1 AND c.numero_id IS NOT DISTINCT FROM $2::int LIMIT 1`, [waId, numeroId]));

// As outras conversas do mesmo contato (ele escreveu para outro número do escritório): continua sendo UM lead, e a saudação de
// primeiro contato não se repete. As de número pessoal não contam: o escritório não sabe que elas existem.
const OUTRAS_DO_CONTATO = `SELECT o.id FROM wa_conversas o JOIN wa_conversas c ON c.id = $1 WHERE o.id <> c.id AND o.canal = 'whatsapp' AND c.canal = 'whatsapp'
  AND (o.jid = c.jid OR o.numero = c.numero) AND ${naoPessoal('o')}`;
async function ligarLeadDoContato(conv, apagada = null) {
  if (conv.lead_id || conv.cliente_id) return conv;
  const outra = await linha(`UPDATE wa_conversas SET lead_id = x.lead_id FROM (SELECT lead_id FROM wa_conversas WHERE id IN (${OUTRAS_DO_CONTATO}) AND lead_id IS NOT NULL
    ORDER BY ultima_entrada_em DESC NULLS LAST, id DESC LIMIT 1) x WHERE id = $1 RETURNING wa_conversas.*`, [conv.id]);
  // a conversa anterior foi apagada, mas o contato do escritório continua sendo o mesmo
  if (outra || !apagada?.lead_id) return outra || conv;
  return linha('UPDATE wa_conversas SET lead_id = $2 WHERE id = $1 RETURNING *', [conv.id, apagada.lead_id]);
}

// vínculo com o cliente conferido a cada mensagem: se o telefone do cliente mudou (ou estava errado), a conversa se desliga dele
export async function conferirCliente(conv) {
  if (conv.cliente_id) {
    const atual = await linha('SELECT telefone FROM clientes WHERE id = $1 AND ativo', [conv.cliente_id]);
    if (!atual || !conv.numero || chaveTelefone(atual.telefone) !== chaveTelefone(conv.numero)) {
      conv = await linha('UPDATE wa_conversas SET cliente_id = NULL WHERE id = $1 RETURNING *', [conv.id]);
    }
  }
  if (!conv.cliente_id && conv.numero) {
    const c = await acharCliente(conv.numero);
    if (c) conv = await linha('UPDATE wa_conversas SET cliente_id = $2 WHERE id = $1 RETURNING *', [conv.id, c.id]);
  }
  return conv;
}

// A equipe já respondeu esta mensagem pelo celular? As duas podem ser gravadas fora de ordem (a foto demora a baixar, as
// recuperadas chegam juntas): vale a hora de cada uma, não a ordem de gravação.
const respondidaNoCelular = async (mensagemId) => !!(await linha(`SELECT 1 FROM wa_mensagens e JOIN wa_mensagens s
  ON s.conversa_id = e.conversa_id AND s.direcao = 'saida' AND s.pelo_celular AND s.criado_em > e.criado_em WHERE e.id = $1 LIMIT 1`, [mensagemId]));

// Arquivo da mensagem: já baixado, ou uma função que baixa (QR). Baixa sem segurar conexão do banco, com a mensagem já gravada.
const abrirAnexo = async (anexo) => (typeof anexo === 'function' ? anexo().catch(() => null) : anexo);

// Ponto de entrada: mensagem recebida (do WhatsApp real ou do simulador). Roda fora de requisição: usa comConta.
// numeroId: por qual número do escritório chegou (src/wa-numeros.js); null = a Organização, o número principal (Conexões)
// quando: hora da mensagem (sem ela, agora) · recuperada: chegou com o Rito fora do ar, nada é enviado por causa dela
// aoGravar: avisa que a mensagem já está no banco (src/whatsapp.js)
export async function receber(contaId, m, { fetchFn, numeroId = null, aoGravar } = {}) {
  const { reg, saida } = await comConta(contaId, () => comLixeira(() => registrarEntrada(m, numeroId)));
  aoGravar?.();
  if (saida) return saida;
  const anexo = await abrirAnexo(m.anexo);
  return comConta(contaId, () => atenderEntrada(contaId, m, reg, anexo, { fetchFn }));
}

async function registrarEntrada({ jid, numero = null, nome = null, texto, waId = null, canal = 'whatsapp', quando = null, recuperada = false, unirPeloTelefone = false, chave = null }, porNumero) {
  // Instagram não passa por número de WhatsApp
  const numeroId = canal === 'instagram' ? null : porNumero ?? await garantirPrincipal();
  if (await jaGravada(waId, numeroId)) return { saida: { duplicada: true } };
  if (canal !== 'instagram' && await contatoIgnorado({ numeroId, jid, numero, quando })) return { saida: { acao: 'ignorado' } };
  const apagada = await conversaApagada({ numeroId, jid, numero, waId, quando });
  if (apagada?.antiga) return { saida: { acao: 'apagada' } };
  const { funcao = null, principal = true } = (numeroId && await linha('SELECT funcao, principal FROM wa_numeros WHERE id = $1', [numeroId])) || {};
  const pessoal = funcao === 'pessoal';
  // Registro numa transação: o upsert trava a linha da conversa até o COMMIT, então duas primeiras mensagens
  // simultâneas do mesmo número entram uma depois da outra (antes, cada uma criava o seu lead). O envio da resposta
  // fica fora (rede lenta não segura a trava).
  const reg = await transacao(async () => {
    let conv = await linha(`INSERT INTO wa_conversas (jid, numero, nome, ultima_entrada_em, canal, numero_id) VALUES ($1, $2, $3, ${HORA('$6')}, $4, $5)
      ON CONFLICT (conta_id, jid, numero_id) DO UPDATE SET numero = COALESCE(EXCLUDED.numero, wa_conversas.numero),
        nome = COALESCE(EXCLUDED.nome, wa_conversas.nome), ultima_entrada_em = GREATEST(wa_conversas.ultima_entrada_em, EXCLUDED.ultima_entrada_em)
      RETURNING *`, [await jidDaConversa(jid, numero, unirPeloTelefone, numeroId), numero, nome, canal === 'instagram' ? 'instagram' : 'whatsapp', numeroId, quando]);
    // a mesma mensagem chegando em paralelo (provedor reenviando): a segunda vê a primeira só depois da trava
    if (await jaGravada(waId, numeroId)) return null;
    conv = await conferirCliente(conv);
    if (!pessoal) conv = await ligarLeadDoContato(conv, apagada);
    const recebida = await linha(`INSERT INTO wa_mensagens (conversa_id, direcao, autor, texto, wa_id, criado_em) VALUES ($1, 'entrada', 'contato', $2, $3, ${HORA('$4')}) RETURNING id`,
      [conv.id, texto, waId, quando]);
    await guardarChave(recebida.id, chave);
    if (conv.excluida_em) {
      // o banco já a tirou da lixeira ao gravar a mensagem (migração 837)
      conv = await linha('SELECT * FROM wa_conversas WHERE id = $1', [conv.id]);
      await lembretesDeVolta(conv);
    }
    const respondida = await respondidaNoCelular(recebida.id);
    // caixa de entrada: conta como não lida, reabre se estava resolvida e, sem setor, recebe a sugestão da triagem
    let setorId = conv.setor_id;
    // número de uma equipe só: a conversa nova já entra nela
    // número de várias equipes: a triagem escolhe só entre as equipes dele
    if (!setorId && !principal && !pessoal) {
      const doNumero = await linhas(`SELECT s.id, s.nome FROM wa_numero_setores ns JOIN wa_setores s ON s.id = ns.setor_id
        WHERE ns.numero_id = $1 AND s.ativo ORDER BY s.ordem, s.id`, [numeroId]);
      setorId = doNumero.length === 1 ? doNumero[0].id : doNumero.length ? classificarSetorPorTexto(texto, doNumero)?.id || null : null;
    }
    if (!setorId && principal) {
      await garantirSetoresPadrao();
      setorId = classificarSetorPorTexto(texto, await linhas('SELECT id, nome, descricao FROM wa_setores WHERE ativo ORDER BY ordem, id'))?.id || null;
    }
    conv = await linha(respondida ? 'UPDATE wa_conversas SET setor_id = $2 WHERE id = $1 RETURNING *'
      : `UPDATE wa_conversas SET nao_lidas = nao_lidas + 1, status = 'aberta', resolvida_em = NULL, setor_id = $2
      WHERE id = $1 RETURNING *`, [conv.id, setorId]);
    const cliente = conv.cliente_id ? await linha('SELECT id, nome, whatsapp_autorizado FROM clientes WHERE id = $1 AND ativo', [conv.cliente_id]) : null;
    const semAutomatico = !pessoal && await soPelaPessoa(numeroId);
    const lead = cliente || pessoal ? null : await registrarLead(conv, texto, recebida.id, { recuperada, apagada, semAutomatico });
    // recuperada: já entra na fila aqui, junto com a mensagem (nada depois disso pode deixá-la esquecida), e sai do assistente
    if (recuperada && !respondida && !pessoal) {
      conv = await linha(`UPDATE wa_conversas c SET aguardando_equipe_desde = LEAST(COALESCE(c.aguardando_equipe_desde, m.criado_em), m.criado_em), com_assistente = false
        FROM wa_mensagens m WHERE m.id = $2 AND c.id = $1 RETURNING c.*`, [conv.id, recebida.id]);
    }
    return { conv, cliente, lead, mensagemId: recebida.id, pessoal, semAutomatico };
  });
  return reg ? { reg } : { saida: { duplicada: true } };
}

// Mensagem que a equipe escreveu no celular (ou em outro aparelho ligado ao número), não pelo Rito: entra como saída da
// equipe, sem usuário, e vale como resposta. Nunca envia nada e nunca cria lead (quem cria é a resposta do contato).
export async function registrarDoCelular(contaId, { jid, numero = null, texto, waId = null, quando = null, unirPeloTelefone = false, anexo: arquivo = null, chave = null }, { numeroId: porNumero = null, aoGravar } = {}) {
  const reg = await comConta(contaId, () => comLixeira(() => transacao(async () => {
    const numeroId = porNumero ?? await garantirPrincipal();
    if (await contatoIgnorado({ numeroId, jid, numero, contar: false })) return { fora: 'ignorado' };
    const apagada = await conversaApagada({ numeroId, jid, numero, waId, quando });
    if (apagada?.antiga) return { fora: 'apagada' };
    let conv = await linha(`INSERT INTO wa_conversas (jid, numero, ultima_saida_em, numero_id) VALUES ($1, $2, ${HORA('$3')}, $4)
      ON CONFLICT (conta_id, jid, numero_id) DO UPDATE SET numero = COALESCE(EXCLUDED.numero, wa_conversas.numero),
        ultima_saida_em = GREATEST(wa_conversas.ultima_saida_em, EXCLUDED.ultima_saida_em) RETURNING *`,
    [await jidDaConversa(jid, numero, unirPeloTelefone, numeroId), numero, quando, numeroId]);
    if (await jaGravada(waId, numeroId)) return null;
    conv = await conferirCliente(conv);
    if (!(await numeroPessoal(numeroId))) conv = await ligarLeadDoContato(conv, apagada);
    const m = await linha(`INSERT INTO wa_mensagens (conversa_id, direcao, autor, pelo_celular, texto, wa_id, criado_em) VALUES ($1, 'saida', 'equipe', true, $2, $3, ${HORA('$4')}) RETURNING id`,
      [conv.id, texto, waId, quando]);
    await guardarChave(m.id, chave);
    if (conv.excluida_em) {
      conv = await linha('SELECT * FROM wa_conversas WHERE id = $1', [conv.id]);
      if (conv.excluida_em) return { conv, mensagemId: m.id, naLixeira: true };
      await lembretesDeVolta(conv);
    }
    // só responde o que veio ANTES dela: o que o contato escreveu depois continua não lido e na fila
    const { pausa_horas: horas } = await lerConfig();
    await query(`UPDATE wa_conversas c SET nao_lidas = LEAST(c.nao_lidas, d.n),
        aguardando_equipe_desde = CASE WHEN d.n > 0 AND c.aguardando_equipe_desde IS NOT NULL THEN GREATEST(c.aguardando_equipe_desde, d.primeira) END,
        com_assistente = c.com_assistente AND d.n > 0,
        pausado_ate = GREATEST(c.pausado_ate, s.criado_em + make_interval(hours => $3))
      FROM wa_mensagens s, LATERAL (SELECT count(*)::int AS n, min(e.criado_em) AS primeira FROM wa_mensagens e
        WHERE e.conversa_id = s.conversa_id AND e.direcao = 'entrada' AND e.criado_em >= s.criado_em) d
      WHERE s.id = $2 AND c.id = $1`, [conv.id, m.id, horas]);
    if (conv.lead_id) await marcarLeadRespondido(conv.lead_id, m.id);
    return { conv, mensagemId: m.id };
  })));
  aoGravar?.();
  if (!reg) return { duplicada: true };
  if (reg.fora) return { acao: reg.fora };
  const anexo = await abrirAnexo(arquivo);
  if (anexo?.buf) {
    await comConta(contaId, () => guardarAnexo(contaId, reg.conv, reg.mensagemId, anexo, { doCelular: true }))
      .catch((e) => console.error('WhatsApp (arquivo enviado pelo celular):', e.message));
  }
  return { acao: reg.naLixeira ? 'lixeira' : 'celular', conversa_id: reg.conv.id, mensagem_id: reg.mensagemId };
}
const marcarLeadRespondido = (leadId, mensagemId) => query(`UPDATE leads l SET ultima_resposta_em = GREATEST(l.ultima_resposta_em, m.criado_em),
  situacao = CASE WHEN l.situacao = 'novo' THEN 'em_atendimento' ELSE l.situacao END FROM wa_mensagens m WHERE m.id = $2 AND l.id = $1`, [leadId, mensagemId]);

async function atenderEntrada(contaId, { texto, canal = 'whatsapp', recuperada = false }, reg, anexo, { fetchFn }) {
  const { cliente, pessoal, semAutomatico } = reg;
  let { conv } = reg;
  // arquivo que o contato mandou (foto, documento, áudio, vídeo): uma falha aqui nunca derruba o atendimento
  if (anexo?.buf) {
    await guardarAnexo(contaId, conv, reg.mensagemId, anexo, { pessoal, legenda: texto, fetchFn })
      .catch((e) => console.error('WhatsApp (arquivo recebido):', e.message));
    // enquanto o arquivo baixava, a equipe pode ter respondido ou assumido a conversa
    conv = await linha('SELECT * FROM wa_conversas WHERE id = $1', [conv.id]);
    if (!conv) return { acao: 'conversa apagada' };
  }
  // número pessoal: a conversa fica guardada e só. Sem automação, sem assistente, sem resposta automática, sem lead.
  if (pessoal) return { acao: 'pessoal' };
  // automações dos quadros (src/automacoes.js): só enfileira; uma falha aqui não derruba o atendimento
  await import('./automacoes.js').then((a) => a.aoReceberMensagem({ conversa: conv, mensagemId: reg.mensagemId, recuperada }))
    .catch((e) => console.error('Automações (mensagem recebida):', e.message));
  // CRM (src/crm.js): lead novo vira cartão na fase inicial; uma falha aqui não derruba o atendimento
  if (!cliente && reg.lead?.lead_id) {
    await import('./crm.js').then((c) => c.aoNovoLead({ conversa: conv, leadId: reg.lead.lead_id, origem: canal === 'instagram' ? 'Instagram' : 'whatsapp', recuperada }))
      .catch((e) => console.error('CRM (lead novo):', e.message));
  }
  // Nada sai sozinho por causa de mensagem recuperada (já está na fila da equipe) nem da que a equipe já respondeu no
  // celular. O pedido do cliente vale do mesmo jeito: SAIR tira a autorização, e 1/2 respondem ao lembrete.
  if (recuperada || await respondidaNoCelular(reg.mensagemId)) {
    const lembrete = cliente ? await tratarRespostaLembrete(cliente, texto, { mensagemId: reg.mensagemId }) : null;
    if (recuperada) await cancelarEspera(conv.id, 'recuperada'); // a resposta que esperava não conhece esta mensagem
    return { acao: recuperada ? 'recuperada' : 'respondida_no_celular', lead_id: reg.lead?.lead_id ?? null, ...(lembrete ? { lembrete: lembrete.acao } : {}) };
  }
  // Número extra por QR Code: nada sai sozinho por ele (saudação, assistente, menu, resumo, resposta a lembrete). Fica para a
  // equipe; o pedido do cliente em resposta a lembrete (SAIR, 1, 2) vale do mesmo jeito.
  if (semAutomatico) {
    const lembrete = cliente ? await tratarRespostaLembrete(cliente, texto, { mensagemId: reg.mensagemId }) : null;
    await paraEquipe(conv.id);
    return { acao: 'equipe', motivo: 'número por QR Code: só a equipe responde', lead_id: reg.lead?.lead_id ?? null, ...(lembrete ? { lembrete: lembrete.acao } : {}) };
  }
  // o pedido do cliente (SAIR, 1 e 2 do lembrete) é feito na hora, até com a equipe na conversa; só o texto da resposta pode esperar
  const lembrete = cliente ? await tratarRespostaLembrete(cliente, texto) : null;
  if (lembrete?.paraEquipe) await paraEquipe(conv.id);
  const pedido = lembrete && { acao: lembrete.acao, compromisso_id: lembrete.compromisso_id ?? null };
  const saudacao = !cliente && !!reg.lead.avisar;
  const espera = await entrarNaEspera({ contaId, conv, mensagemId: reg.mensagemId, saudacao, pedido, abrir: () => temResposta(conv, { cliente, saudacao, pedido }) });
  if (espera) {
    // a fila da equipe não espera: o contato novo sem assistente entra nela desde já, e quem pede uma pessoa também
    if (cliente ? entenderPedido(texto) === 'atendente' : !(await assistenteLigado())) await paraEquipe(conv.id);
    return { acao: 'aguardando', sair_em: espera.sair_em, lead_id: reg.lead?.lead_id ?? null, ...(lembrete ? { lembrete: lembrete.acao } : {}) };
  }
  const feita = await decidir({ contaId, conv, mensagens: [{ id: reg.mensagemId, texto, pedido }], saudacao, fetchFn, equipe: paraEquipe,
    enviar: (t, opcoes) => responder(contaId, conv, t, opcoes) });
  return cliente ? feita : { lead_id: reg.lead.lead_id, ...feita };
}

const assistenteLigado = async () => (await linha("SELECT (dados->>'ativo')::boolean AS ativo FROM triagem_config"))?.ativo === true;
const estaPausada = (conv) => !!(conv.ia_pausada || (conv.pausado_ate && new Date(conv.pausado_ate) > new Date()));

// Vale a pena abrir uma espera? Só diz "não" quando é certo que nada sairia (tudo desligado, equipe na conversa, limite da hora);
// aí a mensagem segue o caminho de sempre, na hora. A decisão de verdade é de decidir(), na hora de sair.
async function temResposta(conv, { cliente, saudacao, pedido }) {
  const noLimite = async () => (await automaticasNaHora(conv.id)).todas >= limiteAutomaticasHora();
  if (!cliente) {
    if (await assistenteLigado()) return !estaPausada(conv) && !(await noLimite());
    return saudacao && (await lerConfig()).saudacao_lead?.ativo !== false;
  }
  if (await noLimite()) return false;
  return !!pedido || (!estaPausada(conv) && (await linha('SELECT ia_ligada FROM wa_conexoes'))?.ia_ligada !== false);
}

// Só agradece ou concorda: junto de um pedido de verdade ("1" e depois "obrigado"), não muda nada
const CORTESIA = new Set('ok okay obrigado obrigada obrigados obrigadas brigado brigada obg valeu vlw ta certo beleza blz perfeito entendi favor pfv grato grata oi oii ola muito dr dra doutor doutora'.split(' '));
const soCortesia = (t) => semAcento(t).replace(/[^\w\s]/g, ' ').replace(/\b(bom dia|boa (tarde|noite)|ta bom|por favor)\b/g, ' ').split(/\s+/).every((p) => !p || CORTESIA.has(p));
const juntar = (mensagens) => mensagens.map((m) => m.texto).join('\n');

// Para o assistente de contatos novos, que reconhece "sim", "2", "atendente" e "sair" só quando são a mensagem inteira. Cumprimento e
// cortesia saem da junção: sobrando uma mensagem, vale ela; sobrando várias, o texto vai junto. Pedido para parar vale sozinho; pedido de
// uma pessoa vale sempre, e o que ela contou vai junto para a equipe ler.
function lerJuntas(mensagens) {
  const textos = mensagens.map((m) => m.texto);
  if (textos.length === 1) return { texto: textos[0] };
  const parar = textos.find(pediuParar);
  if (parar) return { texto: parar };
  const uteis = textos.filter((x) => !soCumprimento(x) && !soCortesia(x));
  if (uteis.length < 2) return { texto: uteis[0] ?? textos.find((x) => !soCumprimento(x)) ?? textos[0] };
  const relato = uteis.filter((x) => !pedePessoa(x));
  return { texto: uteis.join('\n'), ...(relato.length < uteis.length ? { pediuPessoa: { relato: relato.join('\n') } } : {}) };
}

/**
 * O que responder a uma ou mais mensagens seguidas do contato, com o que vale AGORA. É o atendente "atendimento" do ritmo; sem espera, é
 * chamado na entrada com uma mensagem só. enviar(texto, { autor }) manda (ou guarda para mandar com ritmo); equipe(id, pausar) passa adiante.
 */
export async function decidir({ contaId, conv, mensagens, saudacao, enviar, equipe, fetchFn }) {
  const cliente = conv.cliente_id ? await linha('SELECT id, nome, whatsapp_autorizado FROM clientes WHERE id = $1 AND ativo', [conv.cliente_id]) : null;
  return cliente ? atenderCliente({ contaId, conv, cliente, mensagens, enviar, equipe, fetchFn }) : atenderContato({ contaId, conv, mensagens, saudacao, enviar, equipe, fetchFn });
}

async function atenderContato({ contaId, conv, mensagens, saudacao, enviar, equipe, fetchFn }) {
  const triagem = await assistenteDeAtendimento(contaId, conv, lerJuntas(mensagens), { fetchFn, enviar, equipe });
  if (triagem) return triagem;
  const cfg = await lerConfig();
  // toda mensagem de lead que o assistente não atendeu volta a esperar a equipe (em "Sua vez" e na Fila), saia ou não a saudação;
  // o "recebemos sua mensagem" não é atendimento
  await equipe(conv.id);
  if (!saudacao) return { acao: 'lead' };
  // o escritório pode desligar a saudação (WhatsApp › Mensagens automáticas): a conversa fica na fila e nada sai sozinho
  if (cfg.saudacao_lead?.ativo === false) return { acao: 'lead', saudacao: 'desligada', motivo: 'A saudação foi desligada.' };
  if (mensagens.some((m) => pediuParar(m.texto))) return { acao: 'lead', motivo: 'O contato pediu para não receber mensagens.' };
  const fora = foraDoExpediente(cfg) ? ` ${preencher(cfg.modelos.fora_expediente, { expediente: expedienteTexto(cfg) })}` : '';
  const texto = textoSaudacao(cfg.modelos.saudacao_lead, { escritorio: await nomeEscritorio(), nome: primeiroNome(conv.nome) });
  return { acao: 'lead', resposta: await enviar(texto + fora, { autor: 'sistema' }) };
}

async function atenderCliente({ contaId, conv, cliente, mensagens, enviar, equipe, fetchFn }) {
  const cfg = await lerConfig();
  const feitas = await automaticasNaHora(conv.id);
  if (feitas.todas >= limiteAutomaticasHora()) {
    await equipe(conv.id);
    return { acao: 'equipe', motivo: 'limite de respostas automáticas por hora' };
  }

  // resposta a lembrete (1 confirma, 2 remarca, SAIR) vale sempre, até com a equipe na conversa. De vários, vale o SAIR ou o último
  const pedidos = mensagens.filter((m) => m.pedido).map((m) => m.pedido);
  const pedido = pedidos.find((p) => p.acao === 'sair') || pedidos.at(-1);
  let feito = null;
  let resto = mensagens;
  if (pedido) {
    const texto = await textoDoPedido(pedido, cliente);
    feito = { acao: pedido.acao, compromisso_id: pedido.compromisso_id ?? undefined, ...(texto ? { resposta: await enviar(texto, { autor: 'sistema' }) } : {}) };
    resto = mensagens.filter((m) => !m.pedido && !soCortesia(m.texto));
    if (!resto.length) return feito;
  }
  // pediu para parar: a confirmação do SAIR é a última mensagem automática; o que mais escreveu fica para a equipe
  if (pedido?.acao === 'sair' || (mensagens.length > 1 && resto.some((m) => pediuParar(m.texto)))) {
    await equipe(conv.id);
    return feito || { acao: 'equipe', motivo: 'O contato pediu para não receber mensagens.' };
  }

  const conexao = await linha('SELECT ia_ligada FROM wa_conexoes');
  if (estaPausada(conv) || conexao?.ia_ligada === false) {
    await equipe(conv.id);
    return feito || { acao: 'equipe', motivo: conv.ia_pausada ? 'equipe assumiu a conversa' : estaPausada(conv) ? 'a equipe respondeu há pouco' : 'assistente desligado' };
  }

  // Opção do menu é lida mensagem por mensagem ("1" e depois "obrigado" continua sendo "1"). Sem nenhuma, o texto livre é lido junto.
  const DIRETOS = ['atendente', 'processo', 'agenda'];
  const lidas = resto.map((m) => ({ ...m, quer: entenderPedido(m.texto) }));
  let diretos = [...new Set(lidas.map((m) => m.quer).filter((q) => DIRETOS.includes(q)))];
  if (!diretos.length && lidas.length > 1) diretos = [entenderPedido(juntar(lidas))].filter((q) => DIRETOS.includes(q));
  else if (diretos.length && lidas.some((m) => m.quer === 'outro' && !soCortesia(m.texto))) await equipe(conv.id); // o resto é com a equipe
  const contexto = { contaId, conv, cliente, cfg, feitas, enviar, equipe, fetchFn };
  if (diretos.length) {
    for (const q of diretos) { const r = await responderPedido(q, '', contexto); feito ??= r; }
    return feito;
  }
  if (feito) { await equipe(conv.id); return feito; } // já respondeu ao lembrete: a pergunta que veio junto é com a equipe
  const livres = lidas.filter((m) => m.quer !== 'menu');
  return responderPedido(livres.length ? 'outro' : 'menu', juntar(livres), contexto);
}

// um pedido do cliente: atendente | menu | agenda | processo | outro (texto livre)
async function responderPedido(pedido, texto, { contaId, conv, cliente, cfg, feitas, enviar, equipe, fetchFn }) {
  const nomeCli = primeiroNome(cliente.nome);
  const fora = foraDoExpediente(cfg) ? `\n\n${preencher(cfg.modelos.fora_expediente, { expediente: expedienteTexto(cfg) })}` : '';
  const consultaveis = await processosConsultaveis(cliente.id, cfg);
  // textos que o dono edita em WhatsApp › Mensagens automáticas (sem edição, o padrão de src/secretaria.js)
  const escritorio = await nomeEscritorio();
  const textoCliente = (chave, extra = {}) => textoComNome(cfg.modelos[chave], { escritorio, nome: nomeCli, ...extra });
  if (pedido === 'atendente') {
    await equipe(conv.id, true);
    return { acao: 'atendente', resposta: await enviar(textoCliente('cliente_atendente') + fora, { autor: 'sistema' }) };
  }
  if (pedido === 'menu') {
    const opcoes = [consultaveis.length && '1 - Andamento do seu processo', '2 - Falar com a equipe', '3 - Seus próximos compromissos'].filter(Boolean);
    return { acao: 'menu', resposta: await enviar(textoCliente('cliente_menu', { opcoes: opcoes.join('\n') }) + fora, { autor: 'sistema' }) };
  }
  if (pedido === 'agenda') return { acao: 'agenda', resposta: await enviar(await agendaDoCliente(cliente.id, cfg.fuso, textoCliente('cliente_sem_compromisso')), { autor: 'sistema' }) };
  if (pedido === 'processo') {
    if (!consultaveis.length) {
      await equipe(conv.id);
      return { acao: 'equipe', motivo: 'consulta não liberada', resposta: await enviar(textoCliente('cliente_sem_consulta') + fora, { autor: 'sistema' }) };
    }
    // resumos demais na mesma hora: a equipe assume, sem mais uma mensagem automática
    if (feitas.resumos >= limiteResumosHora()) {
      await equipe(conv.id);
      return { acao: 'equipe', motivo: 'limite de resumos automáticos por hora' };
    }
    return { acao: 'resumo', ...(await enviarResumos(conv, cliente, consultaveis, { fetchFn, enviar, equipe })) };
  }

  // agente "Como está meu processo?" (E11), se estiver LIGADO para este número: entende a pergunta livre; qualquer erro cai na regra antiga
  const agente = conv.numero_id ? await linha(`SELECT a.id FROM agentes a JOIN agentes_versoes v ON v.agente_id = a.id AND v.versao = a.versao_atual
    WHERE a.ativo AND NOT a.arquivado AND a.tipo = 'atendimento' AND v.config->>'modelo' = 'como_esta_meu_processo'
      AND (v.config->>'wa_numero_id')::int = $1 ORDER BY a.id LIMIT 1`, [conv.numero_id]) : null;
  if (agente) {
    try {
      const { executarAgente } = await import('./agentes.js');
      const r = await executarAgente(agente.id, { texto, telefone: conv.numero }, { origem: 'whatsapp', contaId, fetchFn, fetchJus: fetchFn });
      if (r.resultado.acao === 'equipe') await equipe(conv.id);
      return { acao: r.resultado.acao === 'equipe' ? 'equipe' : 'agente', motivo: r.resultado.motivo, resposta: await enviar(r.texto, { autor: r.resultado.acao === 'equipe' ? 'sistema' : 'ia' }) };
    } catch (e) { console.warn(`Agente de atendimento: ${e.message}. Seguindo a regra antiga.`); }
  }
  // pergunta livre: a secretaria não responde dúvida jurídica
  await equipe(conv.id);
  return { acao: 'equipe', resposta: await enviar(`${textoCliente('cliente_recebida')}${consultaveis.length ? ' Se quiser o resumo do andamento do seu processo, responda 1.' : ''}${fora}`, { autor: 'sistema' }) };
}

async function enviarResumos(conv, cliente, processos, { fetchFn, enviar, equipe }) {
  const partes = [];
  let fonte = 'modelo';
  let sigilo = false;
  for (const p of processos) {
    const r = await resumoParaCliente(p.id, { primeiroNome: primeiroNome(cliente.nome), fetchFn });
    if (!r) continue;
    partes.push(r.texto);
    if (r.fonte === 'ia') fonte = 'ia';
    if (r.sigilo) sigilo = true;
  }
  if (sigilo) await equipe(conv.id);
  const texto = `${partes.join('\n\n')}\n\n${RODAPE}`;
  return { fonte, resposta: await enviar(texto, { autor: fonte }) };
}

// Assistente de atendimento (src/triagem.js), se o escritório ligou. null = desligado (segue a mensagem fixa).
// Fica quieto quando a equipe assumiu ou respondeu há pouco, e respeita o teto de respostas automáticas por hora.
async function assistenteDeAtendimento(contaId, conv, { texto, pediuPessoa }, { fetchFn, enviar, equipe }) {
  // desligado por padrão: só atende quando o escritório ligou o assistente (dados.ativo = true). As respostas a clientes
  // (wa_conexoes.ia_ligada) têm botão próprio e não travam este aqui
  if (!(await assistenteLigado())) return null;
  if (estaPausada(conv)) {
    await query('UPDATE wa_conversas SET com_assistente = false WHERE id = $1', [conv.id]);
    await equipe(conv.id);
    return { acao: 'equipe', motivo: conv.ia_pausada ? 'equipe assumiu a conversa' : 'a equipe respondeu há pouco' };
  }
  if ((await automaticasNaHora(conv.id)).todas >= limiteAutomaticasHora()) {
    await equipe(conv.id);
    return { acao: 'equipe', motivo: 'limite de respostas automáticas por hora' };
  }
  const ia = await iaDoAssistente({ nomes: [conv.nome].filter(Boolean), fetchFn }).catch(() => null);
  return atenderNovoContato(conv, texto, { pediuPessoa, escritorio: await nomeEscritorio(), ia, responder: (m) => enviar(m, { autor: 'sistema' }), paraEquipe: equipe });
}

// lead do número desconhecido (dentro da transação do receber, com a conversa travada). avisar: a mensagem fixa sai
// agora (primeiro contato, ou depois de 30 dias parada; decidido aqui dentro, então duas mensagens juntas não mandam dois avisos)
async function registrarLead(conv, texto, mensagemId, { recuperada = false, apagada = null, semAutomatico = false } = {}) {
  if (conv.lead_id) {
    // a recuperada pode ser mais antiga que a última já gravada: não troca o texto nem a hora por algo mais velho
    await query(`UPDATE leads l SET ultima_entrada_em = GREATEST(l.ultima_entrada_em, m.criado_em),
      mensagem = CASE WHEN m.criado_em >= l.ultima_entrada_em THEN $2 ELSE l.mensagem END,
      situacao = CASE WHEN l.situacao = 'arquivado' THEN 'novo' ELSE l.situacao END FROM wa_mensagens m WHERE m.id = $3 AND l.id = $1`, [conv.lead_id, texto.slice(0, 5000), mensagemId]);
  } else {
    const lead = await linha(`INSERT INTO leads (nome, telefone, mensagem, origem, wa_contato_id, ultima_entrada_em)
      SELECT $1, $2, $3, $4, $5, criado_em FROM wa_mensagens WHERE id = $6 RETURNING id`,
      [conv.nome, conv.numero, texto.slice(0, 5000), conv.canal === 'instagram' ? 'instagram' : 'whatsapp', conv.id, mensagemId]);
    await query('UPDATE wa_conversas SET lead_id = $2 WHERE id = $1', [conv.id, lead.id]);
    conv.lead_id = lead.id;
  }
  // a equipe já respondeu pelo celular (as duas entraram fora de ordem): o lead não fica como "sem resposta" no Radar
  const resposta = await linha(`SELECT s.id FROM wa_mensagens e JOIN wa_mensagens s ON s.conversa_id = e.conversa_id AND s.pelo_celular AND s.criado_em > e.criado_em
    WHERE e.id = $1 ORDER BY s.criado_em DESC, s.id DESC LIMIT 1`, [mensagemId]);
  if (resposta) await marcarLeadRespondido(conv.lead_id, resposta.id);
  if (recuperada || semAutomatico) return { lead_id: conv.lead_id, avisar: false };
  // saudação: só no primeiro contato; volta apenas se a conversa ficou 30 dias sem nenhuma mensagem (entrada ou saída).
  // Se a equipe (ou um aviso do sistema) escreveu antes do contato, não sai. Compara com a mensagem ANTERIOR a esta
  // (a atual já está gravada). A conversa está travada pela transação do receber: duas mensagens juntas não geram duas saudações.
  const DO_CONTATO = `(conversa_id = $1 OR conversa_id IN (${OUTRAS_DO_CONTATO})) AND id <> $2`;
  const anterior = await linha(`SELECT direcao, criado_em, now() - interval '30 days' > criado_em AS parada FROM wa_mensagens
    WHERE ${DO_CONTATO} ORDER BY criado_em DESC, id DESC LIMIT 1`, [conv.id, mensagemId]);
  let avisar = false;
  // a conversa anterior foi apagada: a saudação já saiu nela, e só se repete depois dos mesmos 30 dias
  if (!anterior) avisar = !apagada?.ultima_em || Date.now() - new Date(apagada.ultima_em).getTime() > 30 * 86400000;
  else if (anterior.parada) avisar = !!(await linha(`SELECT 1 FROM wa_mensagens WHERE ${DO_CONTATO} AND direcao = 'entrada' LIMIT 1`, [conv.id, mensagemId]));
  if (avisar) await query('UPDATE wa_conversas SET aviso_lead_em = now() WHERE id = $1', [conv.id]);
  return { lead_id: conv.lead_id, avisar };
}

// ---------- editar mensagem ----------
// O WhatsApp aceita editar até 15 minutos depois do envio. A folga evita o caso em que o Rito mostra "editada" e o aparelho
// do contato já recusa a troca.
const EDITAR_ATE_MS = 14.5 * 60000;

async function gravarEdicao(m, texto, { usuarioId = null, quando = null } = {}) {
  await query(`INSERT INTO wa_mensagens_edicoes (mensagem_id, texto_anterior, editado_por, criado_em) VALUES ($1, $2, $3, ${HORA('$4')})`, [m.id, m.texto, usuarioId, quando]);
  const nova = await linha(`UPDATE wa_mensagens SET texto = $2, editada_em = ${HORA('$3')} WHERE id = $1 RETURNING *`, [m.id, texto, quando]);
  // o lead mostra a última mensagem do contato: se era esta, acompanha
  if (m.direcao === 'entrada') {
    await query(`UPDATE leads SET mensagem = $2 WHERE id = (SELECT lead_id FROM wa_conversas WHERE id = $1) AND mensagem = $3`, [m.conversa_id, texto.slice(0, 5000), m.texto.slice(0, 5000)]);
  }
  return nova;
}

// Chegou do WhatsApp (src/whatsapp.js). A mensagem tem de ser do mesmo número, da mesma conversa e do mesmo lado: ninguém
// edita a do outro.
export async function registrarEdicao(contaId, { jid, numero = null, waId, doCelular = false, texto, quando = null }, { numeroId = null } = {}) {
  return comConta(contaId, () => transacao(async () => {
    const m = await linha(`SELECT w.* FROM wa_mensagens w JOIN wa_conversas c ON c.id = w.conversa_id
      WHERE w.wa_id = $1 AND w.direcao = $2 AND c.numero_id = $5 AND (c.jid = $3 OR ($4::text IS NOT NULL AND c.numero = $4)) FOR UPDATE OF w`,
    [waId, doCelular ? 'saida' : 'entrada', jid, numero, numeroId ?? await idPrincipal()]);
    return m && m.texto !== texto ? gravarEdicao(m, texto, { quando }) : null;
  }));
}

// O que a tela precisa para oferecer "Editar": até quando, e o texto sem a assinatura. null = não dá para editar.
// só em número conectado por QR Code: a Organização ou o pessoal (Instagram não tem número)
export async function edicaoPossivel(contaId, conv, u) {
  if (!conv.numero_id) return () => null;
  const conexao = await editaMensagens(contaId, conv.numero_id).catch(() => false);
  const assinatura = await assinaturaDe(u.id);
  return (m) => {
    const ate = new Date(m.criado_em).getTime() + EDITAR_ATE_MS;
    if (!conexao || m.direcao !== 'saida' || m.autor !== 'equipe' || m.usuario_id !== u.id || m.midia_id || m.erro || ate <= Date.now()) return null;
    return { ate: new Date(ate).toISOString(), texto: assinatura && m.texto.startsWith(assinatura) ? m.texto.slice(assinatura.length) : m.texto };
  };
}

export async function editarDaEquipe(contaId, conversaId, mensagemId, texto, u) {
  const conv = await linha('SELECT * FROM wa_conversas WHERE id = $1', [conversaId]);
  const m = conv && await linha('SELECT * FROM wa_mensagens WHERE id = $1 AND conversa_id = $2', [mensagemId, conversaId]);
  if (!m) return null;
  if (m.direcao !== 'saida' || m.autor !== 'equipe' || m.usuario_id !== u.id) falha(403, 'Só quem escreveu a mensagem pelo Rito pode editá-la aqui.');
  if (m.midia_id) falha(409, 'Só mensagens de texto podem ser editadas.');
  if (m.erro) falha(409, 'Esta mensagem não foi enviada: não há o que editar.');
  if (!conv.numero_id || !(await editaMensagens(contaId, conv.numero_id))) falha(409, 'Só dá para editar mensagens no número conectado por QR Code.');
  if (new Date(m.criado_em).getTime() + EDITAR_ATE_MS <= Date.now()) falha(409, 'O prazo do WhatsApp para editar (15 minutos) já passou. Mande uma nova mensagem com a correção.');
  // mantém a assinatura como saiu: com o nome, se tinha
  const assinatura = await assinaturaDe(u.id);
  const novo = assinatura && m.texto.startsWith(assinatura) && !texto.startsWith(assinatura) ? assinatura + texto : texto;
  if (novo === m.texto) return { mensagem: m, mudou: false };
  try { await editarTexto(contaId, conv.jid, m.wa_id, novo, { numeroId: conv.numero_id }); } catch (e) { falha(e.status || 502, e.status ? e.message : 'O WhatsApp não confirmou a edição. Confira no celular antes de tentar de novo.'); }
  const nova = await transacao(async () => gravarEdicao(await linha('SELECT * FROM wa_mensagens WHERE id = $1 FOR UPDATE', [m.id]), novo, { usuarioId: u.id }));
  return { mensagem: nova, mudou: true };
}

// "*Ana:* ": primeiro nome sem o tratamento ("Dra. Ana Souza" assina "Ana")
async function assinaturaDe(usuarioId) {
  const semTitulo = (n) => String(n || '').trim().replace(/^((dr|dra|sr|sra|srta)\.?\s+)+/i, '');
  const nome = usuarioId ? primeiroNome(semTitulo((await linha('SELECT nome FROM usuarios WHERE id = $1', [usuarioId]))?.nome)) : '';
  return nome ? `*${nome}:* ` : '';
}

// Equipe responde pelo painel: tira do Radar e marca o lead como respondido.
// um número para a equipe toda (como na GPI): o cliente vê quem respondeu ("*Ana:* ...")
// No número pessoal não: quem escreve ali é sempre a própria pessoa, e o contato já sabe com quem fala.
async function assinar(texto, usuarioId, numeroId) {
  if (await numeroPessoal(numeroId)) return texto;
  const ligado = (await linha('SELECT assinar_equipe FROM wa_conexoes'))?.assinar_equipe !== false;
  const assinatura = ligado ? await assinaturaDe(usuarioId) : '';
  return assinatura && !texto.startsWith(assinatura.trim()) ? assinatura + texto : texto;
}

// Arquivo de uma mensagem que passou pelo WhatsApp (do contato, ou da equipe pelo celular): tipo conferido pelos bytes,
// guardado no Rito como a mídia da equipe e ligado à mensagem, com ou sem Google. Áudio e vídeo: src/wa-transcricao.js.
// Foto e documento DO CONTATO também são oferecidos ao Google Drive (src/google.js: fila de confirmação, ou envio
// automático se o dono ligou), quando ele está conectado.
// Número pessoal: guarda tudo do mesmo jeito, com ou sem Google. Ao Drive (que é do escritório) só vai o que chega depois de a
// pessoa ter transformado ESTA conversa em cartão. Áudio nunca é transcrito sozinho: só se a pessoa pedir, um por um.
const LIMITE_ANEXOS_DIA = { arquivos: 100, bytes: 300 * 1024 * 1024 }; // por conversa e por lado: estranho mandando sem parar não enche o disco
const LIMITE_DRIVE_DIA = 20;                                           // a fila do Drive (e a IA que classifica) continua com o limite dela
async function guardarAnexo(contaId, conv, mensagemId, anexo, { doCelular = false, pessoal = false, legenda = null, fetchFn } = {}) {
  const { prepararMidia } = await import('./wa-midia.js');
  const { guardarMidiaDoContato } = await import('./wa-transcricao.js');
  // chegou como áudio ou vídeo do WhatsApp
  if (['audio', 'video'].includes(anexo.tipo)) {
    const md = await guardarMidiaDoContato(contaId, conv, mensagemId, anexo, { fetchFn, doCelular, pessoal });
    if (md) return md; // formato que não toca no navegador: segue abaixo, como documento para baixar
  }
  const { registrarDocumentoRecebido } = await import('./google.js');
  const card = await linha(`SELECT id, cliente_id FROM cards WHERE NOT arquivado AND (conversa_id = $1 OR ($2::int IS NOT NULL AND lead_id = $2)) ORDER BY id DESC LIMIT 1`, [conv.id, pessoal ? null : conv.lead_id ?? null]);
  const hoje = await linha(`SELECT count(*)::int AS n, coalesce(sum(md.tamanho), 0)::bigint AS bytes FROM wa_mensagens m JOIN wa_midias md ON md.id = m.midia_id
    WHERE m.conversa_id = $1 AND m.direcao = $2 AND md.criado_por IS NULL AND md.criado_em > now() - interval '1 day'`, [conv.id, doCelular ? 'saida' : 'entrada']);
  if (hoje.n >= LIMITE_ANEXOS_DIA.arquivos || hoje.bytes + anexo.buf.length > LIMITE_ANEXOS_DIA.bytes) {
    console.warn(`WhatsApp (conversa ${conv.id}): arquivo não guardado, limite de um dia atingido.`);
    return null;
  }
  const m = prepararMidia(anexo.buf, anexo.nome || 'arquivo', { recebida: true });
  // gravação ou vídeo mandado "como documento": guarda, sem transcrever
  if (!['imagem', 'documento'].includes(m.tipo)) return guardarMidiaDoContato(contaId, conv, mensagemId, anexo, { doCelular, transcrever: false });
  const { sha256, caminho } = await gravarArquivo(contaId, m.buf, m.ext);
  const md = await linha(`INSERT INTO wa_midias (conversa_id, tipo, mime, nome, tamanho, sha256, caminho, voz, criado_por) VALUES ($1,$2,$3,$4,$5,$6,$7,false,NULL) RETURNING id`,
    [conv.id, m.tipo, m.mime, m.nome, m.buf.length, sha256, caminho]);
  await query('UPDATE wa_mensagens SET midia_id = $2 WHERE id = $1', [mensagemId, md.id]);
  if (!doCelular && hoje.n < LIMITE_DRIVE_DIA && (card || !pessoal)) {
    await registrarDocumentoRecebido({ fonte: 'midia', fonteId: md.id, cardId: card?.id ?? null, clienteId: conv.cliente_id ?? card?.cliente_id ?? null, conversaId: conv.id, nome: m.nome, mime: m.mime,
      tamanho: m.buf.length, legenda: anexo.legenda || (legenda && !/^\(mensagem sem texto/.test(legenda) ? legenda : null), numeroPessoal: pessoal });
  }
  return md;
}

// Equipe manda mídia (áudio, imagem, vídeo, documento) já conferida por src/wa-midia.js. A legenda vai assinada; o áudio
// não tem legenda. Grava a mídia, a mensagem (texto = legenda ou o tipo) e depois de enviar faz o mesmo que o texto.
const ROTULO_MIDIA = { audio: '[áudio]', imagem: '[imagem]', video: '[vídeo]', documento: '[documento]' };
export async function respostaMidiaDaEquipe(contaId, conversaId, midia, usuarioId) {
  const conv = await linha('SELECT * FROM wa_conversas WHERE id = $1', [conversaId]);
  if (!conv) return null;
  await exigirPessoaDoNumero(conv, usuarioId);
  const legenda = midia.tipo !== 'audio' && midia.legenda ? await assinar(midia.legenda, usuarioId, conv.numero_id) : null;
  const { sha256, caminho } = await gravarArquivo(contaId, midia.buf, midia.ext);
  const md = await linha(`INSERT INTO wa_midias (conversa_id, tipo, mime, nome, tamanho, sha256, caminho, voz, criado_por)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING id, tipo, mime, nome, tamanho, voz`,
  [conv.id, midia.tipo, midia.mime, midia.nome, midia.buf.length, sha256, caminho, !!midia.voz, usuarioId]);
  const m = await linha(`INSERT INTO wa_mensagens (conversa_id, direcao, autor, usuario_id, texto, midia_id) VALUES ($1, 'saida', 'equipe', $2, $3, $4) RETURNING *`,
    [conv.id, usuarioId, legenda || (midia.tipo === 'documento' ? `${ROTULO_MIDIA.documento} ${midia.nome}` : ROTULO_MIDIA[midia.tipo]), md.id]);
  try {
    const r = await enviarMidia(contaId, conv.jid, { ...midia, legenda }, { numeroId: conv.numero_id ?? null });
    if (r.wa_id && await gravarWaId(m.id, r.wa_id, r.chave)) m.wa_id = r.wa_id;
  } catch (e) {
    await query('UPDATE wa_mensagens SET erro = $2 WHERE id = $1', [m.id, e.message]);
    m.erro = e.message;
  }
  if (!m.erro) {
    await query('UPDATE wa_conversas SET ultima_saida_em = now() WHERE id = $1', [conv.id]);
    await depoisDaEquipeResponder(conv, usuarioId);
  }
  return { ...m, midia: md };
}

async function depoisDaEquipeResponder(conv, usuarioId) {
  const { pausa_horas: horas } = await lerConfig();
  // quem responde uma conversa sem responsável fica com ela
  await query(`UPDATE wa_conversas SET aguardando_equipe_desde = NULL, com_assistente = false, pausado_ate = now() + make_interval(hours => $2),
    responsavel_desde = CASE WHEN responsavel_id IS NULL AND $3::int IS NOT NULL THEN now() ELSE responsavel_desde END,
    responsavel_id = COALESCE(responsavel_id, $3::int) WHERE id = $1`, [conv.id, horas, usuarioId]);
  if (conv.lead_id) await query(`UPDATE leads SET ultima_resposta_em = now(), situacao = CASE WHEN situacao = 'novo' THEN 'em_atendimento' ELSE situacao END WHERE id = $1`, [conv.lead_id]);
}

export async function respostaDaEquipe(contaId, conversaId, texto, usuarioId) {
  const conv = await linha('SELECT * FROM wa_conversas WHERE id = $1', [conversaId]);
  if (!conv) return null;
  await exigirPessoaDoNumero(conv, usuarioId);
  const assinado = await assinar(texto, usuarioId, conv.numero_id);
  const m = await responder(contaId, conv, assinado, { autor: 'equipe', usuarioId });
  if (!m.erro) {
    const { pausa_horas: horas } = await lerConfig();
    // quem responde uma conversa sem responsável fica com ela
    await query(`UPDATE wa_conversas SET aguardando_equipe_desde = NULL, com_assistente = false, pausado_ate = now() + make_interval(hours => $2),
      responsavel_desde = CASE WHEN responsavel_id IS NULL AND $3::int IS NOT NULL THEN now() ELSE responsavel_desde END,
      responsavel_id = COALESCE(responsavel_id, $3::int) WHERE id = $1`, [conv.id, horas, usuarioId]);
    if (conv.lead_id) await query(`UPDATE leads SET ultima_resposta_em = now(), situacao = CASE WHEN situacao = 'novo' THEN 'em_atendimento' ELSE situacao END WHERE id = $1`, [conv.lead_id]);
  }
  return m;
}

// Conversa do cliente NA ORGANIZAÇÃO (para o escritório mandar o resumo por iniciativa própria): mesmo que ele só tenha escrito
// para outro número, o que parte do escritório sai pelo principal.
export async function conversaDoCliente(cliente) {
  const jid = jidDoTelefone(cliente.telefone);
  if (!jid) return null;
  const ligar = (await acharCliente(jid.split('@')[0]))?.id === cliente.id ? cliente.id : null; // telefone dividido: não liga
  return comLixeira(async () => voltarParaEscrever(await linha(`INSERT INTO wa_conversas (jid, numero, nome, cliente_id, numero_id) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (conta_id, jid, numero_id) DO UPDATE SET cliente_id = COALESCE(wa_conversas.cliente_id, EXCLUDED.cliente_id)
    RETURNING *`, [jid, jid.split('@')[0], cliente.nome, ligar, await garantirPrincipal()])));
}

// a fila de lembretes (src/secretaria.js) envia por aqui, sempre pela Organização: a mensagem aparece na conversa do cliente nela
definirEnvio(async (contaId, item) => {
  if (!(await statusWhatsapp(contaId)).conectado) return { erro: 'WhatsApp desconectado', desconectado: true };
  // só liga a conversa ao cliente se o telefone não for de outro cliente também (o mesmo cuidado do receber)
  const ligar = item.cliente_id && (await acharCliente(item.jid.split('@')[0]))?.id === item.cliente_id ? item.cliente_id : null;
  const conv = await comLixeira(async () => voltarParaEscrever(await linha(`INSERT INTO wa_conversas (jid, numero, cliente_id, numero_id) VALUES ($1, $2, $3, $4)
    ON CONFLICT (conta_id, jid, numero_id) DO UPDATE SET cliente_id = COALESCE(wa_conversas.cliente_id, EXCLUDED.cliente_id) RETURNING *`,
  [item.jid, item.jid.split('@')[0], ligar, await garantirPrincipal()])));
  // aviso de processo é "modelo": a caixa de entrada mascara para quem não lê resumo de processo
  const m = await responder(contaId, conv, item.texto, { autor: item.tipo === 'atualizacao' ? 'modelo' : 'sistema' });
  return { mensagem_id: m.id, erro: avisoDeFalha(m.erro) || null, incerto: envioIncerto(m.erro) };
});
