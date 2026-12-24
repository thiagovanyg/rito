import test from 'node:test';
import assert from 'node:assert/strict';

// um navegador de mentira, só com o que lib/quadros.ts usa: endereço, histórico e avisos
const historico = ['https://exemplo.test/#radar'];
const avisos: unknown[] = [];
const local = () => new URL(historico[historico.length - 1]);
Object.assign(globalThis, {
  window: {
    get location() { return local(); },
    history: {
      pushState: (_: unknown, __: string, url: URL) => { historico.push(url.href); },
      replaceState: () => assert.fail('trocar de quadro não pode apagar o passo anterior do histórico'),
    },
    dispatchEvent: (e: CustomEvent) => { avisos.push(e.detail); return true; },
  },
});
const { irParaQuadro, quadroDoEndereco } = await import('./quadros.ts');

test('cada quadro aberto é um passo do histórico, já com o endereço da tela', () => {
  irParaQuadro(10);
  irParaQuadro(15);
  assert.deepEqual(historico.map((h) => h.replace('https://exemplo.test/', '')), ['#radar', '?quadro=10#procedimentos', '?quadro=15#procedimentos']);
  assert.equal(quadroDoEndereco(), 15);
  historico.pop(); // voltar
  assert.equal(quadroDoEndereco(), 10);
});

test('abrir de novo o quadro que já está aberto avisa a tela, mas não enche o histórico', () => {
  const antes = historico.length;
  avisos.length = 0;
  irParaQuadro(10);
  assert.equal(historico.length, antes);
  assert.deepEqual(avisos, [10]);
});
