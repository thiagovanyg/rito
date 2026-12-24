// Configurações › Identidade visual (só o dono): nome exibido, cor principal e logo do escritório no painel.
import { useEffect, useState } from 'react';
import { ImagePlus, RotateCcw, Trash2 } from 'lucide-react';
import { ErroApi } from '../lib/api';
import { EVENTO_IDENTIDADE, identidadeApi, type Identidade } from '../lib/identidade';
import { MarcaRito } from '../components/MarcaRito';
import { Botao, Campo } from '../ui/kit';
import { confirmar } from '../ui/perguntas';

const LIMITE = 300 * 1024;
const COR_DA_AMOSTRA = '#17191e';
const CAIXA = 'rounded-[22px] bg-[var(--sl-interno)] p-4 space-y-3';
const ENTRADA = 'w-full rounded-2xl border border-black/10 bg-[#faf9f7] px-3.5 py-2.5 text-sm';

const lerComoDataUrl = (arquivo: Blob) => new Promise<string>((ok, falhou) => {
  const leitor = new FileReader();
  leitor.onload = () => ok(String(leitor.result));
  leitor.onerror = () => falhou(new Error('Não consegui ler o arquivo.'));
  leitor.readAsDataURL(arquivo);
});

const ICONE_ICO = ['image/x-icon', 'image/vnd.microsoft.icon'];

/** SVG vai como está (a API confere). PNG/WebP grande é reduzido aqui, mantendo o fundo transparente. .ico vira PNG. */
async function prepararLogo(arquivo: File): Promise<string> {
  const ico = ICONE_ICO.includes(arquivo.type) || /\.ico$/i.test(arquivo.name);
  if (!ico && !['image/png', 'image/webp', 'image/svg+xml'].includes(arquivo.type)) throw new Error('Use um arquivo PNG, SVG, WebP ou ICO.');
  if (arquivo.type === 'image/svg+xml') {
    if (arquivo.size > LIMITE) throw new Error('A logo passa de 300 KB. Use um arquivo menor.');
    return lerComoDataUrl(arquivo);
  }
  const imagem = await createImageBitmap(arquivo).catch(() => { throw new Error('Não consegui abrir essa imagem.'); });
  for (const larguraMaxima of [900, 600, 400]) {
    if (!ico && arquivo.size <= LIMITE && imagem.width <= larguraMaxima) return lerComoDataUrl(arquivo);
    const escala = Math.min(1, larguraMaxima / imagem.width);
    const tela = document.createElement('canvas');
    tela.width = Math.round(imagem.width * escala);
    tela.height = Math.round(imagem.height * escala);
    tela.getContext('2d')!.drawImage(imagem, 0, 0, tela.width, tela.height);
    const blob = await new Promise<Blob | null>((ok) => tela.toBlob(ok, 'image/png'));
    if (blob && blob.size <= LIMITE) return lerComoDataUrl(blob);
  }
  throw new Error('Não consegui deixar a imagem menor que 300 KB. Use uma versão mais simples.');
}

/** Foto de fundo: reduz para no máximo 1920 px de largura e grava em JPEG, até 1 MB. */
async function prepararFundo(arquivo: File): Promise<string> {
  if (!['image/png', 'image/jpeg', 'image/webp'].includes(arquivo.type)) throw new Error('Use uma foto JPG, PNG ou WebP.');
  const imagem = await createImageBitmap(arquivo).catch(() => { throw new Error('Não consegui abrir essa imagem.'); });
  for (const [larguraMaxima, qualidade] of [[1920, 0.85], [1920, 0.7], [1440, 0.7]]) {
    const escala = Math.min(1, larguraMaxima / imagem.width);
    const tela = document.createElement('canvas');
    tela.width = Math.round(imagem.width * escala);
    tela.height = Math.round(imagem.height * escala);
    tela.getContext('2d')!.drawImage(imagem, 0, 0, tela.width, tela.height);
    const blob = await new Promise<Blob | null>((ok) => tela.toBlob(ok, 'image/jpeg', qualidade));
    if (blob && blob.size <= 1024 * 1024) return lerComoDataUrl(blob);
  }
  throw new Error('Não consegui deixar a foto menor que 1 MB. Use outra imagem.');
}

