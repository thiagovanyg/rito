// "Conectar ao Claude" (E14): configuração do MCP do escritório e acessos pessoais (tokens com escopo "mcp").
//   • O MCP vem DESLIGADO. Só o dono liga, com aceite: o que o Claude consultar vai para a nuvem da Anthropic SEM o filtro de
//     sigilo do Rito (src/sigilo.js não se aplica a este caminho). O dono também escolhe quem pode criar acesso.
//   • Cada acesso é um token (tokens_api, escopo "mcp") que age como a pessoa que o criou, só lendo, e vence em 90 dias.
//     O valor aparece UMA vez, na criação; no banco fica só o hash. Cada um revoga o seu; o dono revoga o de qualquer pessoa.
//   • Tudo aqui exige login: um token (de qualquer escopo) não configura nem cria acesso.
import crypto from 'node:crypto';
import { linha, linhas, query } from './db.js';
import { falha, texto, booleano } from './http.js';
import { exigirDono } from './auth.js';
import { registrarAuditoria } from './auditoria.js';

export const DIAS_ACESSO = 90;
export const MAX_ACESSOS_POR_PESSOA = 5;
export const PAPEIS_ESCOLHIVEIS = ['advogado', 'assistente', 'estagiario', 'secretaria'];
const sha = (t) => crypto.createHash('sha256').update(t).digest('hex');

export const TEXTO_DO_ACEITE = 'Ao ligar, as respostas do Rito (clientes, processos, prazos, cartões e números) que o Claude pedir serão enviadas à '
  + 'nuvem da Anthropic e processadas por ela. O filtro de sigilo do Rito (que troca CPF, nomes e contatos por marcadores antes de '
  + 'enviar a uma IA) NÃO é aplicado nesse caminho. Cada pessoa vê pelo Claude só o que já vê no painel, e o Rito não entrega '
  + 'documentos nem conversas de WhatsApp. Eu entendo e autorizo.';

/** Configuração do escritório atual (dentro de comConta). Sem registro = desligado. */
export async function configMcp() {
  const c = await linha('SELECT ligado, aceite_em, aceite_por, papeis, cargos FROM mcp_config');
  return { ligado: !!c?.ligado, aceite_em: c?.aceite_em || null, aceite_por: c?.aceite_por || null, papeis: c?.papeis || [], cargos: c?.cargos || [] };
}

/** A pessoa pode ter acesso? O dono sempre. Quem tem cargo próprio vale pelo CARGO; quem não tem, pelo PAPEL. */
export function podeTerAcesso(cfg, p) {
  if (p.papel === 'dono') return true;
  if (p.cargo_id) return cfg.cargos.includes(Number(p.cargo_id));
  return cfg.papeis.includes(p.papel);
}

export function enderecoDoMcp() {
  const base = String(process.env.RITO_URL_PUBLICA || '').replace(/\/+$/, '');
  return base ? `${base}/api/mcp` : null;
}

const aud = (u, req, acao, entidadeId, depois) => registrarAuditoria({ usuario: u, acao, entidade: 'mcp', entidadeId, depois, req });

async function revogarDosQueNaoPodem(contaId, cfg) {
  // desligado: ninguém pode; ligado: só quem a configuração libera
  const pessoas = await linhas(`SELECT DISTINCT u.id, u.papel, u.cargo_id FROM usuarios u
    JOIN tokens_api t ON t.usuario_id = u.id AND t.escopo = 'mcp' AND t.revogado_em IS NULL WHERE u.conta_id = $1`, [contaId]);
  const sem = pessoas.filter((p) => !cfg.ligado || !podeTerAcesso(cfg, p)).map((p) => p.id);
  if (!sem.length) return 0;
  return (await query(`UPDATE tokens_api SET revogado_em = now() WHERE conta_id = $1 AND escopo = 'mcp' AND revogado_em IS NULL
    AND usuario_id = ANY($2::int[])`, [contaId, sem])).rowCount;
}

const listarAcessos = (contaId, usuarioId) => linhas(`SELECT t.id, t.nome, t.fim, t.expira_em, t.ultimo_uso, t.criado_em, t.usuario_id, u.nome AS pessoa
  FROM tokens_api t JOIN usuarios u ON u.id = t.usuario_id
  WHERE t.conta_id = $1 AND t.escopo = 'mcp' AND t.revogado_em IS NULL AND t.expira_em > now() ${usuarioId ? 'AND t.usuario_id = $2' : ''}
  ORDER BY t.id DESC`, usuarioId ? [contaId, usuarioId] : [contaId]);

