import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SEM_PENDENCIAS, TELAS, caixinhaDaSecao, caixinhas, contarPrazos, itemDaTela, itensDoMenu, montarMenu, pode, secaoTemItem, telaDoEndereco, telaPermitida,
  type SecaoDestino,
} from './menu.ts';
import { cargoPode, podeFaturar, verFaturamento } from './permissoes.ts';

// os cinco papéis, como a API os entrega (api/src/auth.js, PAPEIS)
type Papel = 'dono' | 'advogado' | 'assistente' | 'estagiario' | 'secretaria';
const FLAGS: Record<Papel, [juridico: boolean, advogado: boolean, admin: boolean]> = {
  dono: [true, true, true], advogado: [true, true, false], assistente: [true, true, false],
  estagiario: [true, false, false], secretaria: [false, false, false],
};
type Sessao = Parameters<typeof montarMenu>[0];
function sessao(papel: Papel, extra: { faturamento?: string[]; modulos?: Record<string, string[]> } = {}): Sessao {
  const [juridico, advogado, admin] = FLAGS[papel];
  return {
    usuario: { id: 1, nome: 'Pessoa', email: 'p@exemplo.test', papel, papel_rotulo: papel, oab: null },
    conta: { id: 1, nome: 'Escritório' },
    permissoes: { juridico, advogado, admin, aprova: false, processos: 'todos', faturamento: extra.faturamento ?? [] },
    cargo: extra.modulos ? { id: 9, nome: 'Cargo', cor: '#000000', nivel: 1, permissoes: { modulos: extra.modulos, especiais: [], alcance: 'meus' } } : null,
  } as Sessao;
}
const PAPEIS = Object.keys(FLAGS) as Papel[];
const CENARIOS: Array<[string, Sessao]> = [
  ...PAPEIS.map((p): [string, Sessao] => [p, sessao(p)]),
  ['advogado que fatura', sessao('advogado', { faturamento: ['faturar'] })],
  ['recepção só com clientes e agenda', sessao('secretaria', { modulos: { clientes: ['ver'], agenda: ['ver'] } })],
  ['estagiário sem processos nem peças', sessao('estagiario', { modulos: { radar: ['ver'], documentos: ['ver'], intimacoes: ['ver'] } })],
];

// ---------------------------------------------------------------- o menu de antes (App.tsx até o passo 1)
type Modulo = Parameters<typeof cargoPode>[1];
const sim = () => true;
const jur = (s: Sessao) => s.permissoes.juridico;
const adv = (s: Sessao) => s.permissoes.advogado;
const adm = (s: Sessao) => s.permissoes.admin;
const ANTES: Record<string, [regra: (s: Sessao) => boolean, modulo: Modulo | null, agora: SecaoDestino]> = {
  radar: [sim, 'radar', 'radar'], whatsapp: [sim, 'whatsapp', 'whatsapp'], assistente: [sim, 'whatsapp', 'assistente'],
  agenda: [sim, 'agenda', 'agenda'], procedimentos: [sim, 'fluxos', 'procedimentos'], clientes: [sim, 'clientes', 'clientes'],
  contatos: [sim, 'clientes', 'contatos'], documentos: [sim, 'documentos', 'documentos'], campanhas: [sim, 'clientes', 'campanhas'],
  processos: [jur, 'processos', 'processos'], prazos: [jur, 'processos', 'prazos'], intimacoes: [jur, 'intimacoes', 'intimacoes'],
  pecas: [jur, 'pecas', 'pecas'], bases: [adv, 'processos', 'bases'], peticoes: [jur, 'pecas', 'peticoes'],
  jurisprudencia: [jur, 'pecas', 'jurisprudencia'], agentes: [jur, 'pecas', 'agentes'], paineis: [adv, 'relatorios', 'paineis'],
  jurimetria: [adv, 'relatorios', 'jurimetria'], financeiro: [sim, 'financeiro', 'financeiro'],
  honorarios: [(s) => s.permissoes.admin || podeFaturar(s), 'financeiro', 'honorarios'], despesas: [sim, 'financeiro', 'despesas'],
  faturamento: [verFaturamento, 'financeiro', 'faturamento'], relatorios: [sim, 'relatorios', 'relatorios'],
  equipes: [sim, 'equipe', 'equipes'], equipe: [adm, 'equipe', 'equipe'], cargos: [adm, 'equipe', 'cargos'],
  auditoria: [adm, 'equipe', 'auditoria'], chat: [sim, 'chat', 'chat'], configuracoes: [sim, null, 'configuracoes'],
};
const via = (s: Sessao, id: string) => ANTES[id][0](s) && (!ANTES[id][1] || cargoPode(s, ANTES[id][1]!));

const ENDERECOS_ANTIGOS = [...Object.keys(ANTES), 'horas', 'integracoes', 'pedagio', 'atendimento-whatsapp', 'conexoes'];

test('todo endereço antigo continua sendo uma tela, com ou sem barra e com o que vier depois', () => {
  for (const id of ENDERECOS_ANTIGOS) {
    for (const hash of [`#${id}`, `#/${id}`, `#${id}?processo=3`]) assert.equal(telaDoEndereco(hash), id, hash);
  }
  assert.equal(telaDoEndereco('#integracoes?google=ok'), 'integracoes');
  for (const nao of ['', '#', '#nada', '#toString', '#constructor']) assert.equal(telaDoEndereco(nao), null, nao);
});

