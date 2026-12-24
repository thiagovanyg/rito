// Identidade visual do escritório (E02): gravar e ler, só o dono grava, cor ilegível e logo perigosa recusadas,
// isolamento entre escritórios (RLS) e auditoria.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';

const AQUI = path.dirname(fileURLToPath(import.meta.url));
let pglite, socket, servidor, base, fecharBanco;

function sessao() {
  let cookie = null;
  return async (metodo, caminho, corpo) => {
    const res = await fetch(`${base}${caminho}`, {
      method: metodo,
      headers: { ...(corpo !== undefined ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { Cookie: cookie } : {}) },
      body: corpo !== undefined ? JSON.stringify(corpo) : undefined,
    });
    const sc = res.headers.get('set-cookie');
    if (sc) cookie = sc.split(';')[0];
    return { status: res.status, corpo: await res.json().catch(() => null) };
  };
}

before(async () => {
  pglite = new PGlite();
  await pglite.exec('CREATE ROLE rito_app NOLOGIN');
  socket = new PGLiteSocketServer({ db: pglite, port: 0, host: '127.0.0.1' });
  await socket.start();
  const porta = socket.server?.address?.().port ?? Number(socket.getServerConn().split(':').pop());
  Object.assign(process.env, {
    CADASTRO_ABERTO: '1',
    DATABASE_URL: `postgres://postgres@127.0.0.1:${porta}/postgres?sslmode=disable`,
    DB_PAPEL: 'rito_app',
    PG_MAX_CONEXOES: '1',
    MONITOR: '0',
    WHATSAPP_PROVEDOR: 'simulador',
    IA_PROVEDOR: 'nenhum',
  });
  delete process.env.DATAJUD_API_KEY;
  const db = await import('../src/db.js');
  fecharBanco = db.fecharBanco;
  db.abrirBanco();
  const { migrar } = await import('../src/migrar.js');
  await migrar(path.join(AQUI, '..', 'migracoes'));
  const { criarServidor } = await import('../server.js');
  servidor = criarServidor();
  await new Promise((ok) => servidor.listen(0, '127.0.0.1', ok));
  base = `http://127.0.0.1:${servidor.address().port}`;
});

after(async () => {
  await new Promise((ok) => servidor?.close(ok));
  await fecharBanco?.();
  await socket?.stop();
  await pglite?.close();
});

const A = sessao(); // dono do escritório A
const B = sessao(); // dono do escritório B
const ADV = sessao();
const EST = sessao();
const SEC = sessao();
const FORA = sessao(); // sem login

const dataUrl = (tipo, conteudo) => `data:image/${tipo};base64,${Buffer.from(conteudo).toString('base64')}`;
const PNG = dataUrl('png', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(24)]));
const svg = (miolo, atributos = '') => dataUrl('svg+xml', `<?xml version="1.0" encoding="UTF-8"?><!-- logo --><svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" ${atributos}>${miolo}</svg>`);
const VAZIA = { nome_exibido: null, cor_primaria: null, cor_primaria_escura: null, logo: null, logo_escura: null, monograma: null, monograma_escuro: null, simbolo: null, fundo_login: null };
const JPEG = dataUrl('jpeg', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(24)]));

test('preparação: dois escritórios e a equipe', async () => {
  assert.equal((await A('POST', '/api/auth/cadastro', { escritorio: 'Alfa', nome: 'Ana Dona', email: 'ana@alfa.test', senha: 'SenhaForte123' })).status, 201);
  // com um escritório só, a tela de login (sem sessão) recebe o visual dele
  assert.equal((await A('PUT', '/api/identidade', { nome_exibido: 'Alfa', fundo_login: JPEG, simbolo: PNG })).status, 200);
  const publico = await FORA('GET', '/api/publico/identidade');
  assert.equal(publico.status, 200);
  assert.deepEqual(publico.corpo, { ...VAZIA, nome_exibido: 'Alfa', fundo_login: JPEG, simbolo: PNG });
  assert.equal((await A('DELETE', '/api/identidade', {})).status, 200);
  assert.equal((await B('POST', '/api/auth/cadastro', { escritorio: 'Beta', nome: 'Bia Dona', email: 'bia@beta.test', senha: 'SenhaForte123' })).status, 201);
  for (const [s, papel, email] of [[ADV, 'advogado', 'adv@alfa.test'], [EST, 'estagiario', 'est@alfa.test'], [SEC, 'secretaria', 'sec@alfa.test']]) {
    const r = await A('POST', '/api/equipe', { nome: `Pessoa ${papel}`, email, papel });
    assert.equal(r.status, 201, JSON.stringify(r.corpo));
    assert.equal((await s('POST', '/api/auth/entrar', { email, senha: r.corpo.senha_provisoria })).status, 200);
  }
});

