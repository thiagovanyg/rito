import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { EnviarAoDrive, SeloDrive } from '../components/EnviarAoDrive';
import { contem } from '../lib/busca';
import {
  AlertTriangle,
  Check,
  Copy,
  Download,
  Eye,
  FileText,
  FileCheck2,
  FilePlus2,
  GitBranchPlus,
  MessageSquareText,
  Plus,
  Upload,
  X,
} from 'lucide-react';
import {
  arquivosApi,
  clientesApi,
  documentosApi,
  ErroApi,
  processosApi,
  type Cliente,
  type DocumentoArquivo,
  type DocumentoPendente,
  type ProcessoResumo,
} from '../lib/api';
import { dataDoMomento, formatarDataCurta } from '../lib/format';

import { Avatar, Botao, Busca, Chips, FalhaAoCarregar, Grupo, Pilula, Tabela, Vazio, type Coluna, Modal, Blocos } from '../ui/kit';
import { VerDocumento } from '../components/VerDocumento';
import { FilaDrive } from './Integracoes';
import { fecharItem, useItem, useAba } from '../lib/endereco';
import { TrocaSuave } from '../ui/troca';
function lerArquivoBase64(file: File): Promise<string> {
  return new Promise((ok, erro) => {
    const reader = new FileReader();
    reader.onload = () => ok(String(reader.result || ''));
    reader.onerror = () => erro(new Error('Falha ao ler arquivo.'));
    reader.readAsDataURL(file);
  });
}

