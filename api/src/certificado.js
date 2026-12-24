// Uso autorizado do certificado A1 e do login do PJe do responsável pelo escritório (E08).
// O responsável concede e retira duas autorizações, pessoa por pessoa: "consultar" e "protocolar". Quem é autorizado
// nunca vê o arquivo nem a senha (ficam cifrados); a API usa por ele, só se a autorização valer na hora do clique.
// Protocolar: só advogado ou assistente jurídico. Consultar: qualquer pessoa do jurídico (nunca a secretaria).
import { linha, linhas, query } from './db.js';
import { falha } from './http.js';
import { exigirJuridico, exigirDono, ehJuridico, PAPEIS } from './auth.js';
import { decifrar, CONTEXTO } from './segredos.js';
import { registrarAuditoria } from './auditoria.js';

const papelPermite = (u, uso) => (uso === 'protocolar' ? !!PAPEIS[u.papel]?.advogado : ehJuridico(u));

/** A autorização vale agora? (o responsável não precisa de autorização para usar o próprio certificado) */
export async function autorizado(u, uso) {
  if (u.papel === 'dono') return true;
  if (u.via_token || !papelPermite(u, uso)) return false;
  const a = await linha('SELECT consultar, protocolar FROM certificado_autorizacoes WHERE usuario_id = $1', [u.id]);
  return !!a?.[uso === 'protocolar' ? 'protocolar' : 'consultar'];
}

/**
 * A credencial que a pessoa pode usar neste tribunal (linha do banco, ainda cifrada) ou null.
 * Primeiro a própria (só de quem pratica ato de advogado); senão a do responsável, se houver autorização.
 */
export async function linhaDaCredencial(u, tribunal, uso = 'consultar') {
  if (PAPEIS[u.papel]?.advogado) {
    const c = await linha('SELECT * FROM credenciais_mni WHERE usuario_id = $1 AND tribunal = $2', [u.id, tribunal]);
    if (c && (uso !== 'protocolar' || c.pfx_cifrado)) return { ...c, titular_nome: u.nome, delegada: false };
    if (u.papel === 'dono') return c ? { ...c, titular_nome: u.nome, delegada: false } : null;
  }
  if (!(await autorizado(u, uso))) return null;
  const d = await linha(`SELECT c.*, d.nome AS titular_nome FROM credenciais_mni c
    JOIN usuarios d ON d.id = c.usuario_id AND d.papel = 'dono' AND d.ativo WHERE c.tribunal = $1 ORDER BY d.id LIMIT 1`, [tribunal]);
  return d ? { ...d, delegada: true } : null;
}

export function abrirCredencial(c) {
  const ctx = CONTEXTO.pje(c.conta_id, c.usuario_id);
  return {
    id: c.id, endpoint: c.endpoint, cpf: c.cpf, senha: decifrar(c.senha_cifrada, ctx),
    pfx: c.pfx_cifrado ? Buffer.from(decifrar(c.pfx_cifrado, ctx) || '', 'base64') : null, pfxSenha: decifrar(c.pfx_senha_cifrada, ctx),
    titular_id: c.usuario_id, titular_nome: c.titular_nome, delegada: c.delegada,
  };
}

/** Consultar o PJe: advogado (com credencial própria ou autorização) ou quem o responsável autorizou. */
export async function exigirConsulta(u) {
  exigirJuridico(u);
  if (!PAPEIS[u.papel].advogado && !(await autorizado(u, 'consultar'))) {
    falha(403, 'Consultar o PJe precisa da autorização do responsável pelo escritório (Minha conta › Certificado e PJe).');
  }
}

export async function rotasCertificado(req, caminho, corpo, u) {
  if (!caminho.startsWith('/api/mni/autorizacoes') && caminho !== '/api/mni/meu-acesso') return null;
  const m = req.method;

  if (caminho === '/api/mni/meu-acesso' && m === 'GET') {
    exigirJuridico(u);
    const dono = await linha("SELECT nome FROM usuarios WHERE papel = 'dono' AND ativo ORDER BY id LIMIT 1");
    return [200, { consultar: await autorizado(u, 'consultar'), protocolar: await autorizado(u, 'protocolar'), responsavel: dono?.nome || null }];
  }

  if (caminho === '/api/mni/autorizacoes' && m === 'GET') {
    exigirDono(u);
    const pessoas = await linhas(`SELECT u.id, u.nome, u.papel, coalesce(a.consultar, false) AS consultar, coalesce(a.protocolar, false) AS protocolar
      FROM usuarios u LEFT JOIN certificado_autorizacoes a ON a.usuario_id = u.id
      WHERE u.ativo AND u.papel IN ('advogado', 'assistente', 'estagiario') ORDER BY u.nome`);
    return [200, { pessoas: pessoas.map((p) => ({ ...p, papel_rotulo: PAPEIS[p.papel].rotulo, pode_receber_protocolar: PAPEIS[p.papel].advogado })) }];
  }

  const r = caminho.match(/^\/api\/mni\/autorizacoes\/(\d+)$/);
  if (r && m === 'PUT') {
    exigirDono(u);
    if (u.via_token) falha(403, 'Autorize com login, não com token.');
    const alvo = await linha('SELECT id, nome, papel FROM usuarios WHERE id = $1 AND conta_id = $2 AND ativo', [Number(r[1]), u.conta_id]);
    if (!alvo || alvo.papel === 'dono') falha(404, 'Pessoa não encontrada.');
    const antes = (await linha('SELECT consultar, protocolar FROM certificado_autorizacoes WHERE usuario_id = $1', [alvo.id])) || { consultar: false, protocolar: false };
    const depois = {
      consultar: corpo.consultar === undefined ? antes.consultar : corpo.consultar === true,
      protocolar: corpo.protocolar === undefined ? antes.protocolar : corpo.protocolar === true,
    };
    if (depois.consultar && !papelPermite(alvo, 'consultar')) falha(400, 'Este cargo não vê processos: não pode receber a consulta.');
    if (depois.protocolar && !papelPermite(alvo, 'protocolar')) falha(400, 'Só advogado ou assistente jurídico pode receber a autorização para protocolar.');
    await query(`INSERT INTO certificado_autorizacoes (usuario_id, consultar, protocolar, concedido_por) VALUES ($1, $2, $3, $4)
      ON CONFLICT (conta_id, usuario_id) DO UPDATE SET consultar = $2, protocolar = $3, concedido_por = $4, atualizado_em = now()`,
    [alvo.id, depois.consultar, depois.protocolar, u.id]);
    await registrarAuditoria({ usuario: u, acao: 'certificado.autorizacao', entidade: 'usuarios', entidadeId: alvo.id,
      antes, depois: { ...depois, pessoa: alvo.nome }, req, obrigatoria: true });
    return [200, { pessoa: { id: alvo.id, ...depois } }];
  }
  return null;
}
