/**
 * MODELOS DE PEÇA — subir o modelo do escritório (.docx do Word, .txt ou .md) e ver como ficou antes de salvar; listar,
 * usar, ver, renomear e apagar os modelos. A conversão é feita pela API (POST /api/pecas/modelos/importar).
 */
import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, CheckCircle2, Eye, FilePlus2, FileUp, Loader2, Pencil, Trash2, Upload, X } from 'lucide-react';
import { ErroApi, pecasApi, type ImportacaoModelo, type ModeloPeca, type SessaoRito } from '../lib/api';
import { desenharDoc, estiloDaFolha, type ConfigPecas, type Documento } from '../lib/pecas/documento';
import { rotuloCampo } from '../lib/pecas/ferramentas';
import './pecas.css';
import { confirmar, perguntar } from '../ui/perguntas';
import { Modal, Blocos } from '../ui/kit';
import { useAlturaLembrada } from '../lib/altura';

const mensagemDe = (e: unknown, padrao: string) => (e instanceof ErroApi || e instanceof Error ? e.message : padrao);
const TIPOS: Array<[string, string]> = [['peticao', 'Petição'], ['inicial', 'Petição inicial'], ['contestacao', 'Contestação'], ['recurso', 'Recurso'], ['manifestacao', 'Manifestação'], ['procuracao', 'Procuração'], ['contrato', 'Contrato'], ['outro', 'Outro']];
const LIMITE = 5 * 1024 * 1024;
const ACEITOS = '.docx,.txt,.md,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain,text/markdown';
const botaoPrimario = 'k-botao k-botao-escuro k-botao-mini';
const botaoSec = 'k-botao k-botao-mini';
const campoCls = 'k-input';

const paraBase64 = (f: File) => new Promise<string>((ok, erro) => {
  const r = new FileReader();
  r.onload = () => ok(String(r.result).replace(/^data:[^,]*,/, ''));
  r.onerror = () => erro(new Error('Não foi possível ler o arquivo.'));
  r.readAsDataURL(f);
});

