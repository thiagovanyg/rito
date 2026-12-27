// Importar um modelo de quadros (E06 do plano): um arquivo JSON descreve campos, quadros, fases, formulários e
// automações, ligados por NOME (o arquivo não sabe os números do banco). Só o responsável importa.
//
// Nada é gravado "por fora": cada item é criado pelas próprias rotas dos quadros, cargos e automações (mesmas
// conferências e auditoria), numa única transação. Qualquer erro desfaz tudo; a prévia ("simular") é a importação
// inteira desfeita no fim. As automações nascem sempre desligadas. Formato: api/modelos/exemplo-quadros.json.
import { linhas, transacao } from './db.js';
import { booleano, falha } from './http.js';
import { exigirDono } from './auth.js';
import { registrarAuditoria } from './auditoria.js';
import { MODELOS as MODELOS_DE_CARGO, rotasCargos } from './cargos.js';
import { rotasFluxos } from './rotas-fluxos.js';
import { rotasAutomacoes } from './rotas-automacoes.js';

const FORMATO = 'rito-modelo-quadros';
const DESFAZER = Symbol('prévia: desfazer');
const minusculas = (s) => String(s || '').trim().toLowerCase();

function lista(v, oque, max) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v) || v.length > max || v.some((x) => x === null || x === undefined)) falha(400, `${oque}: envie uma lista com até ${max} itens.`);
  return v;
}

/** Diz em que parte do arquivo o erro aconteceu. */
async function em(onde, fn) {
  try { return await fn(); } catch (e) {
    if (e.status && !e.onde) { e.onde = onde; e.message = `${onde}: ${e.message}`; }
    throw e;
  }
}