test('nenhuma permissão muda: cada tela antiga abre para quem abria, e só para quem abria', () => {
  for (const [nome, s] of CENARIOS) {
    for (const [id, [, , agora]] of Object.entries(ANTES)) {
      assert.equal(pode(s, agora), via(s, id), `${nome}: ${id}`);
      // o endereço abre a própria tela; sem acesso, cai em outra que a pessoa vê
      const aberta = telaPermitida(s, agora);
      if (via(s, id)) assert.equal(aberta, agora, `${nome}: ${id}`);
      else assert.ok(aberta !== agora && pode(s, aberta), `${nome}: ${id} abriu ${aberta}`);
    }
  }
});

/** tudo o que se alcança clicando no menu desta pessoa (itens e abas) */
const noMenu = (s: Sessao) => new Set(itensDoMenu(montarMenu(s, [{ id: 1, nome: 'Q', setor: 'comercial' }])).flatMap((i) => i.telas));
// telas que se alcançam por dentro de outra (botão ou aba interna)
const POR_DENTRO: Partial<Record<SecaoDestino, SecaoDestino>> = { peticoes: 'pecas', recebimentos: 'financeiro', despesas: 'financeiro', faturamento: 'financeiro' };

test('tudo o que a pessoa via continua alcançável pelo menu, e o menu não mostra o que ela não abre', () => {
  for (const [nome, s] of CENARIOS) {
    const menu = noMenu(s);
    for (const [id, [, , agora]] of Object.entries(ANTES)) {
      if (via(s, id)) assert.ok(menu.has(POR_DENTRO[agora] ?? agora), `${nome}: ${id} sumiu do menu`);
    }
    for (const tela of menu) assert.ok(pode(s, tela), `${nome}: o menu mostra ${tela} sem acesso`);
  }
});

test('o menu de cada papel', () => {
  const resumo = (p: Papel) => {
    const m = montarMenu(sessao(p), []);
    return [m.topo.map((i) => i.rotulo), ...m.secoes.map((s) => [s.rotulo, ...s.itens.map((i) => `${i.rotulo}: ${i.telas.join(' ')}`)]), m.base.map((i) => i.rotulo)];
  };
  assert.deepEqual(resumo('dono'), [
    ['Home', 'Dashboards', 'Agenda', 'Prazos e tarefas'],
    ['Escritório', 'Clientes: clientes', 'Processos: processos bases', 'Documentos e peças: documentos pecas modelos', 'Chat interno: chat'],
    ['Controladoria', 'Publicações: intimacoes'],
    ['Comercial', 'Atendimento: whatsapp mensagens-automaticas assistente contatos'],
    ['Operacional', 'Jurisprudência: jurisprudencia'],
    ['Financeiro', 'Visão geral: financeiro', 'Contratos e honorários: honorarios'],
    ['Administrativo', 'Gerenciar usuários: equipes equipe cargos auditoria', 'Quadros e automações: quadros', 'Integrações: integracoes',
      'Inteligência artificial: agentes ia-assistente ia-atendimento'],
    ['Configurações'],
  ]);
  const abas = (p: Papel, chave: string) => itensDoMenu(montarMenu(sessao(p), [])).find((i) => i.chave === chave)?.telas ?? [];
  for (const p of PAPEIS) assert.ok(!itensDoMenu(montarMenu(sessao(p), [])).some((i) => i.telas.includes('horas')), `${p}: Horas`);
  // secretaria: só Documentos, só Tarefas, sem jurídico
  assert.deepEqual(abas('secretaria', 'documentos'), ['documentos']);
  assert.deepEqual(abas('secretaria', 'prazos'), ['tarefas']);
  assert.deepEqual(abas('secretaria', 'processos'), []);
  assert.deepEqual(abas('secretaria', 'publicacoes'), []);
  assert.deepEqual(abas('secretaria', 'quadros'), []);
  assert.deepEqual(abas('secretaria', 'usuarios'), ['equipes']);
  assert.deepEqual(abas('estagiario', 'processos'), ['processos']);
  assert.deepEqual(abas('estagiario', 'dashboards'), ['relatorios', 'campanhas']);
  // assistente jurídico: o mesmo menu do advogado
  assert.deepEqual(montarMenu(sessao('assistente'), []), montarMenu(sessao('advogado'), []));
});

test('Horas fica escondida, mas o endereço antigo não quebra: cai no Financeiro', () => {
  const s = sessao('dono');
  assert.equal(pode(s, 'horas'), false);
  assert.equal(telaPermitida(s, 'horas'), 'horas');
  assert.equal(itemDaTela(montarMenu(s, []), 'horas')?.chave, 'financeiro');
  assert.notEqual(telaPermitida(sessao('secretaria', { modulos: { agenda: ['ver'] } }), 'horas'), 'horas');
});