function CampoImagem({ titulo, dica, valor, escuro, tipos = 'image/png,image/webp,image/svg+xml', onEscolher, onTirar }: {
  titulo: string; dica: string; valor: string | null; escuro?: boolean; tipos?: string;
  onEscolher: (arquivo: File) => void; onTirar: () => void;
}) {
  return (
    <div className="space-y-2">
      <div>
        <div className="text-sm font-medium">{titulo}</div>
        <div className="text-[13px] k-suave">{dica}</div>
      </div>
      <div className={`flex h-32 items-center justify-center rounded-2xl border border-black/[0.08] p-4 ${escuro ? 'bg-[#10121a]' : 'bg-white'}`}>
        {valor
          ? <img src={valor} alt={titulo} className="max-h-full max-w-full object-contain" />
          : <span className={`text-xs ${escuro ? 'text-[#d5d7dc]' : 'text-neutral-600'}`}>Sem imagem</span>}
      </div>
      <div className="flex flex-wrap gap-2">
        <label className="k-botao">
          <ImagePlus className="w-4 h-4" />{valor ? 'Trocar' : 'Escolher arquivo'}
          <input type="file" accept={tipos} className="hidden" aria-label={titulo}
            onChange={(e) => { const a = e.target.files?.[0]; e.target.value = ''; if (a) onEscolher(a); }} />
        </label>
        {valor && <Botao icone={Trash2} onClick={onTirar}>Tirar</Botao>}
      </div>
    </div>
  );
}