test('sem nada gravado vale o padrão; sem login não lê', async () => {
  const r = await A('GET', '/api/identidade');
  assert.equal(r.status, 200);
  assert.deepEqual(r.corpo, VAZIA);
  assert.equal((await FORA('GET', '/api/identidade')).status, 401);
});

test('o dono grava e toda a equipe lê', async () => {
  const r = await A('PUT', '/api/identidade', { nome_exibido: ' Alfa Advogados ', cor_primaria: '#1D3A33', logo: PNG });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.nome_exibido, 'Alfa Advogados');
  assert.equal(r.corpo.cor_primaria, '#1d3a33');
  assert.equal(r.corpo.cor_primaria_escura, '#172e29');
  for (const s of [ADV, EST, SEC]) {
    const lido = await s('GET', '/api/identidade');
    assert.equal(lido.status, 200, JSON.stringify(lido.corpo));
    assert.equal(lido.corpo.logo, PNG);
  }
});

test('campo não enviado continua como estava; null apaga', async () => {
  const r = await A('PUT', '/api/identidade', { logo_escura: svg('<path d="M0 0h10v10z" fill="#fff"/>') });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.logo, PNG);
  assert.equal(r.corpo.cor_primaria, '#1d3a33');
  const semLogo = await A('PUT', '/api/identidade', { logo: null, cor_primaria: null });
  assert.equal(semLogo.corpo.logo, null);
  assert.equal(semLogo.corpo.cor_primaria, null);
  assert.equal(semLogo.corpo.cor_primaria_escura, null);
  assert.equal(semLogo.corpo.nome_exibido, 'Alfa Advogados');
});

test('só o dono grava ou volta ao padrão', async () => {
  for (const s of [ADV, EST, SEC]) {
    assert.equal((await s('PUT', '/api/identidade', { nome_exibido: 'Outro' })).status, 403);
    assert.equal((await s('DELETE', '/api/identidade', {})).status, 403);
  }
  assert.equal((await A('GET', '/api/identidade')).corpo.nome_exibido, 'Alfa Advogados');
});

test('cor fora do formato ou clara demais para texto branco é recusada', async () => {
  for (const cor of ['verde', '#fff', '#FFFFFF', '#EDE6D8', '#c6653d', 'red; }', 123]) {
    assert.equal((await A('PUT', '/api/identidade', { cor_primaria: cor })).status, 400, String(cor));
  }
});

test('logo que não é imagem, grande demais ou SVG perigoso é recusada', async () => {
  const ruins = {
    'texto como png': dataUrl('png', '<html><script>alert(1)</script></html>'),
    'jpeg': dataUrl('jpeg', 'x'),
    'endereço de fora': 'https://exemplo.test/logo.png',
    'grande demais': dataUrl('png', Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(301 * 1024)])),
    'não é svg': dataUrl('svg+xml', '<html></html>'),
    'script': svg('<script>alert(1)</script>'),
    'script com prefixo': svg('<svg:script>alert(1)</svg:script>'),
    'onload': svg('', 'onload="alert(1)"'),
    'onclick': svg('<rect width="1" height="1" onclick=alert(1) />'),
    'link para fora': svg('<a href="https://exemplo.test"><rect/></a>'),
    'xlink para fora': svg('<image xlink:href="//exemplo.test/x.png"/>'),
    'href sem aspas': svg('<a href=javascript:alert(1)><rect/></a>'),
    'letras codificadas': svg('<a href="&#106;avascript:alert(1)"><rect/></a>'),
    'url no estilo': svg('<style>rect { fill: url(https://exemplo.test/x) }</style>'),
    'import': svg('<style>@import "https://exemplo.test/x.css";</style>'),
    'página dentro': svg('<foreignObject><body/></foreignObject>'),
    'animação de link': svg('<a><animate attributeName="href" values="x"/></a>'),
    'entidade': dataUrl('svg+xml', '<!DOCTYPE svg [<!ENTITY a "b">]><svg xmlns="http://www.w3.org/2000/svg">&a;</svg>'),
    'folha de estilo de fora': dataUrl('svg+xml', '<?xml-stylesheet href="#x"?><svg xmlns="http://www.w3.org/2000/svg"/>'),
  };
  for (const [nome, logo] of Object.entries(ruins)) {
    const r = await A('PUT', '/api/identidade', { logo });
    assert.equal(r.status, 400, `${nome}: ${JSON.stringify(r.corpo)}`);
  }
  // o que um desenho normal usa continua passando
  const bom = svg('<defs><linearGradient id="g"/></defs><rect fill="url(#g)"/><use href="#g"/><text>Gomes &amp; Aguiar</text>');
  assert.equal((await A('PUT', '/api/identidade', { logo: bom })).status, 200);
});

