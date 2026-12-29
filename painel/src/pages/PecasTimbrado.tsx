// Timbrado do escritório, na aba Formato da peça: envio (.docx ou imagem), prévia, "todas as páginas" ou "só a primeira".
// Vale para toda peça do escritório, escrita por pessoa ou por agente. Só o responsável e o advogado mudam (a API confere).
import { useRef, useState } from 'react';
import { Campo } from '../ui/kit';
import { pecasApi, ErroApi, type ImportacaoTimbrado } from '../lib/api';
import type { Timbrado } from '../lib/pecas/documento';

const botaoPrimario = 'k-botao k-botao-escuro k-botao-mini';
const botaoSecundario = 'k-botao k-botao-mini';
const entrada = 'k-input k-input-mini';
const VAZIO: Timbrado = { modo: 'pagina', imagem_pagina: null, imagem_topo: null, imagem_rodape: null, aparece: 'todas' };
const LIMITE = 3 * 1024 * 1024;

const lerComoBase64 = (arq: File) => new Promise<string>((ok, erro) => {
  const l = new FileReader();
  l.onload = () => ok(String(l.result));
  l.onerror = () => erro(new Error('Não foi possível ler o arquivo.'));
  l.readAsDataURL(arq);
});

/** A folha A4 em miniatura com o timbrado, como ficará no PDF. */
function Miniatura({ t }: { t: Timbrado }) {
  const fundo = t.modo === 'pagina' ? t.imagem_pagina : null;
  return (
    <div className="relative mx-auto overflow-hidden rounded border border-linha bg-white shadow-sm" style={{ width: 150, height: 212 }} aria-label="Prévia do timbrado">
      {fundo && <img src={fundo} alt="" className="absolute inset-0 h-full w-full" />}
      {t.modo === 'faixas' && t.imagem_topo && <img src={t.imagem_topo} alt="" className="absolute left-0 top-0 w-full" />}
      {t.modo === 'faixas' && t.imagem_rodape && <img src={t.imagem_rodape} alt="" className="absolute bottom-0 left-0 w-full" />}
      <div className="absolute inset-x-5 top-[30%] space-y-1.5">{[90, 100, 95, 100, 70].map((l, i) => <div key={i} className="h-1 rounded bg-[#d9d6cf]" style={{ width: `${l}%` }} />)}</div>
    </div>
  );
}

