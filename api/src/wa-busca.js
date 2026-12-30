// WhatsApp, etapa 6: a busca no texto das conversas (nome do contato e do cliente, telefone, mensagens e áudios transcritos),
// sem olhar acento nem maiúscula. Roda com o acesso de quem pede: o banco esconde o número pessoal dos outros e a lixeira.
// O que foi digitado não vai para a auditoria nem para o registro do servidor.
import { linhas } from './db.js';
import { padraoSemAcento, semAcento } from './busca.js';
import { podeLerResumo } from './atendimento.js';
import { comCargo, conversaNoAlcance } from './cargos.js';
import { falha } from './http.js';

export const MAX_ACHADAS = 200;

export function termoDaBusca(digitado) {
  const t = String(digitado ?? '').trim();
  if (t.length > 100) falha(400, 'A busca vai até 100 letras.');
  if (semAcento(t).trim().length < 3) falha(400, 'Digite pelo menos 3 letras para buscar.');
  return t;
}

/** ~120 letras em volta do que foi achado, numa linha só. Texto puro: quem destaca a palavra é a tela. */
export function trechoDe(texto, termo, tamanho = 120) {
  // o mesmo texto sem acento, guardando de onde veio cada letra
  let plano = ''; const origem = []; let i = 0;
  for (const letra of texto) {
    const s = semAcento(letra);
    for (let k = 0; k < s.length; k++) origem.push(i);
    plano += s; i += letra.length;
  }
  const achado = plano.indexOf(semAcento(termo).trim());
  let de = Math.max(0, (achado < 0 ? 0 : origem[achado]) - 40);
  let ate = Math.min(texto.length, de + tamanho);
  const meio = (p) => p > 0 && p < texto.length && texto.charCodeAt(p) >= 0xdc00 && texto.charCodeAt(p) <= 0xdfff; // não parte um emoji
  if (meio(de)) de--;
  if (meio(ate)) ate++;
  return `${de > 0 ? '…' : ''}${texto.slice(de, ate).replace(/\s+/g, ' ').trim()}${ate < texto.length ? '…' : ''}`;
}

// quem não lê resumo de processo também não acha conversa pelo texto dele (a mesma regra de mascararMensagem, em atendimento.js)
const SEM_RESUMO = `($2::boolean OR NOT (w.direcao = 'saida' AND (w.autor IN ('ia', 'modelo') OR w.resumo_processo IS TRUE)))`;

/** As conversas achadas, da mais recente para a mais antiga, até 200. mais: há outras além dessas. */
export async function buscarConversas(u, termo, numero) {
  const digitos = /^[\d\s()+.-]+$/.test(termo) ? termo.replace(/\D/g, '') : '';
  const padrao = padraoSemAcento(termo);
  // em duas consultas: juntas, o banco relia todas as mensagens achadas uma vez para cada conversa
  const mensagens = await linhas(
    `SELECT DISTINCT ON (a.conversa_id) a.conversa_id, a.mensagem_id, a.criado_em, a.achado FROM (
       SELECT w.conversa_id, w.id AS mensagem_id, w.criado_em, w.texto AS achado FROM wa_mensagens w
        WHERE w.texto ~ $1 AND ${SEM_RESUMO}
       UNION ALL
       SELECT w.conversa_id, w.id, w.criado_em, md.transcricao_texto FROM wa_midias md JOIN wa_mensagens w ON w.midia_id = md.id
        WHERE md.transcricao_texto ~ $1 AND ${SEM_RESUMO}
     ) a ORDER BY a.conversa_id, a.criado_em DESC, a.mensagem_id DESC`,
    [padrao, podeLerResumo(u)],
  );
  const naMensagem = new Map(mensagens.map((m) => [m.conversa_id, m]));
  const todas = await linhas(
    `SELECT c.id, c.responsavel_id, c.setor_id, c.numero_id FROM wa_conversas c LEFT JOIN clientes cl ON cl.id = c.cliente_id
     WHERE ($2::int IS NULL OR c.numero_id = $2)
       AND (c.id = ANY($3::int[]) OR c.nome ~ $1 OR cl.nome ~ $1 OR ($4::text IS NOT NULL AND c.numero LIKE $4))
     ORDER BY GREATEST(c.ultima_entrada_em, c.ultima_saida_em, c.criado_em) DESC NULLS LAST`,
    [padrao, numero, [...naMensagem.keys()], digitos.length >= 3 ? `%${digitos}%` : null],
  );
  // cargo: o corte do alcance vem antes do limite, para as 200 serem de conversas que a pessoa vê
  const vistas = [];
  for (const c of todas) {
    if (!comCargo(u) || await conversaNoAlcance(u, c)) vistas.push(c);
    if (vistas.length > MAX_ACHADAS) break;
  }
  return {
    mais: vistas.length > MAX_ACHADAS,
    achadas: vistas.slice(0, MAX_ACHADAS).map((c) => {
      const m = naMensagem.get(c.id);
      return { id: c.id, trecho: m ? trechoDe(m.achado, termo) : null, trecho_em: m?.criado_em ?? null, trecho_mensagem_id: m?.mensagem_id ?? null };
    }),
  };
}
