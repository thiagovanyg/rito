// Identidade visual do escritório (migrações 800, 801 e 817): nome exibido, cor principal, logos, monograma do menu,
// símbolo (ícone da aba do navegador) e fundo da tela de login.
//   GET    /api/identidade   → qualquer pessoa logada (o painel aplica ao abrir)
//   PUT    /api/identidade   → só o dono; grava os campos enviados (null apaga um campo)
//   DELETE /api/identidade   → só o dono; volta ao visual padrão do Rito
//   GET    /api/publico/identidade → sem login, para a tela de entrada. Só quando a instalação tem um único
//                                    escritório; quem abre o endereço vê a logo e o fundo.
// A logo vem como data URL. PNG e WebP têm a assinatura dos bytes conferida; SVG é texto e pode carregar
// código ou buscar coisas fora, então é recusado se tiver qualquer um desses (não tentamos "consertar").
import { banco, comConta, linha, query } from './db.js';
import { cabecalhosSeguranca, falha, texto } from './http.js';
import { exigirDono } from './auth.js';
import { registrarAuditoria } from './auditoria.js';

const LIMITE_LOGO = 300 * 1024;
const LIMITE_FUNDO = 1024 * 1024;
// o texto dos botões é branco: a cor escolhida precisa de contraste mínimo de leitura (WCAG AA)
const CONTRASTE_MINIMO = 4.5;
const CAMPOS = ['nome_exibido', 'cor_primaria', 'cor_primaria_escura', 'logo', 'logo_escura', 'monograma', 'monograma_escuro', 'simbolo', 'fundo_login'];