test('endereços que mudaram de lugar marcam o item certo do menu', () => {
  const m = montarMenu(sessao('dono'), []);
  const onde: Array<[SecaoDestino, string]> = [
    ['bases', 'processos'], ['peticoes', 'documentos'], ['drive', 'documentos'], ['campanhas', 'dashboards'], ['jurimetria', 'dashboards'],
    ['contatos', 'atendimento'], ['atendimento-whatsapp', 'atendimento'], ['prazos', 'prazos'], ['despesas', 'financeiro'], ['recebimentos', 'financeiro'],
    ['faturamento', 'financeiro'], ['conexoes', 'integracoes'], ['pedagio', 'configuracoes'], ['equipe', 'usuarios'],
  ];
  for (const [tela, chave] of onde) assert.equal(itemDaTela(m, tela)?.chave, chave, tela);
  assert.equal(itemDaTela(m, 'conta'), null);
});

test('quadro novo entra na seção do setor dele; jurídico aparece em Operacional', () => {
  const quadros = [
    { id: 1, nome: 'CRM comercial', setor: 'comercial' }, { id: 2, nome: 'Monitoramento', setor: 'controladoria' },
    { id: 3, nome: 'Peticionamento', setor: 'juridico' }, { id: 4, nome: 'Rotinas', setor: 'operacional' },
  ];
  const de = (s: Sessao, chave: string) => montarMenu(s, quadros).secoes.find((x) => x.chave === chave)?.itens.map((i) => i.rotulo) ?? [];
  const dono = sessao('dono');
  assert.deepEqual(de(dono, 'controladoria'), ['Publicações', 'Monitoramento']);
  assert.deepEqual(de(dono, 'comercial'), ['Atendimento', 'CRM comercial']);
  assert.deepEqual(de(dono, 'operacional'), ['Peticionamento', 'Rotinas', 'Jurisprudência']);
  // a secretaria não tem Publicações nem Jurisprudência, mas vê os quadros que a API entregar a ela
  assert.deepEqual(de(sessao('secretaria'), 'controladoria'), ['Monitoramento']);
  assert.deepEqual(de(sessao('secretaria'), 'operacional'), ['Peticionamento', 'Rotinas']);
  // sem o módulo de quadros no cargo, nenhum quadro
  assert.deepEqual(de(sessao('secretaria', { modulos: { agenda: ['ver'] } }), 'operacional'), []);
  // o item marcado é o do quadro aberto; sem escolha, o primeiro do menu
  const m = montarMenu(dono, quadros);
  assert.equal(itemDaTela(m, 'procedimentos', 3)?.quadro, 3);
  assert.equal(itemDaTela(m, 'procedimentos')?.quadro, 2);
});

test('caixinhas: vermelha só com prazo atrasado ou de hoje; sem resposta, nenhum número', () => {
  const s = sessao('dono');
  assert.deepEqual(caixinhas(s, SEM_PENDENCIAS), {});
  assert.deepEqual(caixinhas(s, { prazos: { urgentes: 0, proximos: 0 }, publicacoes: 0, atendimento: 0, chat: 0 }), {});
  const prazos = contarPrazos(['2026-12-20', '2026-12-24', '2026-12-25', '2026-12-31', '2027-02-01'].map((vencimento) => ({ vencimento })), '2026-12-24');
  assert.deepEqual(prazos, { urgentes: 2, proximos: 2 });
  const cheio = caixinhas(s, { prazos, publicacoes: 3, atendimento: 1, chat: null });
  assert.deepEqual([cheio.prazos.n, cheio.prazos.urgente], [2, true]);
  assert.deepEqual([cheio.publicacoes.n, cheio.publicacoes.urgente], [3, false]);
  assert.equal(cheio.chat, undefined);
  const semAtraso = caixinhas(s, { ...SEM_PENDENCIAS, prazos: { urgentes: 0, proximos: 4 } });
  assert.deepEqual([semAtraso.prazos.n, semAtraso.prazos.urgente], [4, false]);
  // quem não vê prazos não recebe número de prazos
  assert.equal(caixinhas(sessao('secretaria'), { ...SEM_PENDENCIAS, prazos }).prazos, undefined);
  // seção recolhida soma o que está dentro
  const controladoria = montarMenu(s, []).secoes.find((x) => x.chave === 'controladoria')!;
  assert.deepEqual(caixinhaDaSecao(controladoria, cheio), { n: 3, urgente: false, titulo: '3 publicações não lidas' });
});

test('toda tela tem nome', () => {
  for (const [id, t] of Object.entries(TELAS)) assert.ok(t.rotulo.length > 0, id);
});

test('seção recolhida: sabe quando a tela aberta está dentro dela', () => {
  const menu = montarMenu(sessao('dono'), [{ id: 7, nome: 'Monitoramento', setor: 'controladoria' }]);
  const secao = (c: string) => menu.secoes.find((x) => x.chave === c)!;
  const ativo = itemDaTela(menu, 'procedimentos', 7)!.chave;
  assert.equal(secaoTemItem(secao('controladoria'), ativo), true);
  assert.equal(secaoTemItem(secao('operacional'), ativo), false);
  assert.equal(secaoTemItem(secao('controladoria'), null), false);
});