export function TimbradoDoEscritorio({ timbrado, pode, onMudou, avisar }: {
  timbrado: Timbrado | null; pode: boolean; onMudou: (t: Timbrado | null) => void; avisar: (m: string) => void;
}) {
  const [rascunho, setRascunho] = useState<Timbrado>(timbrado ?? VAZIO);
  const [avisos, setAvisos] = useState<string[]>([]);
  const [fontes, setFontes] = useState<string[]>([]);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [imagemSolta, setImagemSolta] = useState<string | null>(null); // PNG/JPEG enviado, esperando dizer o que é
  const campo = useRef<HTMLInputElement>(null);

  const temImagem = rascunho.modo === 'pagina' ? !!rascunho.imagem_pagina : !!(rascunho.imagem_topo || rascunho.imagem_rodape);
  const mudou = JSON.stringify(rascunho) !== JSON.stringify(timbrado ?? VAZIO);

  const enviar = async (arq: File | undefined) => {
    if (!arq) return;
    setErro(null); setAvisos([]); setFontes([]); setImagemSolta(null);
    try {
      if (arq.size > 5 * 1024 * 1024) throw new Error('Arquivo grande demais (máximo 5 MB).');
      const url = await lerComoBase64(arq);
      if (/\.docx$/i.test(arq.name)) {
        setOcupado(true);
        const r: ImportacaoTimbrado = await pecasApi.importarTimbrado(url);
        setAvisos(r.avisos); setFontes(r.fontes);
        if (r.modo) setRascunho({ modo: r.modo, imagem_pagina: r.imagem_pagina, imagem_topo: r.imagem_topo, imagem_rodape: r.imagem_rodape, aparece: r.aparece });
      } else if (/^data:image\/(png|jpeg);/.test(url)) {
        if (arq.size > LIMITE) throw new Error('A imagem passa de 3 MB. Reduza o arquivo e envie de novo.');
        setImagemSolta(url);
      } else throw new Error('Envie um arquivo .docx, ou uma imagem PNG ou JPEG.');
    } catch (e) { setErro(e instanceof ErroApi || e instanceof Error ? e.message : 'Não foi possível ler o arquivo.'); }
    finally { setOcupado(false); if (campo.current) campo.current.value = ''; }
  };
  const usarImagem = (como: 'pagina' | 'topo' | 'rodape') => {
    if (!imagemSolta) return;
    setRascunho(como === 'pagina'
      ? { ...rascunho, modo: 'pagina', imagem_pagina: imagemSolta, imagem_topo: null, imagem_rodape: null }
      : { ...rascunho, modo: 'faixas', imagem_pagina: null, imagem_topo: como === 'topo' ? imagemSolta : rascunho.modo === 'faixas' ? rascunho.imagem_topo : null, imagem_rodape: como === 'rodape' ? imagemSolta : rascunho.modo === 'faixas' ? rascunho.imagem_rodape : null });
    setImagemSolta(null);
  };
  const salvar = async () => {
    setErro(null); setOcupado(true);
    try { const r = await pecasApi.salvarTimbrado(rascunho); onMudou(r.timbrado); setAvisos([]); avisar('Timbrado salvo. Vale para todas as peças do escritório.'); }
    catch (e) { setErro(e instanceof ErroApi || e instanceof Error ? e.message : 'Não foi possível salvar o timbrado.'); }
    finally { setOcupado(false); }
  };
  const remover = async () => {
    setErro(null); setOcupado(true);
    try { await pecasApi.removerTimbrado(); onMudou(null); setRascunho(VAZIO); setAvisos([]); avisar('Timbrado removido. As peças saem sem papel timbrado.'); }
    catch (e) { setErro(e instanceof ErroApi || e instanceof Error ? e.message : 'Não foi possível remover o timbrado.'); }
    finally { setOcupado(false); }
  };

  return (
    <section className="mb-4 space-y-2.5 border-b border-linha pb-4" aria-label="Timbrado do escritório">
      <h3 className="text-[13px] font-semibold">Timbrado do escritório</h3>
      {!pode && (
        <p className="text-[13px] text-apoio">
          {timbrado ? 'Este escritório tem timbrado: ele aparece em todas as peças, na tela, no PDF e no Word.' : 'O escritório ainda não tem timbrado.'}{' '}
          Quem muda é o responsável ou um advogado.
        </p>
      )}
      {pode && (
        <>
          <p className="text-[13px] text-apoio">Vale para toda peça, escrita por pessoa ou por agente. Envie o seu papel timbrado em Word (.docx) ou em imagem (PNG ou JPEG).</p>
          <div className="flex flex-wrap items-center gap-2">
            <input ref={campo} type="file" accept=".docx,.png,.jpg,.jpeg,image/png,image/jpeg,application/vnd.openxmlformats-officedocument.wordprocessingml.document" className="hidden" onChange={(e) => void enviar(e.target.files?.[0])} />
            <button type="button" className={botaoSecundario} disabled={ocupado} onClick={() => campo.current?.click()}>{ocupado ? 'Lendo…' : 'Enviar timbrado'}</button>
          </div>
        </>
      )}
      {erro && <p role="alert" className="text-[13px] text-[var(--rito-vermelho,#b42318)]">{erro}</p>}
      {avisos.map((a) => <p key={a} className="text-[13px] text-apoio">Atenção: {a}</p>)}
      {fontes.includes('Source Serif Pro') && <p className="text-[13px] text-apoio">O arquivo usa a fonte Source Serif Pro: ela está disponível em Fonte, mais abaixo.</p>}
      {imagemSolta && (
        <div className="space-y-1.5 rounded border border-linha p-2.5">
          <p className="text-[13px]">Esta imagem é:</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={botaoSecundario} onClick={() => usarImagem('pagina')}>A página inteira (A4)</button>
            <button type="button" className={botaoSecundario} onClick={() => usarImagem('topo')}>Faixa do topo</button>
            <button type="button" className={botaoSecundario} onClick={() => usarImagem('rodape')}>Faixa do rodapé</button>
          </div>
        </div>
      )}
      {temImagem && (
        <div className="grid grid-cols-[150px_1fr] items-start gap-4">
          <Miniatura t={rascunho} />
          <div className="space-y-2">
            <Campo rotulo="Onde aparece">
              <select className={entrada} value={rascunho.aparece} disabled={!pode} onChange={(e) => setRascunho({ ...rascunho, aparece: e.target.value as Timbrado['aparece'] })}>
                <option value="todas">Em todas as páginas</option><option value="primeira">Só na primeira página</option>
              </select>
            </Campo>
            <p className="text-[12px] text-apoio">
              {rascunho.modo === 'pagina' ? 'Imagem da página inteira, atrás do texto.' : 'Faixas de topo e rodapé, de ponta a ponta da página.'}{' '}
              Ajuste as margens abaixo para o texto não cobrir o desenho (a margem superior e a inferior precisam passar do logotipo e do rodapé do seu timbrado).
            </p>
            {pode && (
              <div className="flex flex-wrap gap-2">
                <button type="button" className={botaoPrimario} disabled={ocupado || !mudou} onClick={() => void salvar()}>Salvar timbrado</button>
                {timbrado && <button type="button" className={botaoSecundario} disabled={ocupado} onClick={() => void remover()}>Remover timbrado</button>}
              </div>
            )}
          </div>
        </div>
      )}
      <p className="text-[12px] text-apoio">O botão PDF baixa o arquivo pronto, com o timbrado em todas as páginas. Se o servidor não puder gerá-lo, o painel abre a impressão do navegador: aí marque <strong>Gráficos de segundo plano</strong> para o timbrado sair. O arquivo Word (.docx) leva o timbrado sempre.</p>
      <p className="text-[12px] text-apoio">Na tela aparece só o cabeçalho do timbrado, no topo da folha (a tela é contínua, sem quebra de página). O PDF e o Word mostram cada página completa, com cabeçalho e rodapé.</p>
    </section>
  );
}
