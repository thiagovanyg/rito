// Rotas das OABs monitoradas e das intimações do DJEN. Conteúdo jurídico: a secretaria não acessa.
import { linha, linhas, query, transacao } from './db.js';
import { falha, texto, inteiro, booleano, data, opcao } from './http.js';
import { exigirJuridico, exigirAdvogado, exigirMembro } from './auth.js';
import { soDigitos, lerNumeroCnj } from './cnj.js';
import { diasEntre, hoje as hojeLocal } from './datas.js';
import { avisosDoCalendario } from './calendarios.js';
import { registrarAuditoria } from './auditoria.js';
import { calcularPrazo } from './prazo-calculo.js';
import { textoParaLer } from './publicacoes-regras.js';
import { sugestaoDa, sugerirPrazoIntimacao, tribunalDa, lerFila, separarFilaAntiga, limparFilaAntiga, temPrazo } from './publicacoes-fila.js';
import { consultarOab, emSegundoPlano, consultandoDjen, estadoDjen, certidaoDaIntimacao } from './intimacoes.js';

export { sugerirPrazoIntimacao };

const br = (d) => String(d || '').split('-').reverse().join('/'); // AAAA-MM-DD → DD/MM/AAAA

const UFS = new Set(['AC', 'AL', 'AP', 'AM', 'BA', 'CE', 'DF', 'ES', 'GO', 'MA', 'MT', 'MS', 'MG', 'PA', 'PB', 'PR', 'PE', 'PI',
  'RJ', 'RN', 'RS', 'RO', 'RR', 'SC', 'SE', 'SP', 'TO']);

// colunas de intimacoes menos o PDF da certidão, lidas do catálogo uma vez (coluna nova entra sozinha)
let colunasCache = null;
async function colunasSemCertidao() {
  if (!colunasCache) {
    const r = await linha(`SELECT string_agg(quote_ident(column_name), ', ' ORDER BY ordinal_position) AS c
      FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = 'intimacoes' AND column_name <> 'certidao'`);
    colunasCache = r.c;
  }
  return colunasCache;
}