function luminancia(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export const contrasteComBranco = (hex) => 1.05 / (luminancia(hex) + 0.05);

const escurecer = (hex) => `#${[1, 3, 5].map((i) => Math.round(parseInt(hex.slice(i, i + 2), 16) * 0.8).toString(16).padStart(2, '0')).join('')}`;

export function validarCor(valor, campo) {
  if (valor === null || valor === '') return null;
  if (typeof valor !== 'string' || !/^#[0-9a-fA-F]{6}$/.test(valor)) falha(400, `${campo}: use o código da cor no formato #RRGGBB (ex.: #1D3A33).`);
  const cor = valor.toLowerCase();
  if (contrasteComBranco(cor) < CONTRASTE_MINIMO) falha(400, `${campo}: essa cor é clara demais para o texto branco dos botões. Escolha um tom mais escuro.`);
  return cor;
}

// o que um SVG de logo não precisa ter; qualquer um deles e o arquivo é recusado
const SVG_PROIBIDO = [
  /<\s*(?:[\w.-]+:)?(?:script|foreignObject|iframe|embed|object|audio|video|animate\w*|set|handler|listener)\b/i,
  /[\s"'/]on[a-z]+\s*=/i, // onload=, onclick=...
  /<!\s*(?:DOCTYPE|ENTITY)/i,
  /<\?(?!xml\s)/i, // <?xml-stylesheet ...?>
  /(?:href|src)\s*=\s*(?!\s*(?:"(?:#|data:image\/(?:png|jpeg|webp);base64,)|'(?:#|data:image\/(?:png|jpeg|webp);base64,)))/i,
  /url\s*\(\s*(?!\s*["']?#)/i, // url(...) só para dentro do próprio desenho
  /@import/i,
  /javascript\s*:/i,
  /&#/, // letras escritas por código escondem o que as regras acima procuram
  /\\/, // idem, no CSS
];

function validarSvg(bytes) {
  const svg = bytes.toString('utf8').replace(/^﻿/, '');
  if (svg.includes('\0') || svg.includes('�')) return false;
  const semCabecalho = svg.replace(/^\s*<\?xml\s[^>]*\?>/i, '').replace(/^(?:\s|<!--[\s\S]*?-->)+/, '');
  if (!/^<svg[\s>]/i.test(semCabecalho)) return false;
  return !SVG_PROIBIDO.some((re) => re.test(svg));
}

export function validarLogo(valor) {
  if (valor === null || valor === '') return null;
  const m = typeof valor === 'string' && valor.length <= LIMITE_LOGO * 1.4
    ? valor.match(/^data:image\/(png|webp|svg\+xml);base64,([A-Za-z0-9+/]+={0,2})$/) : null;
  if (typeof valor === 'string' && valor.length > LIMITE_LOGO * 1.4) falha(400, 'A logo passa de 300 KB. Use uma imagem menor.');
  if (!m) falha(400, 'Logo inválida: envie um arquivo PNG, SVG ou WebP.');
  const bytes = Buffer.from(m[2], 'base64');
  if (bytes.length > LIMITE_LOGO) falha(400, 'A logo passa de 300 KB. Use uma imagem menor.');
  if (m[1] === 'svg+xml') {
    if (!validarSvg(bytes)) falha(400, 'Esse SVG não pode ser usado (tem código, link para fora ou não é um desenho válido). Envie a logo em PNG.');
  } else {
    const ok = m[1] === 'png'
      ? bytes.length > 12 && bytes.subarray(0, 4).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47]))
      : bytes.length > 12 && bytes.subarray(0, 4).toString('latin1') === 'RIFF' && bytes.subarray(8, 12).toString('latin1') === 'WEBP';
    if (!ok) falha(400, 'Logo inválida (o arquivo não é a imagem que diz ser).');
  }
  return valor;
}

// fundo da tela de login: foto (PNG, JPEG ou WebP); o painel já manda reduzida
export function validarFundo(valor) {
  if (valor === null || valor === '') return null;
  if (typeof valor === 'string' && valor.length > LIMITE_FUNDO * 1.4) falha(400, 'A imagem de fundo passa de 1 MB. Use uma menor.');
  const m = typeof valor === 'string' ? valor.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/) : null;
  if (!m) falha(400, 'Fundo inválido: envie uma imagem PNG, JPEG ou WebP.');
  const b = Buffer.from(m[2], 'base64');
  if (b.length > LIMITE_FUNDO) falha(400, 'A imagem de fundo passa de 1 MB. Use uma menor.');
  const assinatura = { png: [0x89, 0x50, 0x4e, 0x47], jpeg: [0xff, 0xd8, 0xff], webp: [0x52, 0x49, 0x46, 0x46] }[m[1]];
  if (b.length < 12 || !assinatura.every((x, i) => b[i] === x) || (m[1] === 'webp' && b.subarray(8, 12).toString('latin1') !== 'WEBP')) {
    falha(400, 'Fundo inválido (o arquivo não é a imagem que diz ser).');
  }
  return valor;
}

export async function lerIdentidade() {
  const r = await linha(`SELECT ${CAMPOS.join(', ')} FROM identidade_visual`);
  return Object.fromEntries(CAMPOS.map((c) => [c, r?.[c] ?? null]));
}

/** Visual da tela de login (sem sessão). Com mais de um escritório não dá para saber de quem é: fica o padrão. */
export async function rotaIdentidadePublica(req, res, caminho) {
  if (caminho !== '/api/publico/identidade') return false;
  const responder = (status, obj) => {
    res.writeHead(status, { ...cabecalhosSeguranca(), 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-cache' });
    res.end(JSON.stringify(obj));
    return true;
  };
  if (req.method !== 'GET') return responder(405, { erro: 'Só leitura.' });
  const contas = (await banco().query('SELECT id FROM contas WHERE ativo ORDER BY id LIMIT 2')).rows;
  const vazia = Object.fromEntries(CAMPOS.map((c) => [c, null]));
  return responder(200, contas.length === 1 ? await comConta(contas[0].id, lerIdentidade) : vazia);
}

// na auditoria entra o que mudou, sem o conteúdo das imagens
const resumo = (i) => ({
  nome_exibido: i.nome_exibido, cor_primaria: i.cor_primaria, cor_primaria_escura: i.cor_primaria_escura,
  tem_logo: !!i.logo, tem_logo_escura: !!i.logo_escura, tem_monograma: !!i.monograma, tem_monograma_escuro: !!i.monograma_escuro, tem_simbolo: !!i.simbolo, tem_fundo_login: !!i.fundo_login,
});

export async function rotasIdentidade(req, caminho, corpo, u) {
  if (caminho !== '/api/identidade') return null;
  if (req.method === 'GET') return [200, await lerIdentidade()];
  if (req.method !== 'PUT' && req.method !== 'DELETE') return null;
  exigirDono(u);
  const antes = await lerIdentidade();
  if (req.method === 'DELETE') {
    await query('DELETE FROM identidade_visual');
    await registrarAuditoria({ usuario: u, acao: 'identidade.restaurar', entidade: 'identidade_visual', antes: resumo(antes), req });
    return [200, await lerIdentidade()];
  }
  const novo = { ...antes };
  if (corpo.nome_exibido !== undefined) novo.nome_exibido = texto(corpo.nome_exibido, { campo: 'nome exibido', max: 80 }) || null;
  if (corpo.cor_primaria !== undefined) {
    novo.cor_primaria = validarCor(corpo.cor_primaria, 'Cor principal');
    // trocou a cor sem mandar o tom do botão ao passar o mouse: calcula de novo
    novo.cor_primaria_escura = novo.cor_primaria && escurecer(novo.cor_primaria);
  }
  if (corpo.cor_primaria_escura !== undefined && corpo.cor_primaria_escura !== null && corpo.cor_primaria_escura !== '') {
    novo.cor_primaria_escura = validarCor(corpo.cor_primaria_escura, 'Cor principal (tom escuro)');
  }
  if (corpo.logo !== undefined) novo.logo = validarLogo(corpo.logo);
  if (corpo.logo_escura !== undefined) novo.logo_escura = validarLogo(corpo.logo_escura);
  if (corpo.monograma !== undefined) novo.monograma = validarLogo(corpo.monograma);
  if (corpo.monograma_escuro !== undefined) novo.monograma_escuro = validarLogo(corpo.monograma_escuro);
  if (corpo.simbolo !== undefined) novo.simbolo = validarLogo(corpo.simbolo);
  if (corpo.fundo_login !== undefined) novo.fundo_login = validarFundo(corpo.fundo_login);
  await query(`INSERT INTO identidade_visual (${CAMPOS.join(', ')}) VALUES (${CAMPOS.map((_, i) => `$${i + 1}`).join(', ')})
    ON CONFLICT (conta_id) DO UPDATE SET ${CAMPOS.map((c) => `${c} = EXCLUDED.${c}`).join(', ')}, atualizado_em = LOCALTIMESTAMP(0)`,
  CAMPOS.map((c) => novo[c]));
  await registrarAuditoria({ usuario: u, acao: 'identidade.salvar', entidade: 'identidade_visual', antes: resumo(antes), depois: resumo(novo), req });
  return [200, await lerIdentidade()];
}