export function AbaIdentidade() {
  const [gravada, setGravada] = useState<Identidade | null>(null);
  const [rascunho, setRascunho] = useState<Identidade | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);

  const mensagem = (e: unknown, padrao: string) => (e instanceof ErroApi || e instanceof Error ? e.message : padrao);

  useEffect(() => {
    identidadeApi.obter().then((i) => { setGravada(i); setRascunho(i); }).catch((e) => setErro(mensagem(e, 'Erro ao carregar.')));
  }, []);

  if (!rascunho || !gravada) return erro ? <div className="k-aviso">{erro}</div> : <div className="text-sm text-neutral-500">Carregando...</div>;

  const por = (campo: keyof Identidade, valor: string | null) => {
    setRascunho((r) => (r ? { ...r, [campo]: valor } : r));
    setOk(null);
    setErro(null);
  };
  const corValida = /^#[0-9a-fA-F]{6}$/.test(rascunho.cor_primaria || '');
  const cor = corValida ? rascunho.cor_primaria! : COR_DA_AMOSTRA;
  // só vai para a API o que mudou
  const mudancas = Object.fromEntries((['nome_exibido', 'cor_primaria', 'logo', 'logo_escura', 'monograma', 'monograma_escuro', 'simbolo', 'fundo_login'] as const)
    .filter((c) => (rascunho[c] || null) !== (gravada[c] || null)).map((c) => [c, rascunho[c] || null]));
  const mudou = Object.keys(mudancas).length > 0;

  function publicar(i: Identidade, aviso: string) {
    setGravada(i);
    setRascunho(i);
    setOk(aviso);
    window.dispatchEvent(new CustomEvent(EVENTO_IDENTIDADE, { detail: i }));
  }

  async function escolher(campo: 'logo' | 'logo_escura' | 'monograma' | 'monograma_escuro' | 'simbolo' | 'fundo_login', arquivo: File) {
    try {
      por(campo, await (campo === 'fundo_login' ? prepararFundo(arquivo) : prepararLogo(arquivo)));
    } catch (e) {
      setErro(mensagem(e, 'Erro ao preparar a imagem.'));
    }
  }

  async function salvar() {
    setOcupado(true);
    setErro(null);
    try {
      publicar(await identidadeApi.salvar(mudancas), 'Salvo. O painel já está com a identidade do escritório.');
    } catch (e) {
      setErro(mensagem(e, 'Erro ao salvar.'));
    } finally {
      setOcupado(false);
    }
  }

  async function restaurar() {
    if (!await confirmar({ titulo: 'Voltar ao visual padrão do Rito?', texto: 'O nome, a cor e as imagens gravadas serão apagados.', botao: 'Voltar ao padrão' })) return;
    setOcupado(true);
    setErro(null);
    try {
      publicar(await identidadeApi.restaurar(), 'Pronto: o painel voltou ao visual padrão do Rito.');
    } catch (e) {
      setErro(mensagem(e, 'Erro ao voltar ao padrão.'));
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className="space-y-3">
      <div className={CAIXA}>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Campo rotulo="Nome exibido no painel">
            <input className={ENTRADA} maxLength={80} placeholder="Rito" value={rascunho.nome_exibido || ''}
              onChange={(e) => por('nome_exibido', e.target.value)} />
          </Campo>
          <Campo rotulo="Cor principal (tela de entrada)">
            <div className="flex items-center gap-2">
              <input type="color" aria-label="Escolher a cor" value={cor} onChange={(e) => por('cor_primaria', e.target.value)}
                className="h-11 w-14 shrink-0 cursor-pointer rounded-xl border border-black/10 bg-white p-1" />
              <input className={ENTRADA} maxLength={7} placeholder="#1D3A33" aria-label="Código da cor" value={rascunho.cor_primaria || ''}
                onChange={(e) => por('cor_primaria', e.target.value.trim())} />
            </div>
          </Campo>
        </div>
        <p className="text-[11.5px] text-neutral-500">
          Use um tom escuro: o texto do botão é branco. A cor aparece na tela de entrada; dentro do sistema, botões e menu seguem o visual do Rito.
        </p>
      </div>

      <div className={CAIXA}>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <CampoImagem titulo="Logo" dica="PNG com fundo transparente, SVG ou WebP." valor={rascunho.logo}
            onEscolher={(a) => void escolher('logo', a)} onTirar={() => por('logo', null)} />
          <CampoImagem titulo="Logo para o tema escuro" dica="Opcional: uma versão clara da logo." valor={rascunho.logo_escura} escuro
            onEscolher={(a) => void escolher('logo_escura', a)} onTirar={() => por('logo_escura', null)} />
          <CampoImagem titulo="Monograma (tema claro)" dica="Quadrado: aparece no canto do menu fechado." valor={rascunho.monograma}
            onEscolher={(a) => void escolher('monograma', a)} onTirar={() => por('monograma', null)} />
          <CampoImagem titulo="Monograma (tema escuro)" dica="Opcional: a versão clara, para o fundo escuro." valor={rascunho.monograma_escuro} escuro
            onEscolher={(a) => void escolher('monograma_escuro', a)} onTirar={() => por('monograma_escuro', null)} />
          <CampoImagem titulo="Símbolo (ícone da aba do navegador)" dica="Quadrado, como o favicon. Sem monograma, também aparece no canto do menu." valor={rascunho.simbolo}
            tipos="image/png,image/webp,image/svg+xml,image/x-icon,.ico"
            onEscolher={(a) => void escolher('simbolo', a)} onTirar={() => por('simbolo', null)} />
          <CampoImagem titulo="Fundo da tela de login" dica="Foto na horizontal. Aparece para quem abrir o endereço, antes de entrar." valor={rascunho.fundo_login}
            tipos="image/png,image/jpeg,image/webp"
            onEscolher={(a) => void escolher('fundo_login', a)} onTirar={() => por('fundo_login', null)} />
        </div>
      </div>

      <div className={CAIXA}>
        <div className="text-sm font-medium">Prévia</div>
        <div className="flex flex-wrap items-center gap-4 rounded-2xl border border-black/[0.08] bg-[#f5f5f3] p-4 text-[#17191e]">
          {rascunho.logo
            ? <img src={rascunho.logo} alt="" className="h-14 max-w-[180px] object-contain" />
            : (
              <span className="flex items-center gap-2">
                <MarcaRito bater="previa" className="h-9 w-9" />
                <span className="text-[17px] font-semibold">{rascunho.nome_exibido || 'Rito'}</span>
              </span>
            )}
          <span className="rounded-[10px] px-4 py-2 text-xs font-semibold text-white" style={{ background: cor }}>Botão da tela de entrada</span>
        </div>
      </div>

      {erro && <div className="k-aviso" role="alert">{erro}</div>}
      {ok && <div className="k-aviso" role="status">{ok}</div>}

      <div className="flex flex-wrap justify-end gap-2">
        <Botao icone={RotateCcw} disabled={ocupado} onClick={() => void restaurar()}>Voltar ao padrão</Botao>
        <Botao escuro disabled={!mudou || ocupado} onClick={() => void salvar()}>{ocupado ? 'Salvando...' : 'Salvar'}</Botao>
      </div>
    </div>
  );
}
