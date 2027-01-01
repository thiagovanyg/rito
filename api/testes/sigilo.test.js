// Sigilo antes da IA (src/sigilo.js) e texto sem cara de IA (src/estilo-ia.js). Dados FICTÍCIOS (CPF/CNPJ de exemplo
// com dígito verificador válido, gerados para teste).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { marcadoresEm, ocultarPecas, ocultar, revelar, novoMapa, cpfValido, cnpjValido, ocultarConversa, soNomeAVista } from '../src/sigilo.js';

const TEXTO = 'Cliente Maria Exemplo, CPF 529.982.247-25 (também 52998224725), CNPJ 11.222.333/0001-81, e-mail maria@exemplo.test, '
  + 'tel (11) 98765-4321 e +5511987654321, CEP 01310-100, OAB/SP 123.456, RG nº 12.345.678-9, agência 1234 conta 56789-0, '
  + 'cartão 4111 1111 1111 1111, Pix 123e4567-e89b-12d3-a456-426614174000. '
  + 'Processo 0000832-35.2018.4.01.3202, valor R$ 15.000,00 em 04/12/2026, art. 523 do CPC. Número 12345678901 não é CPF.';

test('sigilo: documentos, contatos e contas viram marcadores; processo, valores, datas e artigos ficam', () => {
  assert.ok(cpfValido('529.982.247-25'));
  assert.ok(!cpfValido('12345678901'));
  assert.ok(cnpjValido('11.222.333/0001-81'));
  const mapa = novoMapa();
  const o = ocultar(TEXTO, mapa, { nomes: ['Maria Exemplo'] });
  for (const dado of ['529.982.247-25', '52998224725', '11.222.333', 'maria@exemplo.test', '98765-4321', '+5511987654321', '01310-100',
    '123.456', '12.345.678-9', '56789-0', '4111 1111', '123e4567', 'Maria Exemplo']) {
    assert.ok(!o.includes(dado), `não pode sair: ${dado}`);
  }
  for (const fica of ['0000832-35.2018.4.01.3202', 'R$ 15.000,00', '04/12/2026', 'art. 523', '12345678901']) assert.ok(o.includes(fica), `fica: ${fica}`);
  // o mesmo CPF (com e sem pontuação) vira o mesmo marcador
  assert.equal(o.match(/\[CPF_1\]/g).length, 2);
  assert.ok(!o.includes('[CPF_2]'));
  // volta: também quando a IA devolve o marcador sem colchetes
  const resposta = 'O cliente [NOME_1] (CPF_1) mora no CEP [CEP_1]; contato [EMAIL_1]. Marcador inexistente [CPF_9] fica.';
  assert.equal(revelar(resposta, mapa), 'O cliente Maria Exemplo (529.982.247-25) mora no CEP 01310-100; contato maria@exemplo.test. Marcador inexistente [CPF_9] fica.');
});