function formatarTamanho(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function PaginaDocumentos({ veDrive = false, noDrive = false }: { veDrive?: boolean; noDrive?: boolean }) {
  const [aba, setAba] = useAba<'cofre' | 'pendentes' | 'drive'>(veDrive ? ['cofre', 'pendentes', 'drive'] : ['cofre', 'pendentes'], veDrive && noDrive ? 'drive' : 'cofre');
  const [busca, setBusca] = useState('');
  const [vendo, setVendo] = useState<DocumentoArquivo | null>(null);
  const [arquivos, setArquivos] = useState<DocumentoArquivo[]>([]);
  const [docs, setDocs] = useState<DocumentoPendente[]>([]);
  const [clientes, setClientes] = useState<Cliente[]>([]);
  const [processos, setProcessos] = useState<ProcessoResumo[]>([]);
  const [filtro, setFiltro] = useState<'pendente' | 'recebido' | 'todos'>('pendente');
  const [mensagemCobranca, setMensagemCobranca] = useState<string | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [carregou, setCarregou] = useState(false); // antes da resposta, nem "0" nem "nenhum"

  // Modal upload / adendo
  const [modalUpload, setModalUpload] = useState(false);
  const [paiAdendo, setPaiAdendo] = useState<DocumentoArquivo | null>(null);
  const [tituloArq, setTituloArq] = useState('');
  const [clienteArq, setClienteArq] = useState('');
  const [processoArq, setProcessoArq] = useState('');
  const [assinadoArq, setAssinadoArq] = useState(true);
  const [fileSel, setFileSel] = useState<File | null>(null);
  const [erroModal, setErroModal] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);

  // Modal solicitar pendente
  const [modalNovo, setModalNovo] = useState(false);
  const [clienteId, setClienteId] = useState('');
  const [descricao, setDescricao] = useState('');
  const [ate, setAte] = useState('');

  // ?documento=ID (vindo da busca): abre o próprio documento
  const noEndereco = useItem('documento');
  useEffect(() => {
    const d = noEndereco ? arquivos.find((a) => a.id === noEndereco) : null;
    if (d) setVendo(d);
  }, [noEndereco, arquivos]);

  async function carregar() {
    setErro(null);
    try {
      let faltouLista = false;
      const [arqs, d, c, p] = await Promise.all([
        arquivosApi.listar(),
        documentosApi.listarPendentes(filtro),
        clientesApi.listar().catch(() => { faltouLista = true; return { clientes: [] }; }),
        processosApi.listar().catch(() => { faltouLista = true; return { processos: [] }; }),
      ]);
      if (faltouLista) setErro('Não consegui carregar a lista de clientes ou de processos. Recarregue a página antes de subir ou pedir um documento.');
      setFalhou(false);
      setCarregou(true);
      setArquivos(arqs.documentos);
      setDocs(d.documentos);
      setClientes(c.clientes);
      setProcessos(p.processos);
    } catch (err) {
      setFalhou(true);
      setErro(err instanceof ErroApi ? err.message : 'Não consegui carregar os documentos.');
    }
  }

  useEffect(() => {
    void carregar();
  }, [filtro]);

  const agrupados = useMemo(() => {
    const originais = arquivos.filter((a) => !a.documento_pai_id);
    const adendosPorPai = new Map<number, DocumentoArquivo[]>();
    for (const a of arquivos) {
      if (a.documento_pai_id) {
        const list = adendosPorPai.get(a.documento_pai_id) || [];
        list.push(a);
        adendosPorPai.set(a.documento_pai_id, list);
      }
    }
    return originais.map((orig) => ({ orig, adendos: adendosPorPai.get(orig.id) || [] }));
  }, [arquivos]);

  async function enviarArquivo(e: FormEvent) {
    e.preventDefault();
    if (!fileSel || !tituloArq.trim()) {
      setErroModal('Informe o título e selecione um arquivo.');
      return;
    }
    setSalvando(true);
    setErroModal(null);
    setErro(null);
    try {
      const b64 = await lerArquivoBase64(fileSel);
      await arquivosApi.enviar({
        documento_pai_id: paiAdendo?.id,
        cliente_id: !paiAdendo && clienteArq ? Number(clienteArq) : undefined,
        processo_id: !paiAdendo && processoArq ? Number(processoArq) : undefined,
        titulo: tituloArq.trim(),
        nome_arquivo: fileSel.name,
        conteudo_base64: b64,
        assinado: assinadoArq,
      });
      setModalUpload(false);
      setPaiAdendo(null);
      setTituloArq('');
      setFileSel(null);
      setAviso(paiAdendo ? 'Adendo imutável anexado ao documento original.' : 'Documento salvo no cofre privado.');
      await carregar();
    } catch (err) {
      setErroModal(err instanceof ErroApi ? err.message : 'Erro ao enviar arquivo.');
    } finally {
      setSalvando(false);
    }
  }

  async function solicitarDocumento(e: FormEvent) {
    e.preventDefault();
    if (!clienteId || !descricao.trim()) {
      setErroModal('Selecione o cliente e descreva o documento.');
      return;
    }
    setSalvando(true);
    setErroModal(null);
    setErro(null);
    try {
      await documentosApi.criarPendente({
        cliente_id: Number(clienteId),
        descricao: descricao.trim(),
        ate: ate || undefined,
      });
      setModalNovo(false);
      setDescricao('');
      setAte('');
      await carregar();
    } catch (err) {
      setErroModal(err instanceof ErroApi ? err.message : 'Erro ao solicitar documento.');
    } finally {
      setSalvando(false);
    }
  }

  async function marcarRecebido(id: number) {
    try {
      await documentosApi.recebido(id);
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao marcar como recebido.');
    }
  }

  async function gerarCobranca(id: number) {
    try {
      const r = await documentosApi.cobrar(id);
      setMensagemCobranca(r.mensagem_sugerida);
      setCopiado(false);
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao gerar mensagem de cobrança.');
    }
  }

  const termo = busca.trim();
  const casa = (...v: Array<string | null | undefined>) => contem(termo, ...v);
  const linhasArq = agrupados.filter(({ orig, adendos }) => casa(orig.titulo, orig.cliente_nome, orig.numero_cnj, orig.nome_arquivo, ...adendos.map((d) => d.titulo)));
  const linhasPed = docs.filter((d) => casa(d.descricao, d.cliente_nome));

  const abrirUpload = (pai: DocumentoArquivo | null) => {
    setErroModal(null); setPaiAdendo(pai); setTituloArq(pai ? `Adendo — ${pai.titulo}` : ''); setFileSel(null); setModalUpload(true);
  };

  const destinoDe = (d: DocumentoArquivo) => (d.numero_cnj ? `O arquivo vai para a pasta do processo ${d.numero_cnj}.` : d.cliente_nome ? `O arquivo vai para a pasta do cliente ${d.cliente_nome}.` : 'O arquivo vai para a pasta do cartão a que pertence.');

  const colArq: Coluna<(typeof agrupados)[number]>[] = [
    { id: 'doc', titulo: 'Documento', ordem: (l) => l.orig.titulo.toLowerCase(), celula: ({ orig, adendos }) => (
      <div className="flex items-center gap-2 min-w-0 flex-wrap">
      <button type="button" className="k-doc" onClick={() => setVendo(orig)}>
        <span className="k-doc-icone" data-tipo={orig.mime === 'application/pdf' ? 'pdf' : orig.mime.startsWith('image/') ? 'img' : 'outro'}>
          {orig.mime === 'application/pdf' ? 'PDF' : orig.mime.startsWith('image/') ? 'IMG' : (orig.nome_arquivo.split('.').pop() || 'ARQ').slice(0, 4).toUpperCase()}
        </span>
        <span className="min-w-0">
          <b className="truncate block">{orig.titulo}</b>
          <small className="truncate block">{orig.assinado ? 'Assinado · ' : ''}{orig.nome_arquivo} · {formatarTamanho(orig.tamanho_bytes)}{adendos.length ? ` · ${adendos.length} adendo${adendos.length > 1 ? 's' : ''}` : ''}</small>
        </span>
      </button>
      {orig.no_drive && <SeloDrive link={orig.drive_link} />}
      </div>
    ) },
    { id: 'cli', titulo: 'Cliente e processo', ordem: (l) => (l.orig.cliente_nome || '').toLowerCase(), celula: ({ orig }) => (
      <span className="k-celula-nome">
        <Avatar nome={orig.cliente_nome || '?'} tamanho={26} />
        <span className="min-w-0"><span className="truncate block max-w-[220px]">{orig.cliente_nome || 'Sem cliente'}</span><small className="k-mono k-suave block">{orig.numero_cnj || 'sem processo'}</small></span>
      </span>
    ) },
    { id: 'data', titulo: 'Data', classe: 'k-num', ordem: (l) => l.orig.criado_em, celula: ({ orig }) => <span className="k-suave">{dataDoMomento(orig.criado_em)}</span> },
    { id: 'acao', titulo: '', classe: 'k-acao', celula: ({ orig }) => (
      <div className="flex gap-1.5 justify-end">
        <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => setVendo(orig)}><Eye className="w-3.5 h-3.5" /> Ver</button>
        {!orig.no_drive && <EnviarAoDrive soIcone rotulo="Enviar ao Drive" docs={[orig]} destino={destinoDe(orig)} onFeito={() => void carregar()} />}
        <button type="button" className="sl-icone-btn k-icone-borda" title="Anexar adendo" aria-label="Anexar adendo" onClick={() => abrirUpload(orig)}><GitBranchPlus className="w-3.5 h-3.5" /></button>
        <a className="sl-icone-btn k-icone-borda" title="Baixar" aria-label="Baixar" href={arquivosApi.urlDownload(orig.id)}><Download className="w-3.5 h-3.5" /></a>
      </div>
    ) },
  ];

  const colPed: Coluna<DocumentoPendente>[] = [
    { id: 'desc', titulo: 'O que foi pedido', ordem: (d) => d.descricao.toLowerCase(), celula: (d) => <b className="font-medium">{d.descricao}</b> },
    { id: 'cli', titulo: 'Cliente', ordem: (d) => (d.cliente_nome || '').toLowerCase(), celula: (d) => d.cliente_nome
      ? <span className="k-celula-nome"><Avatar nome={d.cliente_nome} tamanho={26} /><span className="truncate max-w-[180px]">{d.cliente_nome}</span></span>
      : <span className="k-suave">—</span> },
    { id: 'ate', titulo: 'Entregar até', classe: 'k-num', ordem: (d) => d.ate || '9999', celula: (d) => <span className="k-suave">{d.ate ? formatarDataCurta(d.ate) : '—'}</span> },
    { id: 'sit', titulo: 'Situação', celula: (d) => d.situacao === 'pendente' ? <Pilula tom="alerta">Esperando</Pilula> : <Pilula tom="ok">Recebido</Pilula> },
    { id: 'acao', titulo: '', classe: 'k-acao', celula: (d) => d.situacao === 'pendente' ? (
      <div className="flex gap-1.5 justify-end">
        <button type="button" className="sl-icone-btn k-icone-borda" title="Gerar mensagem de cobrança" aria-label="Cobrar" onClick={() => void gerarCobranca(d.id)}><MessageSquareText className="w-3.5 h-3.5" /></button>
        <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => void marcarRecebido(d.id)}><Check className="w-3.5 h-3.5" /> Recebido</button>
      </div>
    ) : null },
  ];

  return (
    <div className="space-y-4">
      {aviso && (
        <div className="k-aviso-linha flex items-center justify-between rounded-[var(--rito-canto)]">
          <span>{aviso}</span>
          <button type="button" onClick={() => setAviso(null)} className="cursor-pointer" aria-label="Fechar"><X className="w-3.5 h-3.5" /></button>
        </div>
      )}
      {erro && !(falhou && !(arquivos.length || docs.length)) && <div className="k-aviso" data-tom="urgente"><AlertTriangle className="w-4 h-4 mt-0.5" />{erro}</div>}
      {mensagemCobranca && (
        <div className="k-cartao p-5 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[13px] font-medium">Mensagem pronta para enviar ao cliente</span>
            <div className="flex items-center gap-2">
              <button type="button" className="sl-btn-escuro sl-btn-mini" onClick={() => { void navigator.clipboard.writeText(mensagemCobranca); setCopiado(true); }}>
                <Copy className="w-3 h-3" /> {copiado ? 'Copiado!' : 'Copiar'}
              </button>
              <button type="button" onClick={() => setMensagemCobranca(null)} className="sl-icone-btn" aria-label="Fechar"><X className="w-4 h-4" /></button>
            </div>
          </div>
          <pre className="whitespace-pre-wrap font-sans text-[13px] bg-recuo rounded-[var(--rito-canto)] p-3.5">{mensagemCobranca}</pre>
        </div>
      )}
      <Grupo pasta icone={FileText} titulo="Arquivos e pedidos"
        meio={aba === 'drive' ? undefined : <Busca valor={busca} onChange={setBusca} placeholder={aba === 'cofre' ? 'Título, cliente, processo ou arquivo' : 'Pedido ou cliente'} />}
        extra={<>
          <div className="k-abas">
            <button type="button" data-ativo={aba === 'cofre'} onClick={() => setAba('cofre')}>Arquivos <span className="k-abas-n">{!carregou ? '—' : agrupados.length}</span></button>
            <button type="button" data-ativo={aba === 'pendentes'} onClick={() => setAba('pendentes')}>Pedidos ao cliente <span className="k-abas-n">{!carregou ? '—' : docs.length}</span></button>
            {veDrive && <button type="button" data-ativo={aba === 'drive'} onClick={() => setAba('drive')}>Para o Drive</button>}
          </div>
          {aba === 'cofre' && <EnviarAoDrive marcados={false} rotulo="Enviar vários ao Drive" docs={linhasArq.map((l) => l.orig)} destino="Cada arquivo vai para a pasta do cliente (ou do processo) a que pertence. Marque os que quer enviar." onFeito={() => void carregar()} />}
          {aba === 'cofre' && <Botao escuro icone={Upload} onClick={() => abrirUpload(null)}>Subir documento</Botao>}
          {aba === 'pendentes' && <Botao escuro icone={Plus} onClick={() => { setErroModal(null); setModalNovo(true); }}>Pedir ao cliente</Botao>}
        </>}>
        <TrocaSuave chave={aba}>
          {aba === 'pendentes' && (
            <div className="k-barra mb-2">
              <Chips valor={filtro} onChange={setFiltro} opcoes={[{ id: 'pendente', rotulo: 'Esperando' }, { id: 'recebido', rotulo: 'Recebidos' }, { id: 'todos', rotulo: 'Todos' }]} />
            </div>
          )}
          {aba === 'drive' ? <FilaDrive /> : falhou && !arquivos.length && !docs.length ? (
            <FalhaAoCarregar oQue="os documentos" onTentar={() => void carregar()} />
          ) : !carregou ? (
            <div className="k-tabela-caixa"><Blocos tipo="tabela" linhas={8} /></div>
          ) : aba === 'cofre' ? (
            <Tabela colunas={colArq} linhas={linhasArq} chave={(l) => l.orig.id} rotulo="documentos" reiniciarCom={termo}
              vazio={<Vazio icone={FilePlus2} titulo={termo ? 'Nada encontrado' : 'Nenhum arquivo ainda'}>{termo ? 'Tente outro termo.' : 'Suba contratos, procurações ou comprovantes (PDF, imagem, DOCX ou TXT, até 5 MB).'}</Vazio>} />
          ) : (
            <Tabela colunas={colPed} linhas={linhasPed} chave={(d) => d.id} rotulo="pedidos" reiniciarCom={termo + filtro}
              vazio={<Vazio icone={FileCheck2} titulo="Nenhum pedido neste filtro" />} />
          )}
        </TrocaSuave>
      </Grupo>

      {vendo && <VerDocumento doc={vendo} onFechar={() => { setVendo(null); if (noEndereco) fecharItem('documento'); }} />}

      {/* Modal: Upload ou Adendo */}
      {modalUpload && (
        <Modal titulo={paiAdendo ? 'Anexar adendo imutável' : 'Subir documento privado'} onFechar={() => setModalUpload(false)} largura={460}>
          <div className="space-y-4">
            {paiAdendo && (
              <div className="rounded-[var(--rito-canto)] bg-recuo px-3.5 py-2.5 text-[13px] text-tinta">
                Ligado ao original: <strong>{paiAdendo.titulo}</strong> (o documento original permanece intacto).
              </div>
            )}
            <form onSubmit={enviarArquivo} className="space-y-3.5">
              {erroModal && (
                <div role="alert" className="k-aviso" data-tom="urgente">
                  {erroModal}
                </div>
              )}
              <div>
                <label className="block text-[14px] text-apoio mb-1.5">Título</label>
                <input
                  required
                  value={tituloArq}
                  onChange={(e) => setTituloArq(e.target.value)}
                  placeholder="Ex.: Contrato de honorários assinado"
                  className="k-input"
                />
              </div>
              {!paiAdendo && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-[14px] text-apoio mb-1.5">Cliente</label>
                    <select
                      value={clienteArq}
                      onChange={(e) => setClienteArq(e.target.value)}
                      className="k-input"
                    >
                      <option value="">Selecione</option>
                      {clientes.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.nome}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-[14px] text-apoio mb-1.5">Processo (opcional)</label>
                    <select
                      value={processoArq}
                      onChange={(e) => setProcessoArq(e.target.value)}
                      className="k-input"
                    >
                      <option value="">Nenhum</option>
                      {processos.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.numero_cnj}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
              )}
              <div>
                <label className="block text-[14px] text-apoio mb-1.5">
                  Arquivo (PDF, PNG, JPG, WEBP, DOCX ou TXT · máx. 5 MB)
                </label>
                <input
                  type="file"
                  required
                  accept=".pdf,.png,.jpg,.jpeg,.webp,.docx,.txt"
                  onChange={(e) => setFileSel(e.target.files?.[0] || null)}
                  className="k-input !h-auto !py-2"
                />
              </div>
              {!paiAdendo && (
                <label className="flex items-center gap-2 text-[13px] text-tinta cursor-pointer">
                  <input
                    type="checkbox"
                    checked={assinadoArq}
                    onChange={(e) => setAssinadoArq(e.target.checked)}
                    className="accent-tinta"
                  />
                  Documento assinado (trava imutável: não pode ser sobrescrito nem excluído)
                </label>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalUpload(false)} className="k-botao">
                  Cancelar
                </button>
                <button type="submit" disabled={salvando} className="k-botao k-botao-escuro">
                  {salvando ? 'Enviando...' : 'Salvar no cofre'}
                </button>
              </div>
            </form>
          </div>
        </Modal>
      )}

      {/* Modal: Solicitar pendente */}
      {modalNovo && (
        <Modal titulo="Solicitar documento ao cliente" onFechar={() => setModalNovo(false)} largura={460}>
          <div className="space-y-4">
            <form onSubmit={solicitarDocumento} className="space-y-3.5">
              {erroModal && (
                <div role="alert" className="k-aviso" data-tom="urgente">
                  {erroModal}
                </div>
              )}
              <div>
                <label className="block text-[14px] text-apoio mb-1.5">Cliente</label>
                <select
                  required
                  value={clienteId}
                  onChange={(e) => setClienteId(e.target.value)}
                  className="k-input"
                >
                  <option value="">Selecione o cliente</option>
                  {clientes.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.nome}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-[14px] text-apoio mb-1.5">Documento</label>
                <input
                  required
                  value={descricao}
                  onChange={(e) => setDescricao(e.target.value)}
                  placeholder="Ex.: Procuração assinada"
                  className="k-input"
                />
              </div>
              <div>
                <label className="block text-[14px] text-apoio mb-1.5">Data limite (opcional)</label>
                <input
                  type="date"
                  value={ate}
                  onChange={(e) => setAte(e.target.value)}
                  className="k-input"
                />
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button type="button" onClick={() => setModalNovo(false)} className="k-botao">
                  Cancelar
                </button>
                <button type="submit" disabled={salvando} className="k-botao k-botao-escuro">
                  {salvando ? 'Salvando...' : 'Salvar'}
                </button>
              </div>
            </form>
          </div>
        </Modal>
      )}
    </div>
  );
}