const AVISO_REPUBLICACAO = 'Publicação anterior localizada neste processo — confira nos autos se o prazo fatal já começou a correr desde a 1ª disponibilização.';
const AVISO_REPUBLICACAO_SQL = AVISO_REPUBLICACAO.replace(/'/g, "''");
const RESUMO = `i.id, i.numero_cnj, i.sigla_tribunal, i.tipo_comunicacao, i.tipo_documento, i.nome_orgao, i.nome_classe,
  i.data_disponibilizacao, i.data_publicacao, i.processo_id, i.oab_id, i.cancelada, i.fontes, i.possivel_repetida_de, i.juntada_por, i.data_a_conferir, i.lida_em IS NULL AS nova, i.link, i.destinatarios,
  left(coalesce(i.texto, ''), 60000) AS resumo,
  EXISTS (SELECT 1 FROM prazos z WHERE z.intimacao_id = i.id) AS tem_prazo, i.certidao IS NOT NULL AS tem_certidao, i.principal_id,
  (SELECT count(*) FROM intimacoes c WHERE c.principal_id = i.id)::int AS copias,
  EXISTS (SELECT 1 FROM intimacoes c WHERE c.principal_id = i.id AND c.data_disponibilizacao < i.data_disponibilizacao) AS republicada,
  LEAST(i.data_disponibilizacao, COALESCE((SELECT min(c.data_disponibilizacao) FROM intimacoes c WHERE c.principal_id = i.id), i.data_disponibilizacao)) AS primeira_disponibilizacao,
  CASE
    WHEN EXISTS (SELECT 1 FROM intimacoes c WHERE c.principal_id = i.id AND c.data_disponibilizacao < i.data_disponibilizacao)
    THEN '${AVISO_REPUBLICACAO_SQL}'
    ELSE NULL
  END AS aviso_republicacao`;

// a lista mostra o começo do texto sem o código de página (o que está guardado não muda)
const comResumo = (lista) => lista.map((i) => ({ ...i, resumo: textoParaLer(i.resumo).replace(/\s+/g, ' ').slice(0, 300) }));

// Republicação (o mesmo texto saiu antes; migracoes/005 junta as cópias sob a mais recente): o detalhe e o prazo
// precisam saber, porque é deles que o prazo nasce. Na dúvida, o prazo sugerido conta da 1ª publicação (a mais cedo).
export async function republicacaoDa(i) {
  const raiz = i.principal_id || i.id;
  const p = await linha(`SELECT data_disponibilizacao, data_publicacao FROM intimacoes
    WHERE (id = $1 OR principal_id = $1) AND NOT cancelada ORDER BY data_disponibilizacao, id LIMIT 1`, [raiz]);
  const republicada = !!p && String(p.data_disponibilizacao) < String(i.data_disponibilizacao);
  return {
    republicada,
    primeira_disponibilizacao: republicada ? p.data_disponibilizacao : i.data_disponibilizacao,
    primeira_publicacao: republicada ? p.data_publicacao : i.data_publicacao,
    aviso_republicacao: republicada ? AVISO_REPUBLICACAO : null,
  };
}

// Linha do tempo (Monitoramento): período obrigatório e de no máximo 1 ano (366 dias contando as duas pontas).
export const MAXIMO_DIAS_LINHA_DO_TEMPO = 366;
export function intervaloDaLinhaDoTempo(desde, ate, hoje = hojeLocal()) {
  if (!desde) falha(400, 'Informe a data inicial (De) do período.');
  const fim = ate || hoje;
  if (fim < desde) falha(400, ate ? 'A data final (Até) não pode vir antes da inicial (De).' : 'A data inicial (De) não pode ser no futuro.');
  if (diasEntre(desde, fim) + 1 > MAXIMO_DIAS_LINHA_DO_TEMPO) falha(400, 'O período pode ter no máximo 1 ano. Escolha datas mais próximas.');
  return { desde, ate: ate || null };
}

const exigirDono = (u) => { if (u.papel !== 'dono') falha(403, 'Só o responsável pelo escritório muda isto.'); };

const tribunalDoPrazo = async (i) => tribunalDa(i.processo_id ? (await linha('SELECT tribunal FROM processos WHERE id = $1', [i.processo_id]))?.tribunal : null, i.sigla_tribunal);

export async function rotasIntimacoes(req, caminho, corpo, u, params) {
  const m = req.method;
  let r;
  if (!caminho.startsWith('/api/oabs') && !caminho.startsWith('/api/intimacoes')) return null;
  exigirJuridico(u);

  // ---------- OABs monitoradas ----------
  if (caminho === '/api/oabs' && m === 'GET') {
    const oabs = await linhas(`SELECT o.*, us.nome AS usuario_nome,
        (SELECT count(*) FROM intimacoes i WHERE i.oab_id = o.id AND i.lida_em IS NULL AND i.principal_id IS NULL) AS novas
      FROM oabs_monitoradas o LEFT JOIN usuarios us ON us.id = o.usuario_id WHERE o.ativo ORDER BY o.uf, o.numero`);
    return [200, { oabs: oabs.map((o) => ({ ...o, consultando: consultandoDjen(`oab:${u.conta_id}:${o.id}`) })) }];
  }
  // OABs: cadastrar e remover é do responsável pelo escritório (Monitoramento > Configurações); consultar, de advogado
  if (caminho.startsWith('/api/oabs') && m !== 'GET') {
    exigirAdvogado(u);
    if (!caminho.endsWith('/consultar')) exigirDono(u);
  }
  if (caminho === '/api/oabs' && m === 'POST') {
    // aceita "123456/SP", "SP123456" ou { numero, uf }
    const bruto = String(corpo.oab || '').toUpperCase();
    const numero = soDigitos(corpo.numero ?? bruto).replace(/^0+/, '');
    const uf = String(corpo.uf || bruto.replace(/[^A-Z]/g, '')).toUpperCase();
    if (!numero || numero.length > 7 || !UFS.has(uf)) falha(400, 'Informe a OAB como número e UF (ex.: 123456/SP).');
    let usuarioId = inteiro(corpo.usuario_id, { campo: 'advogado(a)' }) ?? u.id;
    usuarioId = await exigirMembro(usuarioId, u.conta_id);
    const o = await linha(`INSERT INTO oabs_monitoradas (numero, uf, usuario_id) VALUES ($1, $2, $3)
      ON CONFLICT (conta_id, numero, uf) DO UPDATE SET ativo = true, usuario_id = EXCLUDED.usuario_id, proxima_consulta = now()
      RETURNING *`, [numero, uf, usuarioId]);
    // 1ª consulta em segundo plano (últimos 30 dias; as dos últimos 5 dias entram como novas)
    const consultando = emSegundoPlano(`oab:${u.conta_id}:${o.id}`, () => consultarOab(u.conta_id, o.id, { manual: true }));
    return [201, { oab: o, consultando }];
  }
  if ((r = caminho.match(/^\/api\/oabs\/(\d+)$/)) && m === 'DELETE') {
    const o = await linha('UPDATE oabs_monitoradas SET ativo = false WHERE id = $1 RETURNING id', [Number(r[1])]);
    if (!o) falha(404, 'OAB não encontrada.');
    return [200, { ok: true }];
  }
  if ((r = caminho.match(/^\/api\/oabs\/(\d+)\/consultar$/)) && m === 'POST') {
    const o = await linha(`SELECT id, consultado_em > now() - interval '5 minutes' AS recente FROM oabs_monitoradas WHERE id = $1 AND ativo`, [Number(r[1])]);
    if (!o) falha(404, 'OAB não encontrada.');
    if (consultandoDjen(`oab:${u.conta_id}:${o.id}`)) return [202, { em_andamento: true, mensagem: 'Consulta em andamento.' }];
    if (o.recente) falha(429, 'Esta OAB acabou de ser consultada. Tente de novo em 5 minutos (limite do DJEN).');
    emSegundoPlano(`oab:${u.conta_id}:${o.id}`, () => consultarOab(u.conta_id, o.id, { manual: true }));
    return [202, { em_andamento: true }];
  }

  // ---------- intimações ----------
  if (caminho === '/api/intimacoes' && m === 'GET') {
    const f = ['NOT i.cancelada'];
    if (!booleano(params.get('copias'), false)) f.push('i.principal_id IS NULL'); // ?copias=1 mostra as repetidas também
    const vals = [];
    if (booleano(params.get('novas'), false)) f.push('i.lida_em IS NULL');
    const proc = inteiro(params.get('processo'), { campo: 'processo' });
    if (proc) { vals.push(proc); f.push(`i.processo_id = $${vals.length}`); }
    const oab = inteiro(params.get('oab'), { campo: 'oab' });
    if (oab) { vals.push(oab); f.push(`i.oab_id = $${vals.length}`); }
    if (booleano(params.get('sem_processo'), false)) f.push('i.processo_id IS NULL');
    const desde = data(params.get('desde'), { campo: 'desde' });
    // linha do tempo (Monitoramento): tudo do período, sem cortar pelo limite, e o resumo do que ficou para trás
    if (booleano(params.get('tudo'), false)) {
      const { ate } = intervaloDaLinhaDoTempo(desde, data(params.get('ate'), { campo: 'ate' }));
      const antes = await linha(`SELECT count(*)::int AS total, count(*) FILTER (WHERE i.lida_em IS NULL)::int AS novas,
          max(i.data_disponibilizacao) AS ultima, min(i.data_disponibilizacao) FILTER (WHERE i.lida_em IS NULL) AS nova_mais_antiga
        FROM intimacoes i WHERE ${[...f, `i.data_disponibilizacao < $${vals.length + 1}`].join(' AND ')}`, [...vals, desde]);
      // com "Até" no passado, o que ficou depois também é avisado
      const depois = ate ? await linha(`SELECT count(*)::int AS total, count(*) FILTER (WHERE i.lida_em IS NULL)::int AS novas
        FROM intimacoes i WHERE ${[...f, `i.data_disponibilizacao > $${vals.length + 1}`].join(' AND ')}`, [...vals, ate])
        : { total: 0, novas: 0 };
      vals.push(desde); f.push(`i.data_disponibilizacao >= $${vals.length}`);
      if (ate) { vals.push(ate); f.push(`i.data_disponibilizacao <= $${vals.length}`); }
      return [200, { hoje: hojeLocal(), antes, depois, intimacoes: comResumo(await linhas(`SELECT ${RESUMO} FROM intimacoes i WHERE ${f.join(' AND ')}
        ORDER BY i.data_disponibilizacao DESC, i.id DESC`, vals)) }];
    }
    if (desde) { vals.push(desde); f.push(`i.data_disponibilizacao >= $${vals.length}`); }
    const limite = inteiro(params.get('limite'), { campo: 'limite', max: 500 }) || 100;
    return [200, { intimacoes: comResumo(await linhas(`SELECT ${RESUMO} FROM intimacoes i WHERE ${f.join(' AND ')}
      ORDER BY i.data_disponibilizacao DESC, i.id DESC LIMIT ${limite}`, vals)) }];
  }

  if (caminho === '/api/intimacoes/fila' && m === 'GET') {
    const situacao = opcao(params.get('situacao'), ['pendentes', 'resolvidas'], { campo: 'situação', padrao: 'pendentes' });
    return [200, await lerFila({ situacao, id: inteiro(params.get('id'), { campo: 'publicação' }),
      busca: params.getAll('busca').slice(0, 2).map((b) => b.slice(0, 100)),
      desde: data(params.get('desde'), { campo: 'desde' }), ate: data(params.get('ate'), { campo: 'até' }) })];
  }
  if (caminho === '/api/intimacoes/fila-antiga' && (m === 'GET' || m === 'POST')) {
    exigirDono(u);
    const antes = data(m === 'GET' ? params.get('antes') : corpo.antes, { campo: 'a data', obrigatorio: true });
    if (antes > hojeLocal()) falha(400, 'Escolha uma data até hoje.');
    if (m === 'GET') {
      const { ids, ...previa } = await separarFilaAntiga(antes);
      return [200, previa];
    }
    const r2 = await limparFilaAntiga(antes, u.id);
    await registrarAuditoria({ usuario: u, acao: 'publicacao.limpar_fila', entidade: 'intimacao', depois: { antes, marcadas: r2.marcadas }, req });
    return [200, r2];
  }

  if (caminho === '/api/intimacoes/lidas' && m === 'POST') {
    // marcar como lida tira do Radar: só advogado, e sempre dizendo quais (nunca "todas" por engano)
    exigirAdvogado(u);
    if (!Array.isArray(corpo.ids) || !corpo.ids.length || corpo.ids.length > 500) falha(400, 'ids: lista com as intimações a marcar (até 500).');
    const ids = corpo.ids.map((x) => inteiro(x, { campo: 'id', obrigatorio: true }));
    const n = (await query('UPDATE intimacoes SET lida_em = now(), lida_por = $1 WHERE lida_em IS NULL AND id = ANY($2)', [u.id, ids])).rowCount;
    await registrarAuditoria({ usuario: u, acao: 'publicacao.lida', entidade: 'intimacao', depois: { ids, marcadas: n }, req });
    return [200, { marcadas: n, saiu_do_radar: true }];
  }

  if ((r = caminho.match(/^\/api\/intimacoes\/(\d+)(?:\/(lida|nao-lida|prazo|cadastrar-processo|certidao|analise-conferida))?$/))) {
    const id = Number(r[1]);
    // não lê o PDF da certidão (bytea pesado) no detalhe: só diz se já foi arquivada (tem_certidao)
    const i = await linha(`SELECT ${await colunasSemCertidao()}, certidao IS NOT NULL AS tem_certidao FROM intimacoes WHERE id = $1`, [id]);
    if (!i) falha(404, 'Intimação não encontrada.');

    // certidão (comprovante oficial em PDF): baixa do DJEN na 1ª vez e arquiva; depois serve o arquivo
    if (r[2] === 'certidao' && m === 'GET') {
      const c = await certidaoDaIntimacao(u.conta_id, id);
      if (!c.ok) falha(c.status || 502, c.erro);
      const bytes = Buffer.isBuffer(c.bytes) ? c.bytes : Buffer.from(c.bytes);
      const nome = `certidao-${String(c.numero_cnj || id).replace(/[^\w.-]/g, '-')}.pdf`;
      return [200, { __binario: bytes, contentType: c.mime || 'application/pdf', filename: nome, inline: false }];
    }

    if (!r[2] && m === 'GET') {
      const prazos = await linhas('SELECT id, descricao, vencimento, situacao FROM prazos WHERE intimacao_id = $1', [id]);
      const rep = await republicacaoDa(i);
      let sugerido = null;
      if (!prazos.length) {
        const s = sugestaoDa(i);
        const tribunal = await tribunalDoPrazo(i);
        // republicada: conta da 1ª publicação (o prazo pode já estar correndo desde ela)
        const inicio = rep.primeira_publicacao;
        const vencimento = inicio ? (await calcularPrazo({ inicio, dias: s.dias, diasUteis: s.dias_uteis, tribunal })).vencimento : null;
        sugerido = { ...s, inicio, vencimento,
          ...(rep.republicada ? { republicada: true, aviso: `${AVISO_REPUBLICACAO} Início sugerido pela 1ª publicação (${br(rep.primeira_publicacao)}); a desta é ${br(i.data_publicacao)}.` } : {}) };
      }
      return [200, { intimacao: { ...i, ...rep, texto: i.texto === null ? null : textoParaLer(i.texto) }, prazos, prazo_sugerido: sugerido }];
    }
    if (r[2] === 'lida' && m === 'POST') {
      const n = (await query('UPDATE intimacoes SET lida_em = now(), lida_por = $2 WHERE id = $1 AND lida_em IS NULL', [id, u.id])).rowCount;
      if (n) await registrarAuditoria({ usuario: u, acao: 'publicacao.lida', entidade: 'intimacao', entidadeId: id, req });
      return [200, { id, saiu_do_radar: true }];
    }
    // "Marcar como conferida" da Análise da IA, e o desfazer
    if (r[2] === 'analise-conferida' && m === 'POST') {
      exigirAdvogado(u);
      const desfazer = booleano(corpo.desfazer, false);
      if (!i.ia_sugestao || i.ia_sugestao.erro) falha(409, 'Esta publicação não tem análise para conferir.');
      await query(desfazer
        ? 'UPDATE intimacoes SET ia_conferida_em = NULL, ia_conferida_por = NULL WHERE id = $1'
        : 'UPDATE intimacoes SET ia_conferida_em = coalesce(ia_conferida_em, now()), ia_conferida_por = coalesce(ia_conferida_por, $2::int) WHERE id = $1',
      desfazer ? [id] : [id, u.id]);
      await registrarAuditoria({ usuario: u, acao: desfazer ? 'publicacao.analise_desfeita' : 'publicacao.analise_conferida', entidade: 'intimacao', entidadeId: id, req });
      return [200, { id, conferida: !desfazer }];
    }
    if (r[2] === 'nao-lida' && m === 'POST') {
      if (i.lida_por !== u.id) exigirAdvogado(u); // desfazer o que outra pessoa marcou é de advogado
      if (i.juntada_por) falha(409, 'Esta publicação foi juntada a outra: use "Separar".');
      if (await temPrazo(id)) falha(409, 'Esta publicação já tem prazo: não volta para as pendentes.');
      await query('UPDATE intimacoes SET lida_em = NULL, lida_por = NULL WHERE id = $1', [id]);
      await registrarAuditoria({ usuario: u, acao: 'publicacao.nao_lida', entidade: 'intimacao', entidadeId: id, req });
      return [200, { id, voltou_para_pendentes: true }];
    }
    if (r[2] === 'prazo' && m === 'POST') {
      exigirAdvogado(u);
      if (i.data_a_conferir) falha(409, 'Confira a data desta publicação antes de criar o prazo (em Publicações).');
      if (i.possivel_repetida_de && !i.juntada_por) falha(409, 'Esta publicação parece repetida: compare as duas em Publicações antes de criar o prazo.');
      const sug = sugestaoDa(i);
      const dias = inteiro(corpo.dias, { campo: 'dias', max: 3650 }) ?? sug.dias;
      const uteis = booleano(corpo.dias_uteis, sug.dias_uteis);
      // prazo conta da PUBLICAÇÃO (1º dia útil após a disponibilização); calcularVencimento pula o dia de início.
      // Republicada: sem início informado, conta da 1ª publicação (a mesma base do prazo_sugerido do detalhe)
      const rep = await republicacaoDa(i);
      const inicio = data(corpo.inicio, { campo: 'início' }) ?? rep.primeira_publicacao;
      const tribunal = await tribunalDoPrazo(i);
      const { vencimento, calendario } = await calcularPrazo({ inicio, dias, diasUteis: uteis, tribunal });
      const descricao = texto(corpo.descricao, { campo: 'descrição', max: 300 }) || sug.descricao;
      const resp = i.processo_id ? (await linha('SELECT responsavel_id FROM processos WHERE id = $1', [i.processo_id]))?.responsavel_id : null;
      const responsavel = await exigirMembro(inteiro(corpo.responsavel_id, { campo: 'responsável' }) ?? resp ?? u.id, u.conta_id);
      const prazo = await transacao(async () => {
        const z = await linha(`INSERT INTO prazos (processo_id, intimacao_id, descricao, inicio, dias, dias_uteis, vencimento, responsavel_id, criado_por)
          VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9) RETURNING *`, [i.processo_id, id, descricao, inicio, dias, uteis, vencimento, responsavel, u.id]);
        await query(`UPDATE intimacoes SET lida_em = COALESCE(lida_em, now()), lida_por = COALESCE(lida_por, $2),
          ia_conferida_em = CASE WHEN ia_sugestao IS NOT NULL THEN COALESCE(ia_conferida_em, now()) ELSE ia_conferida_em END,
          ia_conferida_por = CASE WHEN ia_sugestao IS NOT NULL THEN COALESCE(ia_conferida_por, $2::int) ELSE ia_conferida_por END WHERE id = $1`, [id, u.id]);
        return z;
      });
      await registrarAuditoria({ usuario: u, acao: 'prazo.criar', entidade: 'prazo', entidadeId: prazo.id, depois: { prazo_id: prazo.id, intimacao_id: id, vencimento: prazo.vencimento }, req });
      const obsRep = rep.republicada ? ` Republicação: a 1ª disponibilização foi em ${br(rep.primeira_disponibilizacao)} (publicada em ${br(rep.primeira_publicacao)}).` : '';
      return [201, { prazo, base_sugerida: sug.base, aviso_republicacao: rep.aviso_republicacao, avisos: avisosDoCalendario(calendario, tribunal, inicio, vencimento), observacao: `Disponibilizada em ${br(i.data_disponibilizacao)}, publicada em ${br(i.data_publicacao)}; o prazo começa no 1º dia útil seguinte ao início (${br(inicio)}).${obsRep} Vencimento estimado: confira no tribunal.` }];
    }
    if (r[2] === 'cadastrar-processo' && m === 'POST') {
      exigirAdvogado(u);
      return null; // tratado em rotas-processos (precisa do cadastro de processo)
    }
  }
  if (caminho === '/api/intimacoes/situacao' && m === 'GET') return [200, { rotina: estadoDjen() }];
  return null;
}

