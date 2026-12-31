// Rotas dos agentes de IA e do Jusratio (E11 do plano).
//   /api/agentes                  lista · criar (advogado)         /api/agentes/opcoes   o que a tela de criação oferece
//   /api/agentes/:id              ver · editar (advogado; conteúdo novo = versão nova) · /versoes · /execucoes
//   /api/agentes/:id/testar       roda a versão atual como TESTE (advogado; gasta crédito do Claude)
//   /api/agentes/:id/rodar        roda de verdade (jurídico; o agente precisa estar ligado)
//   /api/agentes/limite           limite de gasto por dia da análise de conversas (só o dono muda)
//   /api/jusratio                 configuração (a chave nunca volta; só o responsável muda) · /testar
// A IA só gera RASCUNHO: aprovar e protocolar continuam sendo da E08 (advogado inscrito).
import { linha, linhas } from './db.js';
import { falha, inteiro, texto } from './http.js';
import { exigirAdvogado, exigirDono, exigirJuridico } from './auth.js';
import { registrarAuditoria } from './auditoria.js';
import { ACOES_ATENDIMENTO, MODELOS_ATENDIMENTO, MODULOS_PECA, TAREFAS_ANALISE, TIPOS, agenteApresentado, criarAgente, editarAgente, executarAgente,
  execucoesDoAgente, listarAgentes, lerAgente, nomesDoContexto, versoesDoAgente } from './agentes.js';
import { ESFORCOS } from './ia.js';
import { PROVEDORES_AGENTE, listarProvedores, salvarProvedor, testarProvedor } from './ia-provedores.js';
import { limiteDoDia, salvarLimite } from './ia-gastos.js';
import { apresentarConfigJusratio, lerConfigJusratio, salvarConfigJusratio, testarJusratio } from './jusratio.js';

async function entradaDoCorpo(corpo) {
  const processoId = inteiro(corpo.processo_id, { campo: 'o processo' });
  const clienteId = inteiro(corpo.cliente_id, { campo: 'o cliente' });
  if (processoId && !(await linha('SELECT 1 FROM processos WHERE id = $1', [processoId]))) falha(404, 'Processo não encontrado.');
  if (clienteId && !(await linha('SELECT 1 FROM clientes WHERE id = $1', [clienteId]))) falha(404, 'Cliente não encontrado.');
  return {
    texto: texto(corpo.texto, { campo: 'o texto', max: 30000 }) || '',
    tese: texto(corpo.tese, { campo: 'a tese', max: 600 }) || '',
    titulo: texto(corpo.titulo, { campo: 'o título', max: 200 }) || '',
    telefone: texto(corpo.telefone, { campo: 'o telefone', max: 30 }) || '',
    processo_id: processoId, cliente_id: clienteId,
    nomes: await nomesDoContexto({ cliente_id: clienteId, processo_id: processoId }),
  };
}

