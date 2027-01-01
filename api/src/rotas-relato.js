// Rotas do relato do caso (WhatsApp, etapa 9). A regra está em src/relato.js e src/relato-analise.js.
//   GET   /api/cards/:id/relato                   rascunho (de quem abre a conversa), aprovado, análise em andamento e versões
//   POST  /api/cards/:id/relato/previa            o que a IA vai ler, o que fica de fora e quanto custa (não chama IA)
//   POST  /api/cards/:id/relato/analisar          pede a análise (dono, advogado, assistente) · /cancelar
//   POST  /api/cards/:id/relato/fatos · PATCH .../fatos/:fato   acrescentar · corrigir, apagar e desfazer ({ apagado })
//   PATCH /api/cards/:id/relato                   o que falta, documentos marcados e apontamentos
//   POST  /api/cards/:id/relato/aprovar · /descartar · /editar (o aprovado vira versão nova)
//   GET   /api/cards/:id/relato/versoes/:relato   uma versão
//   POST  /api/cards/:id/relato/peticao/previa    quanto custa usar o relato aprovado na petição (não chama IA)
//   POST  /api/cards/:id/relato/peticao           pede o rascunho da peça, em segundo plano · /peticao/cancelar
import { falha } from './http.js';
import { ehAdvogado } from './auth.js';
import { buscarCard } from './rotas-fluxos.js';
import { conversaDoCartao } from './rotas-crm.js';
import { acrescentarFato, aprovar, descartar, editarAprovado, lerRelato, lerVersao, mudarFato, mudarRascunho } from './relato.js';
import { cancelar, pedir, previa } from './relato-analise.js';
import * as peticao from './relato-peticao.js';

export async function rotasRelato(req, caminho, corpo, u) {
  const r = /^\/api\/cards\/(\d+)\/relato(?:\/(previa|analisar|cancelar|fatos|aprovar|descartar|editar|versoes|peticao)(?:\/([a-z0-9]{1,20}))?)?$/.exec(caminho);
  if (!r) return null;
  const [, id, acao, item] = r;
  const m = req.method;
  const card = await buscarCard(Number(id), u);
  // quem não pode abrir a conversa segue vendo o relato aprovado, sem saber que ela existe
  const conversa = async () => { try { return await conversaDoCartao(card, u); } catch (e) { if ([403, 404].includes(e.status)) return null; throw e; } };
  const exigirConversa = async () => (await conversaDoCartao(card, u)) || falha(404, 'Conversa não encontrada.');
  const tela = async () => [200, { ...await lerRelato(card, await conversa(), u), peticao: await peticao.peticaoParaTela(card, u), pode_usar_na_peticao: peticao.podeUsar(u) && !card.arquivado }];

  if (!acao && m === 'GET') return tela();
  if (acao === 'versoes' && item && m === 'GET') return [200, { relato: await lerVersao(card, Number(item) || 0, u) }];
  if (acao === 'previa' && m === 'POST') {
    const conv = await exigirConversa();
    if (!ehAdvogado(u)) falha(403, 'Só dono, advogado e assistente jurídico pedem a análise.');
    return [200, await previa(conv, u, { agenteId: Number(corpo.agente_id) || null, desmarcados: Array.isArray(corpo.desmarcados) ? corpo.desmarcados : [], transcrever: corpo.transcrever === true })];
  }
  if (acao === 'analisar' && m === 'POST') { await pedir(card, await exigirConversa(), u, corpo, req); return tela(); }
  if (acao === 'cancelar' && m === 'POST') { await cancelar(card.id, await exigirConversa(), u, req); return tela(); }
  // o relato aprovado é do cartão: quem o usa na petição não precisa alcançar a conversa
  if (acao === 'peticao' && m === 'POST') {
    if (item === 'previa') return [200, await peticao.previa(card, u, corpo)];
    if (item === 'cancelar') { await peticao.cancelar(card, u, req); return tela(); }
    if (!item) { await peticao.pedir(card, u, corpo, req); return tela(); }
    return null;
  }
  if (!acao && m === 'PATCH') { await mudarRascunho(card, u, corpo); return tela(); }
  if (acao === 'fatos' && !item && m === 'POST') { await acrescentarFato(card, u, corpo); return tela(); }
  if (acao === 'fatos' && item && m === 'PATCH') { await mudarFato(card, u, item, corpo); return tela(); }
  if (acao === 'aprovar' && m === 'POST') { await aprovar(card, u, corpo, req); return tela(); }
  if (acao === 'descartar' && m === 'POST') { await descartar(card, u, corpo, req); return tela(); }
  if (acao === 'editar' && m === 'POST') { await editarAprovado(card, u, req); return tela(); }
  return null;
}