test('símbolo e fundo do login são conferidos como as logos', async () => {
  for (const fundo_login of [svg('<rect/>'), dataUrl('jpeg', '<html></html>'), dataUrl('jpeg', Buffer.concat([Buffer.from([0xff, 0xd8, 0xff]), Buffer.alloc(1025 * 1024)]))]) {
    assert.equal((await A('PUT', '/api/identidade', { fundo_login })).status, 400);
  }
  assert.equal((await A('PUT', '/api/identidade', { simbolo: svg('<script/>') })).status, 400);
  const r = await A('PUT', '/api/identidade', { simbolo: PNG, fundo_login: JPEG });
  assert.equal(r.status, 200, JSON.stringify(r.corpo));
  assert.equal(r.corpo.fundo_login, JPEG);
});

test('monograma (claro e escuro) passa pela mesma conferência da logo', async () => {
  for (const campo of ['monograma', 'monograma_escuro']) {
    for (const ruim of [svg('<script/>'), svg('<image href="https://exemplo.test/x.png"/>'), dataUrl('png', '<html></html>'), 'https://exemplo.test/m.png']) {
      assert.equal((await A('PUT', '/api/identidade', { [campo]: ruim })).status, 400, campo);
    }
    const bom = svg('<path d="M0 0h10v10z"/>');
    const r = await A('PUT', '/api/identidade', { [campo]: bom });
    assert.equal(r.status, 200, JSON.stringify(r.corpo));
    assert.equal((await A('GET', '/api/identidade')).corpo[campo], bom);
    assert.equal((await A('PUT', '/api/identidade', { [campo]: null })).corpo[campo], null);
  }
});

test('com mais de um escritório, a tela de login não mostra o visual de ninguém', async () => {
  assert.deepEqual((await FORA('GET', '/api/publico/identidade')).corpo, VAZIA);
});

test('um escritório não vê nem apaga a identidade do outro', async () => {
  assert.deepEqual((await B('GET', '/api/identidade')).corpo, VAZIA);
  assert.equal((await B('PUT', '/api/identidade', { nome_exibido: 'Beta', cor_primaria: '#222255' })).status, 200);
  assert.equal((await A('GET', '/api/identidade')).corpo.nome_exibido, 'Alfa Advogados');
  assert.equal((await B('DELETE', '/api/identidade', {})).status, 200);
  assert.equal((await A('GET', '/api/identidade')).corpo.nome_exibido, 'Alfa Advogados');
});

test('voltar ao padrão apaga tudo, e a auditoria guarda quem mexeu sem a imagem', async () => {
  const r = await A('DELETE', '/api/identidade', {});
  assert.equal(r.status, 200);
  assert.deepEqual(r.corpo, VAZIA);
  const a = await A('GET', '/api/auditoria?entidade=identidade_visual');
  assert.equal(a.status, 200);
  const registros = a.corpo.registros ?? a.corpo;
  const acoes = registros.map((x) => x.acao);
  assert.ok(acoes.includes('identidade.salvar') && acoes.includes('identidade.restaurar'), JSON.stringify(acoes));
  assert.ok(!JSON.stringify(registros).includes('base64'));
});