export async function rotasAgentes(req, caminho, corpo, u) {
  const m = req.method;
  let r;

  if (caminho === '/api/jusratio' && m === 'GET') {
    exigirAdvogado(u);
    return [200, { config: apresentarConfigJusratio(await lerConfigJusratio()) }];
  }
  if (caminho === '/api/jusratio' && m === 'PUT') {
    exigirDono(u);
    const antes = await lerConfigJusratio();
    await salvarConfigJusratio(u.conta_id, corpo);
    const depois = await lerConfigJusratio();
    await registrarAuditoria({ usuario: u, acao: 'jusratio.configurar', entidade: 'jusratio', req,
      antes: { ativo: !!antes.ativo, teto: antes.teto_por_peca }, depois: { ativo: !!depois.ativo, teto: depois.teto_por_peca, chave_trocada: antes.token_cifrado !== depois.token_cifrado } });
    return [200, { config: apresentarConfigJusratio(depois) }];
  }
  if (caminho === '/api/jusratio/testar' && m === 'POST') {
    exigirDono(u);
    try { return [200, { ok: true, ...(await testarJusratio(u.conta_id)) }]; } catch (e) { return [200, { ok: false, mensagem: e.status ? e.message : String(e.message || 'Falha ao falar com o Jusratio.').slice(0, 200) }]; }
  }

  if (!caminho.startsWith('/api/agentes')) return null;

  if (caminho === '/api/agentes' && m === 'GET') {
    exigirJuridico(u);
    return [200, { agentes: await listarAgentes({ arquivados: new URL(req.url, 'http://x').searchParams.get('arquivados') === '1' }) }];
  }
  if (caminho === '/api/agentes' && m === 'POST') {
    exigirAdvogado(u);
    return [201, { agente: await criarAgente(u, corpo, req) }];
  }
  if (caminho === '/api/agentes/opcoes' && m === 'GET') {
    exigirJuridico(u);
    return [200, {
      tipos: TIPOS, modulos: MODULOS_PECA, provedores: await listarProvedores(), esforcos: ESFORCOS, acoes: ACOES_ATENDIMENTO, tarefas: TAREFAS_ANALISE, modelos_atendimento: MODELOS_ATENDIMENTO,
      modelos_peca: await linhas('SELECT id, nome, tipo FROM pecas_modelos ORDER BY nome LIMIT 200'),
      numeros: await linhas(`SELECT id, nome, funcao FROM wa_numeros WHERE funcao <> 'pessoal' ORDER BY nome`),
      jusratio: apresentarConfigJusratio(await lerConfigJusratio()),
    }];
  }

  if (caminho === '/api/agentes/limite' && m === 'GET') { exigirJuridico(u); return [200, { limite: await limiteDoDia() }]; }
  if (caminho === '/api/agentes/limite' && m === 'PUT') { exigirDono(u); return [200, { limite: await salvarLimite(u, corpo.teto_dia_usd, req) }]; }

  if (caminho === '/api/agentes/provedores' && m === 'GET') { exigirJuridico(u); return [200, { provedores: await listarProvedores() }]; }
  if ((r = caminho.match(/^\/api\/agentes\/provedores\/([a-z]+)(\/testar)?$/))) {
    if (!PROVEDORES_AGENTE[r[1]]) falha(404, 'Provedor de IA desconhecido.');
    if (!r[2] && m === 'PUT') { exigirDono(u); return [200, { provedor: await salvarProvedor(u, r[1], corpo, req) }]; }
    if (r[2] && m === 'POST') { exigirDono(u); return [200, await testarProvedor(r[1])]; }
  }

  if ((r = caminho.match(/^\/api\/agentes\/(\d+)(?:\/(versoes|execucoes|testar|rodar))?$/))) {
    const id = Number(r[1]);
    const sub = r[2];
    if (!sub && m === 'GET') { exigirJuridico(u); return [200, { agente: await agenteApresentado(id) }]; }
    if (!sub && m === 'PATCH') { exigirAdvogado(u); return [200, { agente: await editarAgente(u, id, corpo, req) }]; }
    if (sub === 'versoes' && m === 'GET') { exigirJuridico(u); await lerAgente(id); return [200, { versoes: await versoesDoAgente(id) }]; }
    if (sub === 'execucoes' && m === 'GET') { exigirJuridico(u); await lerAgente(id); return [200, { execucoes: await execucoesDoAgente(id) }]; }
    if (sub === 'testar' && m === 'POST') {
      exigirAdvogado(u);
      return [200, await executarAgente(id, await entradaDoCorpo(corpo), { origem: 'teste', usuario: u, contaId: u.conta_id })];
    }
    if (sub === 'rodar' && m === 'POST') {
      exigirJuridico(u);
      return [200, await executarAgente(id, await entradaDoCorpo(corpo), { origem: 'manual', usuario: u, contaId: u.conta_id })];
    }
  }
  return null;
}