export async function rotasMcp(req, caminho, corpo, u) {
  if (caminho !== '/api/conectar-claude' && !caminho.startsWith('/api/conectar-claude/')) return null;
  if (u.via_token) falha(403, 'Faça isso com login, não com token de API.');
  const m = req.method;
  let r;

  if (caminho === '/api/conectar-claude' && m === 'GET') {
    const cfg = await configMcp();
    const eu = { papel: u.papel, cargo_id: u.cargo_id };
    const resposta = {
      ligado: cfg.ligado, aceite_em: cfg.aceite_em, pode_criar: cfg.ligado && podeTerAcesso(cfg, eu),
      endereco: enderecoDoMcp(), dias_de_validade: DIAS_ACESSO, texto_do_aceite: TEXTO_DO_ACEITE,
      meus_acessos: await listarAcessos(u.conta_id, u.id),
    };
    if (u.papel === 'dono') {
      const aceitou = cfg.aceite_por ? await linha('SELECT nome FROM usuarios WHERE id = $1', [cfg.aceite_por]) : null;
      Object.assign(resposta, {
        aceite_por: aceitou?.nome || null, papeis: cfg.papeis, cargos: cfg.cargos,
        papeis_do_escritorio: PAPEIS_ESCOLHIVEIS,
        cargos_do_escritorio: await linhas('SELECT id, nome FROM cargos ORDER BY lower(nome)'),
        todos_os_acessos: await listarAcessos(u.conta_id, null),
      });
    }
    return [200, resposta];
  }

  // o dono liga/desliga e escolhe quem pode criar acesso
  if (caminho === '/api/conectar-claude' && m === 'PUT') {
    exigirDono(u);
    const atual = await configMcp();
    const novo = { ...atual };
    if (corpo.papeis !== undefined) {
      if (!Array.isArray(corpo.papeis) || corpo.papeis.some((p) => !PAPEIS_ESCOLHIVEIS.includes(p))) falha(400, 'Papéis inválidos.');
      novo.papeis = [...new Set(corpo.papeis)];
    }
    if (corpo.cargos !== undefined) {
      if (!Array.isArray(corpo.cargos)) falha(400, 'Cargos inválidos.');
      const ids = [...new Set(corpo.cargos.map((x) => Number(x)))];
      if (ids.some((x) => !Number.isInteger(x) || x < 1)) falha(400, 'Cargos inválidos.');
      const achados = (await linhas('SELECT id FROM cargos WHERE id = ANY($1::int[])', [ids])).map((c) => c.id);
      if (achados.length !== ids.length) falha(400, 'Cargo não encontrado neste escritório.');
      novo.cargos = ids;
    }
    if (corpo.ligado !== undefined) novo.ligado = booleano(corpo.ligado, false);
    let aceiteEm = atual.aceite_em; let aceitePor = atual.aceite_por;
    if (novo.ligado && !atual.ligado) {
      if (corpo.aceite !== true) falha(400, 'Para ligar, é preciso marcar o aceite: os dados vão para a nuvem sem o filtro de sigilo.');
      aceiteEm = new Date().toISOString(); aceitePor = u.id;
    }
    await query(`INSERT INTO mcp_config (ligado, aceite_em, aceite_por, papeis, cargos) VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (conta_id) DO UPDATE SET ligado = $1, aceite_em = $2, aceite_por = $3, papeis = $4, cargos = $5, atualizado_em = now()`,
    [novo.ligado, aceiteEm, aceitePor, novo.papeis, novo.cargos]);
    // quem desligou ou perdeu a liberação perde o acesso na hora
    const revogados = await revogarDosQueNaoPodem(u.conta_id, novo);
    await aud(u, req, 'mcp.configurar', null, { ligado: novo.ligado, papeis: novo.papeis, cargos: novo.cargos, aceite: novo.ligado && !atual.ligado, acessos_revogados: revogados });
    return [200, { ok: true, ligado: novo.ligado, papeis: novo.papeis, cargos: novo.cargos, acessos_revogados: revogados }];
  }

  // criar um acesso (o valor aparece só aqui)
  if (caminho === '/api/conectar-claude/acessos' && m === 'POST') {
    const cfg = await configMcp();
    if (!cfg.ligado) falha(409, 'O acesso do Claude está desligado. O responsável pelo escritório precisa ligar em Configurações › Conectar ao Claude.');
    const eu = await linha('SELECT papel, cargo_id FROM usuarios WHERE id = $1', [u.id]);
    if (!podeTerAcesso(cfg, eu)) falha(403, 'O responsável pelo escritório não liberou este acesso para o seu cargo.');
    const nome = texto(corpo?.nome, { campo: 'o nome', max: 80 }) || 'Claude';
    const ativos = Number((await linha(`SELECT count(*) AS n FROM tokens_api WHERE usuario_id = $1 AND escopo = 'mcp' AND revogado_em IS NULL AND expira_em > now()`, [u.id])).n);
    if (ativos >= MAX_ACESSOS_POR_PESSOA) falha(409, `Limite de ${MAX_ACESSOS_POR_PESSOA} acessos ativos. Revogue um antes.`);
    const segredo = crypto.randomBytes(32).toString('base64url');
    const t = await linha(`INSERT INTO tokens_api (conta_id, usuario_id, nome, hash, fim, escopo, expira_em)
      VALUES ($1, $2, $3, $4, $5, 'mcp', now() + make_interval(days => $6)) RETURNING id, nome, expira_em, criado_em`,
    [u.conta_id, u.id, nome, sha(segredo), segredo.slice(-4), DIAS_ACESSO]);
    await aud(u, req, 'mcp.acesso_criar', t.id, { acesso_id: t.id, nome: t.nome, expira_em: t.expira_em });
    return [201, {
      token: `ritopat_${t.id}_${segredo}`, acesso: t, endereco: enderecoDoMcp(),
      aviso: `Copie agora: o acesso não aparece de novo. Vale ${DIAS_ACESSO} dias e age com o seu cargo, só lendo. Quem tiver este texto vê o que você vê.`,
    }];
  }

  // revogar: o próprio acesso, ou qualquer um (dono)
  if ((r = caminho.match(/^\/api\/conectar-claude\/acessos\/(\d+)$/)) && m === 'DELETE') {
    const id = Number(r[1]);
    const t = await linha(`SELECT id, usuario_id, nome FROM tokens_api WHERE id = $1 AND conta_id = $2 AND escopo = 'mcp' AND revogado_em IS NULL`, [id, u.conta_id]);
    if (!t || (t.usuario_id !== u.id && u.papel !== 'dono')) falha(404, 'Acesso não encontrado.');
    await query('UPDATE tokens_api SET revogado_em = now() WHERE id = $1 AND conta_id = $2', [id, u.conta_id]);
    await aud(u, req, 'mcp.acesso_revogar', id, { acesso_id: id, de_usuario_id: t.usuario_id });
    return [200, { ok: true }];
  }
  return null;
}