async function importar(modelo, req, u) {
  const chamar = async (rotas, metodo, caminho, corpo) => {
    const pedido = Object.create(req, { method: { value: metodo } });
    const r = await rotas(pedido, caminho, corpo, u, new URLSearchParams());
    if (!r) falha(500, `Rota não encontrada: ${metodo} ${caminho}`);
    return r[1];
  };
  const resumo = { quadros: [], campos_novos: 0, campos_reaproveitados: 0, cargos_criados: [], avisos: [] };

  const quadros = lista(modelo.quadros, 'Quadros', 20);
  if (!quadros.length && !(Array.isArray(modelo.campos) && modelo.campos.length)) falha(400, 'O modelo não tem nenhum quadro nem campo.'); // só campos (de cliente e de processo, E09) também vale
  const nomes = new Set((await linhas('SELECT nome FROM fluxos')).map((f) => minusculas(f.nome)));
  for (const q of quadros) {
    const n = minusculas(q.nome);
    if (nomes.has(n)) falha(409, `Já existe um quadro chamado "${String(q.nome).trim()}". Nada foi importado.`);
    nomes.add(n);
  }

  // campos: um catálogo só; chave igual e tipo igual reaproveita o campo que já existe
  const campos = new Map((await linhas('SELECT id, chave, tipo, rotulo, opcoes, alvo FROM fluxo_campos')).map((c) => [c.chave, c]));
  const doModelo = new Set();
  for (const c of lista(modelo.campos, 'Campos', 400)) {
    await em(`Campo "${String(c.rotulo || c.chave).slice(0, 60)}"`, async () => {
      if (!c.chave) falha(400, 'Falta a chave.');
      if (doModelo.has(c.chave)) falha(400, 'Campo repetido no arquivo.');
      doModelo.add(c.chave);
      const atual = campos.get(c.chave);
      if (atual) {
        if (atual.tipo !== c.tipo) falha(409, `Já existe o campo "${atual.rotulo}" com essa chave e outro tipo (${atual.tipo}).`);
        if (atual.alvo !== (c.alvo || 'cartao')) falha(409, `Já existe o campo "${atual.rotulo}" com essa chave para outro uso (${atual.alvo}).`);
        resumo.campos_reaproveitados++;
        if (c.opcoes?.some((o) => !atual.opcoes?.lista?.includes(o))) resumo.avisos.push(`O campo "${atual.rotulo}" já existia e não tem todas as opções do arquivo: confira as opções.`);
        return;
      }
      const { campo } = await chamar(rotasFluxos, 'POST', '/api/fluxo-campos',
        { chave: c.chave, rotulo: c.rotulo, tipo: c.tipo, ajuda: c.ajuda, alvo: c.alvo, opcoes: c.opcoes ? { lista: c.opcoes } : undefined });
      if (campo.chave !== c.chave) falha(400, 'Chave inválida (use letras minúsculas, números e _).');
      campos.set(campo.chave, campo);
      resumo.campos_novos++;
    });
  }
  const campo = (chave) => campos.get(chave) || falha(400, `Campo não declarado no modelo: ${String(chave).slice(0, 60)}.`);

  // cargos que veem os quadros restritos: os que faltam são criados a partir dos cargos prontos (ninguém é atribuído)
  const cargos = new Map((await linhas('SELECT id, nome FROM cargos')).map((c) => [minusculas(c.nome), c.id]));
  async function cargo(nome) {
    if (cargos.has(minusculas(nome))) return cargos.get(minusculas(nome));
    const pronto = MODELOS_DE_CARGO.find((m) => minusculas(m.nome) === minusculas(nome));
    if (!pronto) falha(400, `O cargo "${String(nome).slice(0, 60)}" não existe. Crie em Cargos e importe de novo.`);
    const { cargo: novo } = await chamar(rotasCargos, 'POST', '/api/cargos', pronto);
    cargos.set(minusculas(nome), novo.id);
    resumo.cargos_criados.push(novo.nome);
    return novo.id;
  }

  const itensDe = (itens) => lista(itens, 'Formulário', 200).map((item) => {
    const i = typeof item === 'string' ? { campo: item } : item;
    const se = i.visivel_se;
    return { campo_id: campo(i.campo).id, obrigatorio: i.obrigatorio === true, grupo: i.grupo,
      visivel_se: se ? { campo_id: campo(se.campo).id, operador: se.operador, valor: se.valor } : null };
  });

  // primeiro todos os quadros e fases; as automações vêm depois porque apontam de um quadro para outro
  const criados = [];
  for (const q of quadros) {
    await em(`Quadro "${String(q.nome).slice(0, 60)}"`, async () => {
      const ids = [];
      for (const nome of lista(q.cargos, 'Cargos', 20)) ids.push(await cargo(nome));
      const { fluxo } = await chamar(rotasFluxos, 'POST', '/api/fluxos', { nome: q.nome, descricao: q.descricao, cor: q.cor,
        setor: q.setor, config: { cargos: ids, motivos_de_perda: q.motivos_de_perda || [], campo_valor: q.campo_valor || null } });
      const fases = new Map();
      const marcas = { fases_ganho: [], fases_perda: [] };
      for (const f of lista(q.fases, 'Fases', 40)) {
        await em(`Quadro "${String(q.nome).slice(0, 60)}", fase "${String(f.nome).slice(0, 60)}"`, async () => {
          if (fases.has(minusculas(f.nome))) falha(400, 'Fase repetida neste quadro.');
          const { fase } = await chamar(rotasFluxos, 'POST', `/api/fluxos/${fluxo.id}/fases`,
            { nome: f.nome, descricao: f.descricao, cor: f.cor, conclusao: f.conclusao, prazo_dias: f.prazo_dias, exige: f.exige });
          fases.set(minusculas(f.nome), fase.id);
          if (f.ganho) marcas.fases_ganho.push(fase.id);
          if (f.perda) marcas.fases_perda.push(fase.id);
          if (f.formulario?.length) {
            await chamar(rotasFluxos, 'PUT', `/api/fluxos/${fluxo.id}/formularios`, { fase_id: fase.id, itens: itensDe(f.formulario) });
          }
        });
      }
      if (!fases.size) falha(400, 'O quadro precisa de pelo menos uma fase.');
      if (marcas.fases_ganho.length || marcas.fases_perda.length) {
        await chamar(rotasFluxos, 'PATCH', `/api/fluxos/${fluxo.id}`, { config: marcas });
      }
      if (q.formulario_inicial?.length) {
        await chamar(rotasFluxos, 'PUT', `/api/fluxos/${fluxo.id}/formularios`, { fase_id: null, itens: itensDe(q.formulario_inicial) });
      }
      criados.push({ q, id: fluxo.id });
      resumo.quadros.push({ nome: fluxo.nome, fases: fases.size, automacoes: 0 });
    });
  }

  // nomes → números, para as automações (vale também quadro que o escritório já tinha)
  const fluxos = new Map((await linhas('SELECT id, nome FROM fluxos')).map((f) => [minusculas(f.nome), f.id]));
  const todasFases = await linhas('SELECT id, fluxo_id, nome FROM fluxo_fases');
  const quadroId = (nome) => fluxos.get(minusculas(nome)) || falha(400, `Quadro não encontrado: ${String(nome).slice(0, 60)}.`);
  const faseId = (fluxoId, nome) => todasFases.find((f) => f.fluxo_id === fluxoId && minusculas(f.nome) === minusculas(nome))?.id
    || falha(400, `Fase não encontrada: ${String(nome).slice(0, 60)}.`);

  function traduzir({ quadro, fase, ...resto }, fluxoAtual) {
    const destino = quadro ? quadroId(quadro) : fluxoAtual;
    return { ...resto, ...(quadro ? { fluxo_id: destino } : {}), ...(fase ? { fase_id: faseId(destino, fase) } : {}) };
  }

  for (const [n, { q, id }] of criados.entries()) {
    for (const a of lista(q.automacoes, 'Automações', 50)) {
      await em(`Quadro "${q.nome}", automação "${String(a.nome).slice(0, 80)}"`, async () => {
        const gatilho = traduzir(a.gatilho || {}, id);
        const acoes = lista(a.acoes, 'Ações', 20).map((x) => traduzir(x, id));
        // endereços e números de fora não vêm em arquivo: isso se configura pela tela
        if (gatilho.tipo === 'webhook' || acoes.some((x) => x.tipo === 'webhook' || x.tipo === 'whatsapp')) {
          falha(400, 'O modelo não aceita automação de WhatsApp nem de outro sistema. Crie pela tela.');
        }
        await chamar(rotasAutomacoes, 'POST', '/api/automacoes',
          { fluxo_id: id, nome: a.nome, descricao: a.descricao, gatilho, condicoes: a.condicoes, acoes, ativa: false });
        resumo.quadros[n].automacoes++;
      });
    }
  }
  resumo.avisos.push(...lista(modelo.avisos, 'Avisos', 30).map((x) => String(x).slice(0, 500)));
  return resumo;
}

export async function rotasModeloQuadros(req, caminho, corpo, u) {
  if (caminho !== '/api/fluxos/modelo' || req.method !== 'POST') return null;
  exigirDono(u);
  const modelo = corpo.modelo;
  if (!modelo || typeof modelo !== 'object' || modelo.formato !== FORMATO || modelo.versao !== 1) {
    falha(400, 'Este arquivo não é um modelo de quadros do Rito.');
  }
  const simular = booleano(corpo.simular, false);
  let resumo;
  try {
    await transacao(async () => {
      resumo = await importar(modelo, req, u);
      if (simular) throw DESFAZER;
    });
  } catch (e) { if (e !== DESFAZER) throw e; }
  if (!simular) {
    await registrarAuditoria({ usuario: u, acao: 'fluxo.importar_modelo', entidade: 'fluxo', req,
      depois: { quadros: resumo.quadros.map((q) => q.nome), campos: resumo.campos_novos } });
  }
  return [simular ? 200 : 201, { ...resumo, simulado: simular }];
}
