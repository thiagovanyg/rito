// Uma linha da fila e, aberta, o texto, a decisão e os dados.
import { useEffect, useLayoutEffect, useRef, useState, type SyntheticEvent } from 'react';
import { Ban, CalendarCheck, CalendarSearch, ChevronDown, Copy, ExternalLink, FileBadge, Files, FolderOpen, FolderSearch, Repeat } from 'lucide-react';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../ui/novo/collapsible';
import { Badge } from '../../ui/novo/badge';
import { Button } from '../../ui/novo/button';
import { Spinner } from '../../ui/novo/spinner';
import { intimacoesApi, type DetalheIntimacao } from '../../lib/api-intimacoes';
import { abrirItem } from '../../lib/endereco';
import { explicaRecesso } from '../../lib/publicacoes-dias';
import type { ItemFila } from './api';
import { br, diaDa, diasAte, falta, resolvida, tom } from './logica';
import { Decisao, nomeDaFonte, nomeDe, type Contexto } from './Decisao';
import { Analise, PARA } from './Analise';
import type { AcaoIa } from './api';

const SITUACAO = { data: [CalendarSearch, 'Data a conferir'], repetida: [Files, 'Possível repetida'], processo: [FolderSearch, 'Sem processo'] } as const;
const linkSeguro = (url?: string | null) => (url && /^https?:\/\//i.test(url.trim()) ? url.trim() : null);

function Vence({ p, hoje }: { p: ItemFila; hoje: string }) {
  const d = diaDa(p);
  const classe = 'pub-prazo flex flex-col items-start tabular-nums';
  if (p.lida_em && !p.prazos.length) return <span className="pub-prazo text-muted-foreground">{p.juntada_por ? 'Juntada' : 'Lida'}</span>;
  if (!d) return <span className={`${classe} text-atencao`}><b className="font-semibold">Sem sugestão</b><span className="text-xs">leia o texto</span></span>;
  if (p.data_a_conferir && !resolvida(p)) return <span className={`${classe} text-atencao`}><b className="font-semibold">{br(d)}?</b><span className="text-xs">data incerta</span></span>;
  const t = tom(d, hoje);
  return (
    <span className={classe}>
      {t === 'hoje' || t === 'amanha'
        ? <Badge variant={t}>{diasAte(d, hoje) < 0 ? 'Atrasado' : t === 'hoje' ? 'Hoje' : 'Amanhã'}</Badge>
        : <b className={`font-semibold ${t ? 'text-atencao' : ''}`}>{br(d)}</b>}
      {(t !== 'hoje' && t !== 'amanha' || diasAte(d, hoje) < 0) && <span className="text-xs text-muted-foreground">{diasAte(d, hoje) < 0 ? `${br(d)}, há ${-diasAte(d, hoje) === 1 ? '1 dia' : `${-diasAte(d, hoje)} dias`}` : falta(d, hoje)}</span>}
    </span>
  );
}

/** Certidão oficial (PDF): nem toda publicação tem, e a recusa aparece aqui em vez de abrir uma aba às cegas. */
function Certidao({ id }: { id: number }) {
  const [baixando, setBaixando] = useState(false);
  const [erro, setErro] = useState('');
  async function baixar() {
    setBaixando(true);
    setErro('');
    try {
      const r = await fetch(intimacoesApi.urlCertidao(id), { credentials: 'include' });
      if (!r.ok || !(r.headers.get('Content-Type') || '').includes('pdf')) {
        const dados = await r.json().catch(() => null) as { erro?: string } | null;
        throw new Error(dados?.erro ? `Certidão: ${dados.erro}` : `Não foi possível baixar a certidão (HTTP ${r.status}).`);
      }
      const nome = /filename="?([^";]+)"?/.exec(r.headers.get('Content-Disposition') || '')?.[1] || `certidao-${id}.pdf`;
      const url = URL.createObjectURL(await r.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = nome;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (e) {
      setErro(e instanceof Error && !(e instanceof TypeError) ? e.message : 'Não foi possível baixar a certidão agora.');
    } finally {
      setBaixando(false);
    }
  }
  return (
    <>
      <Button variant="ghost" size="sm" disabled={baixando} onClick={() => void baixar()}>{baixando ? <Spinner data-icon="inline-start" /> : <FileBadge data-icon="inline-start" />}Certidão</Button>
      {erro && <p role="alert" className="basis-full text-hoje">{erro}</p>}
    </>
  );
}

/** texto comprido vem recolhido: rola dentro da caixa ou abre inteiro */
function Texto({ p, texto, falhou, tentar }: { p: ItemFila; texto: string | null; falhou: boolean; tentar: () => void }) {
  const el = useRef<HTMLDivElement>(null);
  const [longo, setLongo] = useState(false);
  const [todo, setTodo] = useState(false);
  const [fim, setFim] = useState(false);
  useLayoutEffect(() => {
    const medir = () => setLongo((el.current?.scrollHeight ?? 0) > 300);
    medir();
    void document.fonts.ready.then(medir);
    window.addEventListener('resize', medir);
    return () => window.removeEventListener('resize', medir);
  }, [texto]);
  const preso = longo && !todo;
  const link = linkSeguro(p.link);
  return (
    <article>
      <header className="flex flex-wrap items-center justify-between gap-x-4">
        <h3 className="text-base font-semibold">{[p.tipo_comunicacao, p.tipo_documento].filter(Boolean).join(' · ') || 'Comunicação'}</h3>
        <span className="flex flex-wrap">
          {p.fontes.includes('djen') && <Certidao id={p.id} />}
          {link && <Button variant="ghost" size="sm" asChild><a href={link} target="_blank" rel="noopener noreferrer"><ExternalLink data-icon="inline-start" />Site do tribunal</a></Button>}
        </span>
      </header>
      {falhou ? <p role="alert" className="mt-3">O texto não carregou. <Button variant="link" className="p-0" onClick={tentar}>Tentar de novo</Button></p>
        : texto === null ? <Spinner className="mt-3" /> : (
          <div ref={el} id={`pub-texto-${p.id}`} role="region" aria-label="Texto oficial" tabIndex={preso ? 0 : -1} className="pub-texto mt-3 outline-none focus-visible:ring-[3px] focus-visible:ring-ring" data-preso={preso} data-fim={fim}
            onScroll={preso ? (e) => setFim(e.currentTarget.scrollTop + e.currentTarget.clientHeight >= e.currentTarget.scrollHeight - 4) : undefined}>{texto || 'Sem texto.'}</div>
        )}
      {longo && (
        <Button variant="outline" size="sm" className="mt-3" aria-expanded={todo} aria-controls={`pub-texto-${p.id}`} onClick={() => { setTodo(!todo); setFim(false); if (todo && el.current) el.current.scrollTop = 0; }}>
          {todo ? 'Mostrar menos' : 'Mostrar tudo'}<ChevronDown data-icon="inline-end" className={todo ? 'rotate-180' : ''} />
        </Button>
      )}
    </article>
  );
}

function Corpo({ p, abrirForm, ...c }: Contexto & { p: ItemFila; abrirForm?: boolean }) {
  const [detalhe, setDetalhe] = useState<DetalheIntimacao | null>(null);
  const [falhou, setFalhou] = useState(false);
  const carregar = () => { setFalhou(false); intimacoesApi.detalhe(p.id).then(setDetalhe).catch(() => setFalhou(true)); };
  useEffect(carregar, [p.id]);
  const advogados = detalhe?.intimacao.advogados ?? [];
  const destinatarios = detalhe?.intimacao.destinatarios ?? [];
  const [copiado, setCopiado] = useState<string | null>(null);
  const copiar = () => navigator.clipboard.writeText(p.numero_cnj).then(() => setCopiado('Copiado'), () => setCopiado('Selecione o número e copie'));
  const recesso = explicaRecesso(p.data_disponibilizacao, p.data_publicacao);
  // "Usar no prazo": guarda no rascunho e refaz o formulário já preenchido
  const [pedido, setPedido] = useState(0);
  const usar = (a: AcaoIa) => {
    c.rascunhos.current[p.id] = { ...c.rascunhos.current[p.id], oque: a.o_que, dias: String(a.dias), corridos: !a.dias_uteis };
    setPedido((n) => n + 1);
    setTimeout(() => document.getElementById(`pub-${p.id}o`)?.focus(), 80);
  };
  const contraria = p.ia.estado === 'pronta' && p.ia.destinatario?.para === 'contraria';
  return (
    <div className="pub-corpo">
      <div className="pub-meio">
        <Analise p={p} usar={usar} {...c} />
        <Texto p={p} texto={detalhe ? detalhe.intimacao.texto ?? '' : null} falhou={falhou} tentar={carregar} />
      </div>
      <div className="pub-lado">
        <div className="grid gap-3">
          {contraria && <p role="note" className="rounded-xl bg-amanhaf p-3"><b className="font-semibold">{PARA.contraria}</b>, segundo a IA. Confira no texto antes de decidir.</p>}
          <Decisao key={pedido} p={p} abrirForm={abrirForm || pedido > 0} {...c} />
        </div>
        <dl>
          <div><dt>Processo</dt><dd>
            <Button variant="ghost" size="sm" className="-ms-3 tabular-nums" onClick={() => void copiar()} aria-label={`Copiar número ${p.numero_cnj}`}>{p.numero_cnj}<Copy data-icon="inline-end" /></Button>
            <span role="status" className="text-xs text-muted-foreground">{copiado}</span>
            {p.processo_id && <div><Button variant="outline" size="sm" onClick={() => abrirItem('processo', p.processo_id!, 'processos')}><FolderOpen data-icon="inline-start" />Abrir o processo</Button></div>}
          </dd></div>
          <div><dt>Onde</dt><dd>{[p.sigla_tribunal, p.nome_orgao].filter(Boolean).join(', ') || '—'}</dd></div>
          {p.contraria && <div><dt>Parte contrária</dt><dd>{p.contraria}</dd></div>}
          {p.nome_classe && <div><dt>Ação</dt><dd>{p.nome_classe}</dd></div>}
          <div><dt>Publicada em</dt><dd className="tabular-nums">{p.data_publicacao ? br(p.data_publicacao) : '—'} <span className="text-muted-foreground">(disponibilizada em {br(p.data_disponibilizacao)})</span>{recesso && <p className="mt-1 text-muted-foreground">{recesso}</p>}</dd></div>
          {p.republicada && <div><dt>Republicada</dt><dd>O mesmo texto já tinha saído em {br(p.republicada.primeira_disponibilizacao)}.</dd></div>}
          <div><dt>Captada por</dt><dd>{p.fontes.map(nomeDaFonte).join(' e ')}{p.oab ? `, pela OAB ${p.oab}` : ''}</dd></div>
          {destinatarios.length > 0 && <div><dt>Destinatários</dt><dd>{destinatarios.map((d) => d.nome).filter(Boolean).join(', ')}</dd></div>}
          {advogados.length > 0 && <div><dt>Advogados</dt><dd>{advogados.map((a) => [a.nome, a.numero_oab && `OAB ${a.numero_oab}/${a.uf_oab || ''}`].filter(Boolean).join(', ')).join('; ')}</dd></div>}
        </dl>
      </div>
    </div>
  );
}

export function Linha({ p, saindo, aberta, alternar, barrar, abrirForm, ...c }: Contexto & { p: ItemFila; saindo: boolean; aberta: boolean; alternar: (id: number | null) => void; barrar: (e: SyntheticEvent) => void; abrirForm?: boolean }) {
  const s = p.situacao && !resolvida(p) ? SITUACAO[p.situacao] : null;
  const Icone = s?.[0];
  return (
    <Collapsible data-saindo={saindo} open={aberta} onOpenChange={(v) => alternar(v ? p.id : null)} className={aberta ? 'pub-aberta my-1.5' : 'border-b'}>
      <CollapsibleTrigger id={`pub-linha-${p.id}`} className="pub-linha group min-h-[66px] scroll-mt-24 w-full rounded-lg px-3.5 py-2.5 text-start outline-none hover:bg-card focus-visible:ring-[3px] focus-visible:ring-ring">
        <Vence p={p} hoje={c.hoje} />
        <span className="pub-cli font-semibold">{nomeDe(p)}</span>
        <span className="pub-diz text-muted-foreground">
          <span className="line-clamp-3">
            {p.ia.estado === 'pronta' && p.ia.destinatario?.para === 'contraria' && <Badge variant="outline" className="me-2 align-[1px]">{PARA.contraria}</Badge>}
            {s && Icone && <Badge variant="atencao" className="me-2 align-[1px]"><Icone />{s[1]}</Badge>}
            {p.cancelada && <Badge variant="outline" className="me-2 align-[1px]"><Ban />Cancelada</Badge>}
            {p.republicada && <Badge variant="outline" className="me-2 align-[1px]"><Repeat />Republicada</Badge>}
            {p.prazos.length > 0
              ? <><Badge variant="feito" className="me-2 align-[1px]"><CalendarCheck />{p.prazos.length > 1 ? `${p.prazos.length} prazos` : 'Prazo criado'}</Badge>{p.prazos[0].descricao}{p.prazos[0].responsavel_nome && `, com ${p.prazos[0].responsavel_nome}`}</>
              : (p.ia.estado === 'pronta' && p.ia.resumo) || p.resumo}
          </span>
        </span>
        <span className="pub-proc tabular-nums">{p.numero_cnj}<span className="block text-xs text-muted-foreground">{[p.sigla_tribunal, p.tipo_documento?.toLowerCase()].filter(Boolean).join(', ')}</span></span>
        <ChevronDown size={18} className="pub-seta text-muted-foreground group-data-[state=open]:rotate-180" aria-hidden="true" />
      </CollapsibleTrigger>
      <CollapsibleContent onClickCapture={barrar} onPointerDownCapture={barrar}>{aberta && <Corpo p={p} abrirForm={abrirForm} {...c} />}</CollapsibleContent>
    </Collapsible>
  );
}
