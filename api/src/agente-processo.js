// Agente "Como está meu processo?" (número de pós-venda, E11 do plano).
//   • identifica o cliente pelo telefone; sem cadastro (ou com dois iguais) → equipe;
//   • a IA só CLASSIFICA o que o cliente quer (andamento, dúvida jurídica, reclamação); a resposta de andamento é
//     montada com os fatos já guardados (movimentações e publicações, src/resumo.js) e só passa se a conferência de
//     números e de promessa de resultado (respostaConfiavel, em src/ia.js) aprovar;
//   • não promete resultado, não fala de prazo interno nem de estratégia; processo em segredo de justiça, consulta não
//     liberada, dúvida jurídica ou reclamação → uma pessoa responde (acao "equipe");
//   • só roda quando o agente está LIGADO, depois do teste no simulador (a tela Agentes de IA tem o teste).
import { lerConfig, processosConsultaveis } from './secretaria.js';
import { resumoParaCliente, RODAPE } from './resumo.js';
import { chamarModelo } from './ia-provedores.js';
import { ocultar, novoMapa, resumoDoMapa } from './sigilo.js';
import { acharCliente } from './atendimento.js';
import { linha } from './db.js';

const primeiroNome = (n) => String(n || '').trim().split(/\s+/)[0] || '';
const INTENCOES = ['andamento', 'duvida_juridica', 'reclamacao', 'outro'];
const SISTEMA = [
  'Você classifica a mensagem de um cliente de escritório de advocacia que escreve pelo WhatsApp.',
  'Responda SÓ com um JSON: {"intencao": "andamento" | "duvida_juridica" | "reclamacao" | "outro"}.',
  '"andamento": quer saber como está, as novidades ou o status do processo dele.',
  '"duvida_juridica": pergunta sobre direitos, chances, prazos, o que fazer, valores a receber ou estratégia.',
  '"reclamacao": reclama, está insatisfeito, ameaça ou pede para falar com alguém.',
  '"outro": qualquer outra coisa.',
].join('\n');

export const MSG_EQUIPE = {
  sem_cadastro: 'Não consegui identificar o seu cadastro por este número. Avisei a equipe, que vai responder por aqui.',
  sem_consulta: 'A consulta do andamento por aqui não está liberada para o seu cadastro. Avisei a equipe, que vai responder por aqui.',
  duvida: 'Essa é uma pergunta que um advogado do escritório precisa responder. Já avisei a equipe, que vai falar com você por aqui.',
  reclamacao: 'Sinto muito por isso. Avisei a equipe, que vai falar com você por aqui o quanto antes.',
  sigilo: 'Por segurança, um advogado do escritório vai falar com você sobre este processo.',
};

const equipe = (motivo, texto, detalhes = {}) => ({ saidaTipo: 'resposta', texto, resultado: { resposta: texto, acao: 'equipe', motivo }, detalhes });

export async function responderComoEstaMeuProcesso({ config, entrada, ia, fetchFn }) {
  const cliente = await acharCliente(entrada.telefone);
  if (!cliente) return equipe('sem_cadastro', MSG_EQUIPE.sem_cadastro);
  const dados = await linha('SELECT id, nome FROM clientes WHERE id = $1', [cliente.id]);
  const mapa = novoMapa();
  const msg = ocultar(String(entrada.texto || '').slice(0, 1500), mapa, { nomes: [dados.nome] });
  const r = await chamarModelo(ia, { sistema: SISTEMA, usuario: msg, modelo: config.modelo_ia, esforco: 'low', maxTokens: 600 }, fetchFn);
  if (r.recusou) return equipe('recusa_da_ia', MSG_EQUIPE.duvida);
  let intencao = 'outro';
  try { const j = JSON.parse(r.texto.slice(r.texto.indexOf('{'), r.texto.lastIndexOf('}') + 1)); if (INTENCOES.includes(j.intencao)) intencao = j.intencao; } catch { /* fora do formato: equipe */ }
  const detalhes = { marcadores: resumoDoMapa(mapa), intencao, uso: r.uso };
  if (intencao === 'reclamacao') return equipe('reclamacao', MSG_EQUIPE.reclamacao, detalhes);
  if (intencao !== 'andamento') return equipe('duvida_juridica', MSG_EQUIPE.duvida, detalhes);

  const consultaveis = await processosConsultaveis(cliente.id, await lerConfig());
  if (!consultaveis.length) return equipe('sem_consulta', MSG_EQUIPE.sem_consulta, detalhes);
  const partes = []; let sigilo = false;
  for (const p of consultaveis) {
    const res = await resumoParaCliente(p.id, { primeiroNome: primeiroNome(dados.nome), fetchFn });
    if (!res) continue;
    partes.push(res.texto); if (res.sigilo) sigilo = true;
  }
  if (sigilo || !partes.length) return equipe('sigilo', MSG_EQUIPE.sigilo, detalhes);
  const texto = `${partes.join('\n\n')}\n\n${RODAPE}`;
  return { saidaTipo: 'resposta', texto, resultado: { resposta: texto, acao: 'resposta', motivo: null }, detalhes };
}