test('sigilo nas peças: nomes qualificados, formas curtas, endereços; o mesmo nome com e sem acento é a mesma pessoa', () => {
  const texto = `JOÃO CARLOS PEREIRA DA SILVA, brasileiro, casado, residente na Rua Dr. José Fictício, nº 123, apto 45, Bairro Inventado, Manaus/AM, CEP 69000-000.
Autor: MARIA INVENTADA DE SOUZA
RÉU CONDENO ao pagamento de R$ 15.000,00. João alegou vitória. A testemunha Pedro Exemplo Santos viu o acidente na Avenida Brasil, 100, às 10h.
O Banco Fictício recorreu em 04/12/2026 (art. 523 do CPC). O Município de Manaus foi ouvido. Processo 0000832-35.2018.4.01.3202.`;
  const mapa = novoMapa();
  const o = ocultarPecas(texto, mapa, { nomes: ['JOAO CARLOS PEREIRA DA SILVA', 'Banco Fictício S.A.', 'Município de Manaus'] });
  for (const dado of ['JOÃO', 'João', 'MARIA', 'Pedro', 'Banco Fictício', 'Rua Dr', 'José Fictício', 'apto 45', '69000-000', 'Avenida Brasil']) assert.ok(!o.includes(dado), `não pode sair: ${dado}\n${o}`);
  for (const fica of ['RÉU CONDENO', 'vitória', 'R$ 15.000,00', '04/12/2026', 'art. 523', 'Município de Manaus', '0000832-35.2018.4.01.3202', 'às 10h']) assert.ok(o.includes(fica), `fica: ${fica}\n${o}`);
  const joao = o.slice(0, o.indexOf(']') + 1);
  assert.ok(o.includes(`${joao} alegou`), `João é o JOÃO CARLOS do início\n${o}`);
  assert.equal(revelar(`${joao} venceu`, mapa), 'JOÃO CARLOS PEREIRA DA SILVA venceu');
  const pat = ocultarPecas('Patrícia Inventada Souza depôs. Depois Patrícia saiu.', novoMapa(), { nomes: ['PATRICIA INVENTADA SOUZA'] });
  assert.equal(pat, '[NOME_1] depôs. Depois [NOME_1] saiu.', 'Patrícia não é "Cia"');
  const linhas = ocultarPecas('Autor: RUI FICTÍCIO LIMA\nRui Fictício Lima, brasileiro, pede. Dona\nCélia Inventada Reis, casada, depôs.', novoMapa());
  assert.equal(linhas, 'Autor: [NOME_2]\n[NOME_2], brasileiro, pede. [NOME_1], casada, depôs.');
  // primeiro nome que serve a duas pessoas não é juntado a nenhuma
  const dois = ocultarPecas('Carla Paula Fictícia e Carla Lúcia Inventada vieram. Depois Carla falou.', novoMapa(), { nomes: ['Carla Paula Fictícia', 'Carla Lúcia Inventada'] });
  assert.ok(!dois.includes('Carla'), dois);
  assert.equal(marcadoresEm(dois).size, 3, dois);
});

test('nome do contato para quem não abre a conversa: volta só o que a pessoa já enxerga', () => {
  const volta = (contato, ...vistos) => {
    const mapa = novoMapa(); ocultarConversa('', mapa, { contato });
    const campo = soNomeAVista(mapa, { contato, vistos, campo: '{{nome}}' });
    const saiu = [...mapa.contato].map((m) => revelar(m, mapa)).join(' | ');
    assert.equal(campo, saiu.includes('{{nome}}'));
    return saiu;
  };
  assert.equal(volta(['José da Silva'], 'Caso do mercado', ''), '{{nome}}');
  assert.equal(volta(['José da Silva'], 'JOSE DA  SILVA - horas extras'), 'José da Silva');
  assert.equal(volta(['José da Silva'], 'Caso do José'), '{{nome}}', 'só o primeiro nome');
  assert.equal(volta(['José da Silva'], 'Padaria Silva'), '{{nome}}', 'só o sobrenome');
  assert.equal(volta(['José da Silva'], 'Caso do José', 'Silva e filhos'), '{{nome}}', 'pedaços de textos diferentes não se somam');
  assert.equal(volta(['José da Silva Prado'], 'José Silva'), 'José Silva', 'não entrega o sobrenome que não aparece');
  assert.equal(volta(['José', 'José da Silva'], 'Caso do José'), '{{nome}}', 'o apelido está à vista, o nome do cadastro não');
  assert.equal(volta(['Rosa'], 'a parede rosa'), '{{nome}}'); assert.equal(volta(['Rosa'], 'Caso da Rosa'), 'Rosa');
  assert.equal(volta(['Rosana'], 'Caso da Rosanaldo'), '{{nome}}');
  assert.equal(volta(['Zezinho', 'José da Silva'], 'José da Silva'), 'José da Silva | {{nome}}', 'apelido que ninguém vê não aparece');
});
