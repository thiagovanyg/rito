// O nome do que foi mexido, para a tela da Auditoria. A trilha guarda só o número do item (LGPD: nome de pessoa não fica
// gravado num registro que não se apaga); o nome é buscado na hora de mostrar. Item apagado ou anonimizado: sem nome.
import { linhas } from './db.js';
import { naoPessoal } from './wa-pessoal.js';

const POR_ID = (tabela, nome) => `SELECT id, ${nome} AS nome FROM ${tabela} WHERE id = ANY($1::int[])`;
const COM_CLIENTE = (tabela, texto) => `SELECT x.id, concat_ws(' · ', c.nome, nullif(${texto}, '')) AS nome FROM ${tabela} x LEFT JOIN clientes c ON c.id = x.cliente_id WHERE x.id = ANY($1::int[])`;
const PROCESSO = POR_ID('processos', 'numero_cnj');
const PESSOA = POR_ID('usuarios', 'nome');
const SETOR = POR_ID('wa_setores', 'nome');

const CONSULTAS = {
  cliente: POR_ID('clientes', 'nome'), processo: PROCESSO, processos: PROCESSO, prazo: POR_ID('prazos', 'descricao'),
  card: POR_ID('cards', 'titulo'), usuarios: PESSOA, equipe: PESSOA, setor: SETOR, wa_setor: SETOR,
  documento: POR_ID('documentos_arquivos', 'titulo'), honorario: COM_CLIENTE('honorarios', 'x.descricao'), fatura: COM_CLIENTE('faturas', 'x.numero::text'),
  caso: COM_CLIENTE('casos', 'x.titulo'), pecas: POR_ID('pecas', 'titulo'), peticoes: POR_ID('peticoes', 'titulo'), peticao: POR_ID('peticoes', 'titulo'),
  fluxo: POR_ID('fluxos', 'nome'), fluxo_campo: POR_ID('fluxo_campos', 'rotulo'), automacao: POR_ID('automacoes', 'nome'), agentes: POR_ID('agentes', 'nome'),
  despesa: POR_ID('despesas', 'descricao'), wa_numero: POR_ID('wa_numeros', 'nome'), fonte_publicacao: POR_ID('fontes_publicacao', 'nome'),
  coletor: POR_ID('coletores', 'nome'), categoria_profissional: POR_ID('categorias_profissionais', 'nome'), tabela_honorarios: POR_ID('tabelas_honorarios', 'nome'),
  tipos_atividade: POR_ID('tipos_atividade', 'nome'), tipos_despesa: POR_ID('tipos_despesa', 'nome'), intimacao: POR_ID('intimacoes', 'numero_cnj'),
  wa_conversa: `SELECT w.id, coalesce(c.nome, l.nome, w.nome) AS nome FROM wa_conversas w LEFT JOIN clientes c ON c.id = w.cliente_id
    LEFT JOIN leads l ON l.id = w.lead_id WHERE w.id = ANY($1::int[]) AND ${naoPessoal('w')}`, // número pessoal: a trilha não diz com quem
};
export const ENTIDADES_COM_NOME = Object.keys(CONSULTAS);

const inteiros = (lista) => [...new Set(lista.filter((v) => /^\d{1,9}$/.test(String(v ?? ''))).map(Number))];

/** acrescenta `alvo` (o nome do item) e `nomes` ({ campo: nome }) para os números citados nos detalhes */
export async function comNomes(registros) {
  const CITADOS = { cliente_id: 'cliente', processo_id: 'processo', responsavel_id: 'usuarios', usuario_id: 'usuarios', equipe_id: 'setor', setor_id: 'setor', fluxo_id: 'fluxo' };
  const pedidos = new Map();
  const pedir = (tipo, ids) => { if (CONSULTAS[tipo]) pedidos.set(tipo, [...(pedidos.get(tipo) || []), ...ids]); };
  for (const r of registros) {
    pedir(r.entidade, [r.entidade_id]);
    for (const [campo, tipo] of Object.entries(CITADOS)) pedir(tipo, [r.antes?.[campo], r.depois?.[campo]]);
  }
  const nomes = new Map();
  for (const [tipo, ids] of pedidos) {
    const quais = inteiros(ids);
    nomes.set(tipo, new Map(quais.length ? (await linhas(CONSULTAS[tipo], [quais])).map((x) => [x.id, x.nome]) : []));
  }
  const nome = (tipo, id) => nomes.get(tipo)?.get(Number(id)) || null;
  return registros.map((r) => {
    const citados = {};
    for (const [campo, tipo] of Object.entries(CITADOS)) {
      for (const lado of ['antes', 'depois']) {
        const n = r[lado]?.[campo] != null && nome(tipo, r[lado][campo]);
        if (n) (citados[lado] ||= {})[campo] = n;
      }
    }
    return { ...r, alvo: nome(r.entidade, r.entidade_id), nomes: citados };
  });
}
