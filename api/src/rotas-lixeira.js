// Excluir conversas do WhatsApp, lixeira e contatos ignorados (src/wa-lixeira.js). Quem pode é decidido aqui:
//   números do escritório: excluem dono, advogado e assistente (dentro do alcance do cargo); lixeira, restaurar, apagar agora e
//   ignorados são só do dono. Número pessoal: tudo, e só, a própria pessoa, com qualquer papel ou cargo.
import { comLixeira, comoRotina, linha, linhas, query } from './db.js';
import { falha, inteiro, booleano } from './http.js';
import { comCargo, conversaNoAlcance, pode } from './cargos.js';
import { numeroPessoal } from './wa-pessoal.js';
import { DIAS_NA_LIXEIRA, apagarDeVez, auditar, contatoIgnorado, ehPessoal, excluirConversas, lembretesPendentes, podeIgnorar, restaurarConversa } from './wa-lixeira.js';
import { cartoesDaConversa, historicoDisponivel } from './wa-historico.js';

const EXCLUEM = ['dono', 'advogado', 'assistente'];
/** exclui conversas dos números do escritório? (as do próprio número pessoal, todo mundo exclui) */
export const excluiDoEscritorio = (u) => EXCLUEM.includes(u.papel) && (!comCargo(u) || pode(u.cargo.permissoes, 'whatsapp', 'apagar'));

const MOTIVO_NAO_ACHOU = 'Conversa não encontrada.';
/** separa o que a pessoa pode excluir do que não pode. O banco já não mostra a de número pessoal de outra pessoa. */
async function conferir(ids, u) {
  const convs = []; const recusadas = [];
  for (const id of ids) {
    const conv = await linha('SELECT * FROM wa_conversas WHERE id = $1', [id]);
    if (!conv || !(await conversaNoAlcance(u, conv))) { recusadas.push({ id, motivo: MOTIVO_NAO_ACHOU }); continue; }
    if (!(await ehPessoal(conv)) && !excluiDoEscritorio(u)) falha(403, 'Seu acesso não permite excluir conversas do escritório.');
    if (conv.exclusao_pedida_em) { recusadas.push({ id, motivo: 'A exclusão desta conversa já está em andamento.' }); continue; }
    convs.push(conv);
  }
  return { convs, recusadas };
}

function lerIds(corpo) {
  if (!Array.isArray(corpo?.ids) || !corpo.ids.length || corpo.ids.length > 200) falha(400, 'ids: lista de 1 a 200 conversas.');
  return [...new Set(corpo.ids.map((x) => inteiro(x, { campo: 'a conversa', min: 1, obrigatorio: true })))];
}

// na lixeira: a do número pessoal é da pessoa; as outras, do dono
async function daLixeira(id, u) {
  const conv = await comLixeira(() => linha('SELECT * FROM wa_conversas WHERE id = $1 AND excluida_em IS NOT NULL', [id]));
  if (!conv) falha(404, 'Esta conversa não está na lixeira.');
  if (!(await ehPessoal(conv)) && u.papel !== 'dono') falha(404, 'Esta conversa não está na lixeira.');
  return conv;
}