export function ModelosPecas({ config, onFechar, onUsar }: { sessao: SessaoRito; config: ConfigPecas | null; onFechar: () => void; onUsar: (modeloId: string | number, nome: string) => Promise<void> }) {
  const [modelos, setModelos] = useState<ModeloPeca[]>([]);
  const [carregou, setCarregou] = useState(false); // antes da resposta, nem "(0)" nem "nenhum"
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [vendo, setVendo] = useState<{ nome: string; conteudo: Documento } | null>(null);
  const [subindo, setSubindo] = useState(false);
  const carregar = () => pecasApi.modelos().then((r) => { setModelos(r.modelos); setCarregou(true); }).catch((e) => setErro(mensagemDe(e, 'Não foi possível listar os modelos.')));
  useEffect(() => { void carregar(); }, []);

  const ver = async (m: ModeloPeca) => {
    try { const r = await pecasApi.verModelo(m.id); setVendo({ nome: r.modelo.nome, conteudo: r.modelo.conteudo }); }
    catch (e) { setErro(mensagemDe(e, 'Não foi possível abrir o modelo.')); }
  };
  const renomear = async (m: ModeloPeca) => {
    const nome = (await perguntar({ titulo: 'Renomear modelo', botao: 'Renomear', campo: { rotulo: 'Novo nome do modelo', valor: m.nome } }))?.trim();
    if (!nome || nome === m.nome) return;
    try { await pecasApi.atualizarModelo(m.id, { nome }); setAviso('Modelo renomeado.'); void carregar(); }
    catch (e) { setErro(mensagemDe(e, 'Não foi possível renomear.')); }
  };
  const apagar = async (m: ModeloPeca) => {
    if (!await confirmar({ titulo: `Apagar o modelo “${m.nome}”?`, texto: 'As peças já criadas com ele continuam como estão.', botao: 'Apagar' })) return;
    try { await pecasApi.apagarModelo(m.id); setAviso('Modelo apagado.'); void carregar(); }
    catch (e) { setErro(mensagemDe(e, 'Não foi possível apagar.')); }
  };

  const lugar = useAlturaLembrada('modelos-escritorio', carregou);
  const doEscritorio = modelos.filter((m) => !m.padrao);
  const padrao = modelos.filter((m) => m.padrao);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-tinta">Modelos de peça</h1>
          <p className="mt-0.5 text-[13px] text-apoio">Suba os modelos do escritório (Word .docx, .txt ou .md). Eles aparecem em “Nova peça”, já com os campos que o Rito preenche.</p>
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={onFechar} className={botaoSec}><X className="w-3.5 h-3.5" /> Voltar às peças</button>
          <button type="button" onClick={() => setSubindo(true)} className={botaoPrimario}><Upload className="w-3.5 h-3.5" /> Subir modelo</button>
        </div>
      </div>

      {aviso && <div className="k-aviso !items-center justify-between" data-tom="ok" role="status"><span>{aviso}</span><button type="button" onClick={() => setAviso(null)} className="cursor-pointer"><X className="w-3.5 h-3.5" /></button></div>}
      {erro && <div className="k-aviso" data-tom="urgente" role="alert"><AlertTriangle className="mt-0.5 w-4 h-4 shrink-0" /><span className="flex-1">{erro}</span><button type="button" onClick={() => setErro(null)} className="cursor-pointer"><X className="w-3.5 h-3.5" /></button></div>}

      <section className="k-cartao space-y-3 p-5">
        <h2 className="text-base font-semibold text-tinta">Do escritório <span className="text-sm font-normal text-apoio">{carregou && `(${doEscritorio.length})`}</span></h2>
        <div ref={lugar.ref} className="k-lugar" style={erro ? undefined : lugar.estilo}>
        {!carregou ? (
          erro ? <p className="k-suave">Os modelos não carregaram.</p> : <Blocos linhas={Math.max(1, Math.floor((lugar.altura ?? 264) / 66))} />
        ) : doEscritorio.length === 0 ? (
          <button type="button" onClick={() => setSubindo(true)} className="w-full rounded-[var(--rito-canto)] border-2 border-dashed border-contorno p-8 text-center text-sm text-apoio transition hover:border-apoio cursor-pointer">
            <FileUp className="mx-auto mb-2 h-7 w-7 text-apoio" />
            Nenhum modelo do escritório ainda. Clique para subir o seu primeiro modelo (.docx, .txt ou .md).
          </button>
        ) : (
          <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
            {doEscritorio.map((m) => <CartaoModelo key={String(m.id)} m={m} onUsar={() => void onUsar(m.id, m.nome)} onVer={() => void ver(m)} onRenomear={() => void renomear(m)} onApagar={() => void apagar(m)} />)}
          </div>
        )}
        </div>
      </section>

      <section className="k-cartao space-y-3 p-5">
        <h2 className="text-base font-semibold text-tinta">Padrão do Rito <span className="text-sm font-normal text-apoio">{carregou && `(${padrao.length})`}</span></h2>
        {!carregou && !erro && <Blocos linhas={3} />}
        <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
          {padrao.map((m) => <CartaoModelo key={String(m.id)} m={m} onUsar={() => void onUsar(m.id, m.nome)} onVer={() => void ver(m)} />)}
        </div>
      </section>

      {subindo && (
        <SubirModelo
          config={config}
          onFechar={() => setSubindo(false)}
          onSalvo={(m, abrir) => {
            setSubindo(false);
            setAviso(`Modelo “${m.nome}” salvo: já aparece em “Nova peça”.`);
            void carregar();
            if (abrir) void onUsar(m.id, m.nome);
          }}
        />
      )}
      {vendo && <PreviaModal titulo={vendo.nome} conteudo={vendo.conteudo} config={config} onFechar={() => setVendo(null)} />}
    </div>
  );
}

function CartaoModelo({ m, onUsar, onVer, onRenomear, onApagar }: { m: ModeloPeca; onUsar: () => void; onVer: () => void; onRenomear?: () => void; onApagar?: () => void }) {
  return (
    <div className="flex flex-col justify-between gap-3 rounded-[var(--rito-canto)] border border-linha bg-recuo p-4">
      <div>
        <div className="flex items-start justify-between gap-2">
          <b className="text-sm text-tinta">{m.nome}</b>
          {m.tipo && <span className="shrink-0 rounded-[var(--rito-canto-etiqueta)] bg-solido px-2 py-0.5 text-[13px] font-medium text-apoio">{TIPOS.find(([v]) => v === m.tipo)?.[1] ?? m.tipo}</span>}
        </div>
        {m.descricao && <p className="mt-1 text-[13px] text-apoio">{m.descricao}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        <button type="button" onClick={onUsar} className={botaoPrimario}><FilePlus2 className="w-3.5 h-3.5" /> Usar</button>
        <button type="button" onClick={onVer} className={botaoSec}><Eye className="w-3.5 h-3.5" /> Ver</button>
        {onRenomear && <button type="button" onClick={onRenomear} className={botaoSec} title="Renomear"><Pencil className="w-3.5 h-3.5" /></button>}
        {onApagar && <button type="button" onClick={onApagar} className={botaoSec} title="Apagar"><Trash2 className="w-3.5 h-3.5" /></button>}
      </div>
    </div>
  );
}

// folha só de leitura para ver o modelo como vai ficar
function Folha({ conteudo, config }: { conteudo: Documento; config: ConfigPecas | null }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => { if (ref.current) desenharDoc(ref.current, conteudo); }, [conteudo]);
  return (
    <div className="rito-pecas">
      <div className="mesa max-h-[60vh] overflow-auto rounded-[var(--rito-canto)] p-4">
        <div style={{ zoom: 0.62 }}>
          <div ref={ref} className={`folha num-${config?.numeracao_titulos ?? 'romanos'}`} style={(config ? estiloDaFolha(config) : {}) as React.CSSProperties} />
        </div>
      </div>
    </div>
  );
}

