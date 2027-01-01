// Rotas da conferência de publicações (E07): fontes cadastradas, envios recebidos, números da conferência, decisão de
// uma pessoa sobre "possível repetida" e a configuração da Controladoria.
import { linha, linhas, query, transacao } from './db.js';
import { falha, texto, inteiro, booleano, data } from './http.js';
import { exigirJuridico, exigirAdvogado } from './auth.js';
import { registrarAuditoria } from './auditoria.js';
import { hoje as hojeLocal, somarDias } from './datas.js';
import { FUSO_BRASILIA } from './fusos.js';
import { chaveDe } from './fluxos.js';
import { origemPublica } from './rotas-conexoes.js';
import { fasesDe } from './rotas-fluxos.js';
import { hashDoToken, novoToken, processarRecebida, juntar, separar, confirmarData } from './publicacoes.js';
import { CAMPOS_DO_MAPA } from './publicacoes-regras.js';
import { conferencia, datasAConferir, lerConfig } from './controladoria.js';
import { consultarAgora, consultandoDjen, estadoDjen, DIAS_PRIMEIRA_OAB } from './intimacoes.js';
import { disponibilizacaoDe } from './publicacoes-fila.js';
import { lerAjustes } from './ajustes.js';

const exigirDono = (u) => { if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório muda isto.'); };

function lerMapa(v) {
  if (v === undefined) return undefined;
  if (!v || typeof v !== 'object' || Array.isArray(v)) falha(400, 'mapa precisa ser um objeto.');
  const mapa = {};
  for (const [k, caminho] of Object.entries(v)) {
    if (!CAMPOS_DO_MAPA.includes(k)) falha(400, `Campo desconhecido no mapa: ${k.slice(0, 40)}.`);
    const c = texto(caminho, { campo: k, max: 200 });
    if (c) mapa[k] = c;
  }
  return mapa;
}

async function novoEndereco(req, u, fonteId) {
  const token = novoToken();
  await query(`INSERT INTO publicacao_entradas (token_hash, conta_id, fonte_id) VALUES ($1, $2, $3)
    ON CONFLICT (conta_id, fonte_id) DO UPDATE SET token_hash = EXCLUDED.token_hash`, [hashDoToken(token), u.conta_id, fonteId]);
  return `${origemPublica(req)}/api/entrada/publicacoes/${token}`;
}

export async function rotasPublicacoes(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;
  const decisao = caminho.match(/^\/api\/intimacoes\/(\d+)\/(juntar|separar|nao-repetida|data-conferida)$/);
  if (!decisao && !/^\/api\/(publicacoes|controladoria)(\/|$)/.test(caminho)) return null;
  exigirJuridico(u);

  if (decisao && m === 'POST') {
    exigirAdvogado(u);
    const id = Number(decisao[1]);
    if (!(await linha('SELECT 1 FROM intimacoes WHERE id = $1', [id]))) falha(404, 'Publicação não encontrada.');
    let resposta;
    if (decisao[2] === 'juntar') {
      const outra = inteiro(corpo.com, { campo: 'com', obrigatorio: true });
      if (!(await linha('SELECT 1 FROM intimacoes WHERE id = $1', [outra]))) falha(404, 'Publicação não encontrada.');
      resposta = await juntar(id, outra, u.id);
    } else if (decisao[2] === 'separar') resposta = await separar(id);
    else if (decisao[2] === 'data-conferida') {
      // a tela pode informar o dia da publicação (o que aparece no site do tribunal), em vez do da disponibilização
      let dia = data(corpo.data, { campo: 'data' });
      const publicacao = data(corpo.publicacao, { campo: 'publicação' });
      if (publicacao) {
        dia = disponibilizacaoDe(publicacao, (await lerAjustes()).feriados);
        if (!dia) falha(400, 'Nesse dia não há publicação: o tribunal não tem expediente. Confira a data.');
      }
      resposta = await confirmarData(id, dia, u.id);
    }
    else if (booleano(corpo.desfazer, false)) { // "Desfazer" do "não é repetida": volta a marca, para a mesma publicação
      const com = inteiro(corpo.com, { campo: 'com', obrigatorio: true });
      if (com === id || !(await linha(`SELECT 1 FROM intimacoes a JOIN intimacoes b ON b.numero_limpo = a.numero_limpo
          WHERE a.id = $1 AND b.id = $2 AND a.juntada_por IS NULL`, [id, com]))) falha(409, 'Não dá para marcar estas duas como possível repetida.');
      await query('UPDATE intimacoes SET possivel_repetida_de = $2 WHERE id = $1', [id, com]);
      resposta = { id, repetida: true };
    } else {
      await query('UPDATE intimacoes SET possivel_repetida_de = NULL WHERE id = $1 AND juntada_por IS NULL', [id]);
      resposta = { id, repetida: false };
    }
    await registrarAuditoria({ usuario: u, acao: `publicacao.${decisao[2]}`, entidade: 'intimacao', entidadeId: id, depois: resposta, req });
    return [200, resposta];
  }

  // A faixa do Monitoramento: o DJEN está mesmo sendo consultado? Para cada OAB vigiada, o período já coberto
  // (de/até). Dia fora dele aparece como "não consultado", nunca como "sem publicação".
  if (caminho === '/api/publicacoes/vigilancia' && m === 'GET') {
    exigirJuridico(u);
    const oabs = await linhas(`SELECT o.id, o.numero, o.uf, o.consultado_em, o.ultimo_erro, o.ultima_data,
        coalesce((SELECT min(c.criado_em) FROM consultas_publicacao c WHERE c.tipo = 'oab' AND c.alvo_id = o.id AND c.ok), o.criado_em) AS primeira
      FROM oabs_monitoradas o WHERE o.ativo ORDER BY o.uf, o.numero`);
    return [200, { vigilancia: {
      automatica: process.env.MONITOR !== '0',
      oabs: oabs.map((o) => ({ id: o.id, numero: o.numero, uf: o.uf, consultado_em: o.consultado_em, erro: o.ultimo_erro,
        // a 1ª consulta volta DIAS_PRIMEIRA_OAB dias; o cursor (ultima_data) só avança até onde veio sem buraco
        desde: o.ultima_data ? somarDias(hojeLocal(new Date(o.primeira)), -DIAS_PRIMEIRA_OAB) : null,
        ate: o.ultima_data ? String(o.ultima_data).slice(0, 10) : null })),
    } }];
  }

  if (caminho === '/api/publicacoes/fontes' && m === 'GET') {
    return [200, { fontes: await linhas(`SELECT f.id, f.nome, f.chave, f.mapa, f.ativa, f.criado_em,
        (SELECT max(r.recebido_em) FROM publicacoes_recebidas r WHERE r.fonte_id = f.id) AS ultimo_envio,
        (SELECT count(*)::int FROM publicacoes_recebidas r WHERE r.fonte_id = f.id AND r.situacao IN ('pendente', 'com_falhas')) AS com_falhas
      FROM fontes_publicacao f ORDER BY f.id`) }];
  }
  if (caminho === '/api/publicacoes/fontes' && m === 'POST') {
    exigirDono(u);
    const nome = texto(corpo.nome, { campo: 'nome', max: 60, obrigatorio: true });
    const chave = chaveDe(nome).slice(0, 40);
    if (!chave || chave === 'djen') falha(400, 'Escolha outro nome para a fonte.');
    if (await linha('SELECT 1 FROM fontes_publicacao WHERE chave = $1', [chave])) falha(409, 'Já existe uma fonte com este nome.');
    const resposta = await transacao(async () => {
      const f = await linha('INSERT INTO fontes_publicacao (nome, chave, mapa) VALUES ($1, $2, $3) RETURNING id, nome, chave',
        [nome, chave, JSON.stringify(lerMapa(corpo.mapa) || {})]);
      return { fonte: f, endereco: await novoEndereco(req, u, f.id) };
    });
    await registrarAuditoria({ usuario: u, acao: 'publicacao.fonte_criar', entidade: 'fonte_publicacao', entidadeId: resposta.fonte.id, depois: { nome }, req });
    return [201, resposta];
  }
  if ((r = caminho.match(/^\/api\/publicacoes\/fontes\/(\d+)(\/endereco)?$/))) {
    exigirDono(u);
    const id = Number(r[1]);
    if (!(await linha('SELECT 1 FROM fontes_publicacao WHERE id = $1', [id]))) falha(404, 'Fonte não encontrada.');
    if (r[2] && m === 'POST') { // endereço novo (o antigo para de funcionar)
      const endereco = await novoEndereco(req, u, id);
      await registrarAuditoria({ usuario: u, acao: 'publicacao.fonte_endereco', entidade: 'fonte_publicacao', entidadeId: id, req });
      return [200, { endereco }];
    }
    if (!r[2] && m === 'PATCH') {
      const mapa = lerMapa(corpo.mapa);
      await query('UPDATE fontes_publicacao SET ativa = coalesce($2, ativa), mapa = coalesce($3::jsonb, mapa) WHERE id = $1',
        [id, booleano(corpo.ativa), mapa ? JSON.stringify(mapa) : null]);
      await registrarAuditoria({ usuario: u, acao: 'publicacao.fonte_editar', entidade: 'fonte_publicacao', entidadeId: id, req });
      return [200, { id }];
    }
  }

  // envios recebidos que não deram para ler: o conteúdo traz nomes de partes, só advogado
  if (caminho === '/api/publicacoes/recebidas' && m === 'GET') {
    exigirAdvogado(u);
    return [200, { recebidas: await linhas(`SELECT r.id, f.nome AS fonte, r.recebido_em, r.situacao, r.itens, r.problemas, left(r.corpo, 4000) AS corpo
      FROM publicacoes_recebidas r JOIN fontes_publicacao f ON f.id = r.fonte_id
      WHERE r.situacao IN ('pendente', 'com_falhas') ORDER BY r.id DESC LIMIT 100`) }];
  }
  if ((r = caminho.match(/^\/api\/publicacoes\/recebidas\/(\d+)\/(reprocessar|resolver)$/)) && m === 'POST') {
    exigirAdvogado(u);
    const id = Number(r[1]);
    const envio = await linha(`SELECT corpo = '' AS sem_conteudo FROM publicacoes_recebidas WHERE id = $1`, [id]);
    if (!envio) falha(404, 'Envio não encontrado.');
    if (r[2] === 'reprocessar' && envio.sem_conteudo) falha(409, 'O conteúdo deste envio não foi guardado: não há o que ler de novo.');
    let resposta;
    if (r[2] === 'reprocessar') {
      const x = await processarRecebida(u.conta_id, id);
      resposta = { id, novas: x?.chegaram.length || 0, problemas: x?.problemas || [] };
    } else {
      await query(`UPDATE publicacoes_recebidas SET situacao = 'resolvida' WHERE id = $1`, [id]);
      resposta = { id, resolvida: true };
    }
    await registrarAuditoria({ usuario: u, acao: `publicacao.envio_${r[2]}`, entidade: 'publicacao_recebida', entidadeId: id, req });
    return [200, resposta];
  }

  if (caminho === '/api/publicacoes/conferencia' && m === 'GET') {
    exigirAdvogado(u);
    const ate = data(params.get('ate'), { campo: 'até' }) ?? hojeLocal(new Date(), FUSO_BRASILIA);
    const de = data(params.get('de'), { campo: 'desde' }) ?? somarDias(ate, -180);
    return [200, { de, ate, fontes: await conferencia({ de, ate }), datas_a_conferir: await datasAConferir() }];
  }

  if (caminho === '/api/publicacoes/consultar-agora' && m === 'POST') {
    exigirAdvogado(u);
    const alvos = await linhas(`
      SELECT 'oab' AS tipo, id, 'OAB ' || numero || '/' || uf AS rotulo, coalesce(consultado_em > now() - interval '5 minutes', false) AS recente FROM oabs_monitoradas WHERE ativo
      UNION ALL
      SELECT 'termo', id, 'Nome monitorado', coalesce(consultado_em > now() - interval '5 minutes', false) FROM termos_monitorados WHERE ativo`);
    const resposta = consultarAgora(u.conta_id, alvos);
    await registrarAuditoria({ usuario: u, acao: 'publicacao.consultar_agora', entidade: 'consulta_publicacao', depois: resposta, req });
    return [202, resposta];
  }

  // Relatório das Consultas: como foi a última consulta de cada OAB e nome, o último envio de cada fonte e o histórico
  if (caminho === '/api/publicacoes/relatorio' && m === 'GET') {
    exigirAdvogado(u);
    const oabs = await linhas(`SELECT id, numero, uf, consultado_em, ultimo_erro, proxima_consulta FROM oabs_monitoradas WHERE ativo ORDER BY uf, numero`);
    const termos = await linhas(`SELECT id, termo, consultado_em, ultimo_erro, proxima_consulta FROM termos_monitorados WHERE ativo ORDER BY termo`);
    const processos = await linha(`SELECT count(*) FILTER (WHERE monitorar)::int AS monitorados, max(djen_consultado_em) AS ultima_consulta,
        count(*) FILTER (WHERE monitorar AND djen_erro IS NOT NULL)::int AS com_erro FROM processos WHERE arquivado_em IS NULL`);
    const fontes = await linhas(`SELECT f.id, f.nome, f.ativa,
        (SELECT max(r.recebido_em) FROM publicacoes_recebidas r WHERE r.fonte_id = f.id) AS ultimo_envio,
        (SELECT count(*)::int FROM publicacoes_recebidas r WHERE r.fonte_id = f.id AND r.situacao IN ('pendente', 'com_falhas')) AS com_falhas
      FROM fontes_publicacao f ORDER BY f.id`);
    const soErros = booleano(params.get('erros'), false);
    const historico = await linhas(`SELECT c.id, c.tipo, coalesce('Nome: ' || t.termo, c.rotulo) AS rotulo, c.manual, c.ok, c.novas, c.erro, c.criado_em
      FROM consultas_publicacao c LEFT JOIN termos_monitorados t ON c.tipo = 'termo' AND t.id = c.alvo_id
      ${soErros ? 'WHERE NOT c.ok OR c.erro IS NOT NULL' : ''} ORDER BY c.id DESC LIMIT 200`);
    const chaveAtiva = (tipo) => (x) => ({ ...x, consultando: consultandoDjen(`${tipo}:${u.conta_id}:${x.id}`) });
    return [200, { rotina: { ...estadoDjen(), ligada: process.env.MONITOR !== '0' }, oabs: oabs.map(chaveAtiva('oab')),
      termos: termos.map(chaveAtiva('termo')), processos, fontes, historico }];
  }

  if (caminho === '/api/controladoria' && m === 'GET') {
    return [200, { config: (await lerConfig()) || { fluxo_id: null, fase_id: null, criar_processo: true, usar_ia: false } }];
  }
  if (caminho === '/api/controladoria' && m === 'PUT') {
    exigirDono(u);
    const atual = await lerConfig();
    const fluxoId = corpo.fluxo_id === null ? null : inteiro(corpo.fluxo_id, { campo: 'quadro' }) ?? atual?.fluxo_id ?? null;
    let faseId = null;
    if (fluxoId) {
      if (!(await linha('SELECT 1 FROM fluxos WHERE id = $1 AND ativo', [fluxoId]))) falha(400, 'Quadro não encontrado.');
      const fases = (await fasesDe(fluxoId)).filter((f) => f.ativo);
      faseId = inteiro(corpo.fase_id, { campo: 'fase' }) ?? (atual?.fluxo_id === fluxoId ? atual.fase_id : null) ?? fases[0]?.id ?? null;
      if (!fases.some((f) => f.id === faseId)) falha(400, 'Fase não encontrada neste quadro.');
    }
    const criarProcesso = booleano(corpo.criar_processo) ?? atual?.criar_processo ?? true;
    const usarIa = booleano(corpo.usar_ia) ?? atual?.usar_ia ?? false;
    // ligar agora não cria cartões do que chegou antes
    await query(`INSERT INTO controladoria (fluxo_id, fase_id, criar_processo, usar_ia, ativada_em)
      VALUES ($1, $2, $3, $4, CASE WHEN $1::int IS NOT NULL THEN now() END)
      ON CONFLICT (conta_id) DO UPDATE SET fluxo_id = $1, fase_id = $2, criar_processo = $3, usar_ia = $4,
        ativada_em = CASE WHEN $1::int IS NULL THEN NULL ELSE coalesce(controladoria.ativada_em, now()) END`,
    [fluxoId, faseId, criarProcesso, usarIa]);
    await registrarAuditoria({ usuario: u, acao: 'controladoria.configurar', entidade: 'controladoria', depois: { fluxo_id: fluxoId, usar_ia: usarIa }, req });
    return [200, { config: await lerConfig() }];
  }
  return null;
}
