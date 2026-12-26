import test from 'node:test';
import assert from 'node:assert/strict';
import { aReembolsar, podeNaDespesa } from './despesas.ts';

const sessao = (papel: string, faturamento: string[] = [], modulos?: Record<string, string[]>) => ({
  usuario: { id: 1, papel }, permissoes: { processos: 'todos', faturamento }, cargo: modulos ? { permissoes: { modulos, especiais: [] } } : null,
}) as never;
const despesa = (x = {}) => ({ id: 9, usuario_id: 1, criado_por: 1, comprovante_id: null, situacao: 'aberto', pago_por: 'escritorio', reembolso_situacao: null, fatura_id: null, ...x }) as never;
const TUDO = ['ver', 'criar', 'editar', 'apagar'];

test('corrigir e excluir: só em aberto, de quem lançou ou de quem aprova as de todos', () => {
  const p = podeNaDespesa(sessao('advogado'), despesa());
  assert.deepEqual([p.corrigir, p.excluir, p.anexar], [true, true, true]);
  assert.equal(podeNaDespesa(sessao('advogado'), despesa({ usuario_id: 2, criado_por: 2 })).corrigir, false);
  assert.equal(podeNaDespesa(sessao('advogado', ['aprovar_horas']), despesa({ usuario_id: 2, criado_por: 2 })).corrigir, false);
  assert.equal(podeNaDespesa(sessao('advogado', ['aprovar_horas_todos']), despesa({ usuario_id: 2, criado_por: 2 })).corrigir, true);
  const aprovada = podeNaDespesa(sessao('dono'), despesa({ situacao: 'aprovado' }));
  assert.deepEqual([aprovada.corrigir, aprovada.excluir, aprovada.anexar], [false, false, true]);
});

test('cargo que só cria: mexe na que a própria pessoa lançou, e só nela', () => {
  const s = sessao('advogado', ['aprovar_horas_todos'], { financeiro: ['ver', 'criar'], documentos: TUDO });
  const p = podeNaDespesa(s, despesa());
  assert.deepEqual([p.corrigir, p.excluir, p.anexar], [true, true, true]);
  const outra = podeNaDespesa(s, despesa({ usuario_id: 2, criado_por: 2 }));
  assert.deepEqual([outra.corrigir, outra.excluir, outra.anexar], [false, false, false]);
  const emNomeDela = podeNaDespesa(s, despesa({ criado_por: 2 }));
  assert.equal(emNomeDela.corrigir, false, 'quem lançou foi outra pessoa');
  const soVe = podeNaDespesa(sessao('secretaria', [], { financeiro: ['ver'] }), despesa());
  assert.deepEqual([soVe.corrigir, soVe.excluir, soVe.anexar, soVe.abrirComprovante], [false, false, false, false]);
});

test('comprovante depois da revisão: anexa o que faltou, não troca o próprio', () => {
  for (const situacao of ['aprovado', 'glosado', 'faturado']) {
    assert.equal(podeNaDespesa(sessao('advogado'), despesa({ situacao })).anexar, true);
    assert.equal(podeNaDespesa(sessao('advogado'), despesa({ situacao, comprovante_id: 5 })).anexar, false);
  }
  assert.equal(podeNaDespesa(sessao('dono'), despesa({ situacao: 'aprovado', comprovante_id: 5 })).anexar, false);
  assert.equal(podeNaDespesa(sessao('dono'), despesa({ usuario_id: 2, criado_por: 2, situacao: 'aprovado', comprovante_id: 5 })).anexar, true);
  assert.equal(podeNaDespesa(sessao('advogado'), despesa({ comprovante_id: 5 })).anexar, true, 'em aberto ainda troca');
});

test('reabrir: revisor, nunca a própria (menos o dono), nem faturada ou já reembolsada', () => {
  const rev = sessao('advogado', ['aprovar_horas']);
  assert.equal(podeNaDespesa(rev, despesa({ usuario_id: 2, criado_por: 2, situacao: 'glosado' })).reabrir, true);
  assert.equal(podeNaDespesa(rev, despesa({ situacao: 'aprovado' })).reabrir, false);
  assert.equal(podeNaDespesa(sessao('dono'), despesa({ situacao: 'aprovado' })).reabrir, true);
  assert.equal(podeNaDespesa(rev, despesa({ usuario_id: 2, criado_por: 2, situacao: 'faturado', fatura_id: 3 })).reabrir, false);
  assert.equal(podeNaDespesa(rev, despesa({ usuario_id: 2, criado_por: 2, situacao: 'aprovado', pago_por: 'profissional', reembolso_situacao: 'pago' })).reabrir, false);
});

test('reembolso: só de despesa aprovada paga do bolso, e só quem fatura', () => {
  const d = { pago_por: 'profissional', reembolso_situacao: 'pendente' };
  assert.equal(aReembolsar(despesa({ ...d, situacao: 'aprovado' })), true);
  assert.equal(aReembolsar(despesa({ ...d, situacao: 'aberto' })), false);
  assert.equal(aReembolsar(despesa({ situacao: 'aprovado' })), false);
  assert.equal(podeNaDespesa(sessao('advogado', ['faturar']), despesa({ ...d, situacao: 'aprovado' })).reembolsar, true);
  assert.equal(podeNaDespesa(sessao('advogado'), despesa({ ...d, situacao: 'aprovado' })).reembolsar, false);
  assert.equal(podeNaDespesa(sessao('dono'), despesa({ ...d, situacao: 'aberto' })).reembolsar, false);
});