export async function rotasLixeira(req, caminho, corpo, u) {
  if (!/^\/api\/whatsapp\/(lixeira|ignorados)(\/|$)/.test(caminho)) return null;
  const m = req.method;
  let r;

  // o que a tela de confirmação precisa dizer
  if (caminho === '/api/whatsapp/lixeira/conferir' && m === 'POST') {
    const { convs, recusadas } = await conferir(lerIds(corpo), u);
    const ate = convs.length ? (await linha('SELECT max(id) AS id FROM wa_mensagens WHERE conversa_id = ANY($1::int[])', [convs.map((c) => c.id)])).id : null;
    let comCartao = 0; let pessoais = 0; let pessoaisComCartao = 0; let lembretes = 0;
    for (const c of convs) {
      const cartao = (await comoRotina(() => cartoesDaConversa(c))).length > 0;
      const pessoal = await ehPessoal(c);
      comCartao += cartao; pessoais += pessoal; pessoaisComCartao += cartao && pessoal;
      lembretes += (await lembretesPendentes(c)).length;
    }
    return [200, { conversas: convs.length, com_cartao: comCartao, pessoais, pessoais_com_cartao: pessoaisComCartao, lembretes, dias: DIAS_NA_LIXEIRA,
      pode_ignorar: convs.length === 1 && await podeIgnorar(convs[0]), historico_disponivel: historicoDisponivel(), ate_mensagem: ate, recusadas }];
  }

  if (caminho === '/api/whatsapp/lixeira' && m === 'POST') {
    const { convs, recusadas } = await conferir(lerIds(corpo), u);
    const ignorar = booleano(corpo.ignorar, false);
    if (ignorar && (convs.length !== 1 || !(await podeIgnorar(convs[0])))) falha(409, 'Só dá para ignorar um contato por vez, e nunca um cliente, um contato do escritório ou uma conversa com cartão.');
    const ateMensagem = corpo.ate_mensagem ? inteiro(corpo.ate_mensagem, { campo: 'a última mensagem vista', min: 1 }) : null;
    const feito = await excluirConversas(convs, u, { ignorarContato: ignorar, ateMensagem, req });
    return [200, { ...feito, recusadas: [...recusadas, ...feito.recusadas] }];
  }

  if (caminho === '/api/whatsapp/lixeira' && m === 'GET') {
    const conversas = await comLixeira(() => linhas(`SELECT c.id, c.nome, c.numero, c.canal, c.numero_id, n.nome AS numero_nome, coalesce(n.funcao = 'pessoal', false) AS pessoal, cl.nome AS cliente_nome,
        c.excluida_em, q.nome AS excluida_por_nome, c.excluida_em + make_interval(days => $2) AS apagar_em,
        (SELECT count(*)::int FROM wa_mensagens w WHERE w.conversa_id = c.id) AS mensagens
      FROM wa_conversas c LEFT JOIN wa_numeros n ON n.id = c.numero_id LEFT JOIN usuarios q ON q.id = c.excluida_por LEFT JOIN clientes cl ON cl.id = c.cliente_id
      WHERE c.excluida_em IS NOT NULL AND ($1 OR n.funcao = 'pessoal') ORDER BY c.excluida_em DESC, c.id DESC LIMIT 500`, [u.papel === 'dono', DIAS_NA_LIXEIRA]));
    return [200, { conversas, dias: DIAS_NA_LIXEIRA }];
  }

  if ((r = caminho.match(/^\/api\/whatsapp\/lixeira\/(\d+)\/restaurar$/)) && m === 'POST') {
    await restaurarConversa(await daLixeira(Number(r[1]), u), u, { req });
    return [200, { ok: true }];
  }

  // pedido do titular: não espera os 30 dias
  if ((r = caminho.match(/^\/api\/whatsapp\/lixeira\/(\d+)$/)) && m === 'DELETE') {
    const conv = await daLixeira(Number(r[1]), u);
    if (!(await apagarDeVez(conv.id))) falha(404, 'Esta conversa não está na lixeira.');
    await auditar(u, 'lixeira_apagar_agora', conv.numero_id, 1, { req });
    return [200, { ok: true }];
  }

  // fechar o aviso de que uma exclusão não deu certo
  if ((r = caminho.match(/^\/api\/whatsapp\/lixeira\/(\d+)\/aviso$/)) && m === 'DELETE') {
    const { convs } = await conferir([Number(r[1])], u);
    if (!convs.length) falha(404, MOTIVO_NAO_ACHOU);
    await query('UPDATE wa_conversas SET exclusao_aviso = NULL WHERE id = $1 AND exclusao_pedida_em IS NULL', [convs[0].id]);
    return [200, { ok: true }];
  }

  // ---------- contatos ignorados ----------
  if (caminho === '/api/whatsapp/ignorados' && m === 'GET') {
    const lista = await linhas(`SELECT i.id, i.jid, i.numero_id, i.nome, i.numero, n.nome AS numero_nome, n.funcao = 'pessoal' AS pessoal, i.mensagens, i.ultima_em, i.criado_em
      FROM wa_ignorados i JOIN wa_numeros n ON n.id = i.numero_id WHERE $1 OR n.funcao = 'pessoal' ORDER BY i.criado_em DESC, i.id DESC LIMIT 500`, [u.papel === 'dono']);
    const ignorados = [];
    // virou cliente ou contato do escritório desde então: sai da lista aqui também, sem esperar a próxima mensagem
    for (const { jid, ...i } of lista) if (await contatoIgnorado({ numeroId: i.numero_id, jid, numero: i.numero, contar: false })) ignorados.push(i);
    return [200, { ignorados }];
  }
  if ((r = caminho.match(/^\/api\/whatsapp\/ignorados\/(\d+)$/)) && m === 'DELETE') {
    const i = await linha('SELECT id, numero_id FROM wa_ignorados WHERE id = $1', [Number(r[1])]);
    if (!i || (!(await numeroPessoal(i.numero_id)) && u.papel !== 'dono')) falha(404, 'Contato ignorado não encontrado.');
    await query('DELETE FROM wa_ignorados WHERE id = $1', [i.id]);
    await auditar(u, 'ignorado_desfazer', i.numero_id, 1, { req });
    return [200, { ok: true }];
  }
  return null;
}