function PreviaModal({ titulo, conteudo, config, onFechar }: { titulo: string; conteudo: Documento; config: ConfigPecas | null; onFechar: () => void }) {
  return <Modal titulo={titulo} onFechar={onFechar} largura={820}><Folha conteudo={conteudo} config={config} /></Modal>;
}

function SubirModelo({ config, onFechar, onSalvo }: { config: ConfigPecas | null; onFechar: () => void; onSalvo: (m: ModeloPeca, abrir: boolean) => void }) {
  const entrada = useRef<HTMLInputElement>(null);
  const [arquivo, setArquivo] = useState<File | null>(null);
  const [b64, setB64] = useState('');
  const [nome, setNome] = useState('');
  const [tipo, setTipo] = useState('peticao');
  const [converter, setConverter] = useState(true);
  const [previa, setPrevia] = useState<ImportacaoModelo | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [arrastando, setArrastando] = useState(false);

  const analisar = async (f: File, conv = converter) => {
    setErro(null); setPrevia(null);
    if (!/\.(docx|txt|md|markdown)$/i.test(f.name)) { setErro(/\.doc$/i.test(f.name) ? 'Arquivo .doc antigo: abra no Word e salve como .docx.' : 'Use um arquivo .docx, .txt ou .md.'); return; }
    if (f.size > LIMITE) { setErro('Arquivo grande demais (máximo 5 MB).'); return; }
    setOcupado(true);
    try {
      const dados = await paraBase64(f);
      setArquivo(f); setB64(dados);
      if (!nome) setNome(f.name.replace(/\.[a-z0-9]+$/i, ''));
      if (/contesta/i.test(f.name)) setTipo('contestacao'); else if (/inicial/i.test(f.name)) setTipo('inicial'); else if (/procura/i.test(f.name)) setTipo('procuracao'); else if (/recurso|apela/i.test(f.name)) setTipo('recurso'); else if (/contrato/i.test(f.name)) setTipo('contrato');
      setPrevia(await pecasApi.importarModelo({ nome_arquivo: f.name, conteudo_base64: dados, converter_marcadores: conv, so_previa: true }));
    } catch (e) { setErro(mensagemDe(e, 'Não foi possível ler o modelo.')); }
    finally { setOcupado(false); }
  };
  const salvar = async (abrir: boolean) => {
    if (!arquivo || !b64) return;
    setOcupado(true); setErro(null);
    try {
      const r = await pecasApi.importarModelo({ nome_arquivo: arquivo.name, conteudo_base64: b64, nome: nome.trim() || undefined, tipo, converter_marcadores: converter });
      if (r.modelo) onSalvo(r.modelo, abrir);
    } catch (e) { setErro(mensagemDe(e, 'Não foi possível salvar o modelo.')); }
    finally { setOcupado(false); }
  };

  return (
    <Modal titulo="Subir modelo de peça" onFechar={onFechar} largura={1040}>
      <div className="space-y-4">
        <div className="grid min-h-0 flex-1 gap-5 overflow-y-auto md:grid-cols-5">
          <div className="space-y-3 md:col-span-2">
            <div
              onDragOver={(e) => { e.preventDefault(); setArrastando(true); }}
              onDragLeave={() => setArrastando(false)}
              onDrop={(e) => { e.preventDefault(); setArrastando(false); const f = e.dataTransfer.files[0]; if (f) void analisar(f); }}
              onClick={() => entrada.current?.click()}
              className={`cursor-pointer rounded-[var(--rito-canto)] border-2 border-dashed p-6 text-center transition ${arrastando ? 'border-botao bg-recuo' : 'border-contorno hover:border-apoio'}`}
            >
              {ocupado && !previa ? <Loader2 className="mx-auto mb-2 h-6 w-6 animate-spin text-apoio" /> : <FileUp className="mx-auto mb-2 h-6 w-6 text-apoio" />}
              <p className="text-sm font-medium text-tinta">{arquivo ? arquivo.name : 'Arraste o arquivo aqui ou clique para escolher'}</p>
              <p className="mt-1 text-[13px] text-apoio">Word (.docx), texto (.txt) ou Markdown (.md), até 5 MB</p>
              <input ref={entrada} type="file" accept={ACEITOS} className="hidden" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f) void analisar(f); }} />
            </div>
            <label className="block text-[13px] font-medium text-apoio">Nome do modelo
              <input value={nome} onChange={(e) => setNome(e.target.value)} maxLength={120} placeholder="ex.: Inicial — consumidor (negativação)" className={`${campoCls} mt-1`} />
            </label>
            <label className="block text-[13px] font-medium text-apoio">Tipo
              <select value={tipo} onChange={(e) => setTipo(e.target.value)} className={`${campoCls} mt-1`}>{TIPOS.map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select>
            </label>
            <label className="flex items-start gap-2 text-[13px] text-apoio">
              <input type="checkbox" className="mt-0.5" checked={converter} onChange={(e) => { setConverter(e.target.checked); if (arquivo) void analisar(arquivo, e.target.checked); }} />
              <span>Transformar marcadores em campos: <span className="font-mono">[NOME DO CLIENTE]</span>, <span className="font-mono">«VARA»</span>, <span className="font-mono">&lt;&lt;CPF&gt;&gt;</span> viram campos que o Rito preenche com os dados do processo.</span>
            </label>
            {erro && <p className="flex items-start gap-1.5 text-[13px] text-vermelho"><AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />{erro}</p>}
            {previa && (
              <div className="space-y-2 rounded-[var(--rito-canto)] bg-recuo p-3 text-[13px]">
                <p className="flex items-center gap-1.5 font-medium text-verde"><CheckCircle2 className="h-3.5 w-3.5" /> Lido: {previa.resumo.paragrafos} parágrafos, {previa.resumo.titulos} títulos, {previa.resumo.citacoes} citações, {previa.resumo.listas} listas{previa.resumo.imagens ? `, ${previa.resumo.imagens} imagens` : ''}.</p>
                {previa.campos.length > 0 ? (
                  <div>
                    <p className="mb-1 text-apoio">Campos ({previa.campos.length}):</p>
                    <div className="flex flex-wrap gap-1">{previa.campos.map((c) => <span key={c} className="rounded-[var(--rito-canto-etiqueta)] bg-amarelo/10 px-2 py-0.5 text-[13px] text-amarelo" title={`{{${c}}}`}>{rotuloCampo(c)}</span>)}</div>
                  </div>
                ) : <p className="text-apoio">Nenhum campo. Depois de salvar, dá para inserir campos no editor (botão {'{ }'}).</p>}
                {previa.trocas.length > 0 && (
                  <details><summary className="cursor-pointer text-apoio">{previa.trocas.length} marcador(es) convertido(s)</summary>
                    <ul className="mt-1 space-y-0.5 font-mono text-[13px] text-apoio">{previa.trocas.map(([de, para]) => <li key={de}>{de} → {para}</li>)}</ul>
                  </details>
                )}
                {previa.avisos.map((a) => <p key={a} className="flex items-start gap-1.5 text-apoio"><AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" />{a}</p>)}
              </div>
            )}
          </div>
          <div className="min-h-0 md:col-span-3">
            {previa?.conteudo ? <Folha conteudo={previa.conteudo} config={config} /> : (
              <div className="grid h-full min-h-64 place-items-center rounded-[var(--rito-canto)] bg-recuo p-6 text-center text-[13px] text-apoio">A prévia do modelo aparece aqui, já na formatação do escritório.</div>
            )}
          </div>
        </div>
        <div className="k-pe-preso flex flex-wrap justify-end gap-2 border-t border-linha pt-4">
          <button type="button" onClick={onFechar} className={botaoSec}>Cancelar</button>
          <button type="button" disabled={!previa || ocupado} onClick={() => void salvar(false)} className={botaoSec}>Salvar modelo</button>
          <button type="button" disabled={!previa || ocupado} onClick={() => void salvar(true)} className={botaoPrimario}>{ocupado ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <FilePlus2 className="h-3.5 w-3.5" />} Salvar e criar peça</button>
        </div>
      </div>
    </Modal>
  );
}
