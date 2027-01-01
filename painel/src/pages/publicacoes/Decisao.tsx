// O painel de decisão da publicação aberta: uma ação principal por vez, conforme o caso.
// Nada sai da tela antes de a API confirmar; o que foi digitado fica guardado enquanto a tela estiver aberta.
import { useEffect, useRef, useState, type FormEvent, type MutableRefObject, type ReactNode } from 'react';
import { CalendarPlus, CalendarSearch, Check, Files, FolderPlus, MailOpen, Plus, TriangleAlert, Undo2 } from 'lucide-react';
import { Button } from '../../ui/novo/button';
import { Input } from '../../ui/novo/input';
import { Spinner } from '../../ui/novo/spinner';
import { Field, FieldDescription, FieldError, FieldGroup, FieldLabel } from '../../ui/novo/field';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../../ui/novo/select';
import { ToggleGroup, ToggleGroupItem } from '../../ui/novo/toggle-group';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '../../ui/novo/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '../../ui/novo/alert-dialog';
import { Sheet, SheetClose, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle, SheetTrigger } from '../../ui/novo/sheet';
import { intimacoesApi, publicacoesApi } from '../../lib/api-intimacoes';
import type { Cliente, MembroEquipe } from '../../lib/api';
import { filaApi, type ItemFila } from './api';
import { br, brAno, dataAceita, diaDa, diasAte, falta, limiteDaData, resolvida, tom } from './logica';

export interface Acao {
  /** chama a API; se der para desfazer, devolve como */
  fazer: () => Promise<void | (() => Promise<unknown>)>;
  aviso: string;
  /** a publicação continua aberta (não pula para a próxima) */
  fica?: boolean;
  /** a ação deixa outra publicação no lugar desta (juntar): a tela vai para ela */
  segue?: number;
  mais?: boolean;
  /** o botão que vira "certo" quando a API confirma */
  tipo?: 'prazo' | 'lida';
}
export interface Rascunho { oque?: string; dias?: string; quem?: string; corridos?: boolean; inicio?: string; conta?: boolean }
export interface Contexto {
  hoje: string;
  pode: boolean;
  equipe: MembroEquipe[];
  clientes: Cliente[];
  rascunhos: MutableRefObject<Record<number, Rascunho>>;
  salvando: boolean;
  /** a API já confirmou: mostra o certo antes de a linha sair */
  certo: 'prazo' | 'lida' | null;
  erro: string | null;
  agir: (p: ItemFila, acao: Acao) => Promise<boolean>;
}
type Props = Contexto & { p: ItemFila };

/** dois ícones no mesmo lugar: um some enquanto o outro aparece */
const Troca = ({ certo, de: De }: { certo: boolean; de: typeof Check }) => (
  <span className="pub-troca" data-icon="inline-start"><De data-on={!certo} /><Check data-on={certo} /></span>
);
const COR = { hoje: 'text-hoje', amanha: 'text-amanha', atencao: 'text-atencao' };
export const nomeDe = (p: ItemFila) => p.clientes.map((c) => c.nome).join(', ') || p.partes.join(' × ') || 'Sem partes informadas';

const Data = ({ d, hoje }: { d: string; hoje: string }) => {
  const t = tom(d, hoje);
  return <span className={`tabular-nums ${t ? COR[t] : ''}`}>{brAno(d, hoje)}, {falta(d, hoje)}</span>;
};
const Nota = ({ children }: { children: ReactNode }) => (
  <p className="flex gap-2 text-atencao"><TriangleAlert size={17} className="mt-0.5 shrink-0" aria-hidden="true" /><span>{children}</span></p>
);

function Painel({ titulo, texto, acoes, erro, pode = true, children }: { titulo: ReactNode; texto?: ReactNode; acoes?: ReactNode; erro: string | null; pode?: boolean; children?: ReactNode }) {
  const alerta = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (erro) alerta.current?.focus(); }, [erro]);
  return (
    <section aria-label="Decisão" className="rounded-xl bg-(--painel) p-5">
      <h3 className="text-base font-semibold" aria-live="polite">{titulo}</h3>
      {texto && <p className="mt-1 text-muted-foreground">{texto}</p>}
      {children}
      {erro && (
        <p role="alert" tabIndex={-1} ref={alerta} className="mt-4 flex gap-2 rounded-lg border border-hoje p-3 outline-none">
          <TriangleAlert size={18} className="mt-0.5 shrink-0 text-hoje" aria-hidden="true" />
          <span><b className="font-semibold">Não foi salvo.</b> {erro} O que você preencheu continua aqui.</span>
        </p>
      )}
      {acoes && <div className="mt-4 flex flex-wrap gap-2.5 [&>*]:max-[1100px]:flex-auto">{acoes}</div>}
      {!pode && <p className="mt-3 text-muted-foreground">Seu cargo permite ler e marcar como lida. O resto é com um advogado.</p>}
    </section>
  );
}

function Lida({ p, hoje, agir, salvando, certo }: Props) {
  const d = diaDa(p);
  const perto = !!d && diasAte(d, hoje) <= 3;
  const ir = () => void agir(p, {
    tipo: 'lida',
    aviso: 'Marcada como lida, sem prazo.',
    fazer: async () => { await intimacoesApi.marcarLida(p.id); return () => filaApi.naoLida(p.id); },
  });
  const botao = (
    <Button type="button" variant="outline" disabled={salvando} data-certo={certo === 'lida'} onClick={perto ? undefined : ir}>
      <Troca certo={certo === 'lida'} de={MailOpen} />{certo === 'lida' ? 'Marcada como lida' : 'Marcar como lida'}
    </Button>
  );
  if (!perto) return botao;
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>{botao}</AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{diasAte(d, hoje) < 0 ? `O prazo sugerido venceu em ${br(d)}` : `O prazo sugerido vence ${diasAte(d, hoje) > 1 ? `em ${br(d)}` : falta(d, hoje)}`}</AlertDialogTitle>
          <AlertDialogDescription>{nomeDe(p)}. Sem prazo criado, o Rito não vai avisar ninguém sobre esta publicação.</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel variant="default">Voltar</AlertDialogCancel>
          <AlertDialogAction variant="outline" onClick={ir}>Marcar como lida, sem prazo</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** as duas leituras da data, com o mesmo peso e o vencimento de cada uma à vista */
function ConferirData({ p, ...c }: Props) {
  const { hoje, pode, erro, agir, salvando } = c;
  const [outra, setOutra] = useState('');
  const [calculo, setCalculo] = useState<string | null>(null);
  const novo = p.leituras?.corrigida;
  // outra data: vale o que o Rito vai sugerir depois de corrigir (a análise da IA é refeita)
  const mesma = outra === p.data_publicacao?.slice(0, 10);
  const s = mesma || !novo ? p.prazo_sugerido : novo;
  const semSugestao = mesma || !novo ? p.prazo_sugerido?.certeza === 'generica' : novo.generica;
  const limite = limiteDaData(hoje, p.data_publicacao);
  const ok = dataAceita(outra, limite);
  const recusada = !!outra && !ok;
  useEffect(() => {
    setCalculo(null);
    if (!ok || !s) return;
    let vivo = true;
    const primeira = !mesma ? novo?.primeira_publicacao : null;
    filaApi.calcular({ inicio: primeira && primeira < outra ? primeira : outra, dias: s.dias, dias_uteis: s.dias_uteis, tribunal: p.tribunal ?? undefined })
      .then((r) => { if (vivo) setCalculo(r.vencimento); }).catch(() => undefined);
    return () => { vivo = false; };
  }, [outra]);
  const confirmarPublicacao = (dia: string) => agir(p, { fica: true, aviso: `Publicação em ${br(dia)}. Agora defina o prazo.`, fazer: async () => { await filaApi.dataDaPublicacao(p.id, dia); } });
  const leituras = [
    { nome: 'Disponibilização', l: p.leituras?.disponibilizacao, salvar: () => agir(p, { fica: true, aviso: 'Data confirmada. Agora defina o prazo.', fazer: async () => { await publicacoesApi.conferirData(p.id); } }) },
    { nome: 'Publicação', l: p.leituras?.publicacao, salvar: () => confirmarPublicacao(p.data_disponibilizacao) },
  ];
  return (
    <Painel erro={erro} pode={pode} titulo="Confira a data antes do prazo" texto={`A fonte informou ${br(p.data_disponibilizacao)}, mas não disse o que essa data é. Veja no site do tribunal.`}>
      <div className="mt-4 grid gap-2">
        {leituras.map(({ nome, l, salvar }) => l && (
          <AlertDialog key={nome}>
            <AlertDialogTrigger asChild>
              <Button variant="outline" disabled={!pode || salvando} className="h-auto! min-h-14 w-full flex-wrap justify-between py-2 text-start whitespace-normal">
                <span>{br(p.data_disponibilizacao)} é a {nome.toLowerCase()}<span className="block text-xs font-normal text-muted-foreground">publicada em {br(l.publicacao)}</span></span>
                <span className="tabular-nums">{l.vencimento ? `vence ${br(l.vencimento)}` : 'Sem sugestão, leia o texto'}</span>
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent>
              <AlertDialogHeader>
                <AlertDialogTitle>Confirmar a data?</AlertDialogTitle>
                <AlertDialogDescription>A publicação passa a valer como publicada em {brAno(l.publicacao, hoje)}{l.vencimento ? `, e o prazo sugerido vence em ${brAno(l.vencimento, hoje)}` : '. O Rito não tem sugestão de prazo: leia o texto'}.{'refaz_ia' in l && l.refaz_ia ? ' A análise da IA contou da outra data: ela sai e será refeita.' : ''} Não dá para desfazer.</AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter><AlertDialogCancel>Voltar</AlertDialogCancel><AlertDialogAction onClick={() => void salvar()}>Confirmar</AlertDialogAction></AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        ))}
      </div>
      <Dialog>
        <DialogTrigger asChild><Button variant="ghost" disabled={!pode || salvando} className="mt-2 w-full"><CalendarSearch data-icon="inline-start" />Informar outra data</Button></DialogTrigger>
        <DialogContent>
          <DialogHeader><DialogTitle>Informar outra data</DialogTitle><DialogDescription>Use o dia da publicação que aparece no site do tribunal. Depois de salvar, não dá para desfazer.</DialogDescription></DialogHeader>
          <Field data-invalid={recusada}><FieldLabel htmlFor="pub-outra">Data da publicação</FieldLabel><Input id="pub-outra" type="date" value={outra} max={limite} onChange={(e) => setOutra(e.target.value)} /></Field>
          <div aria-live="polite">
            {recusada ? <p className="text-destructive">Essa data ainda não chegou. Confira o dia e o ano.</p>
              : calculo && semSugestao ? <p className="text-muted-foreground">O Rito não tem sugestão de prazo para esta: leia o texto.</p>
              : calculo && s ? <p className="text-muted-foreground">Com isso, os {s.dias} dias {s.dias_uteis ? 'úteis' : 'corridos'} vencem em <b className="text-foreground tabular-nums">{brAno(calculo, hoje)}</b>.</p>
                : <p className="text-muted-foreground">Informe a data para ver o vencimento.</p>}
            {ok && diasAte(outra, hoje) < -60 && <Nota>Essa data tem mais de 60 dias. Confira o ano.</Nota>}
          </div>
          <DialogFooter>
            <DialogClose asChild><Button variant="outline">Cancelar</Button></DialogClose>
            <DialogClose asChild><Button disabled={!ok} onClick={() => void confirmarPublicacao(outra)}>Salvar data</Button></DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Painel>
  );
}

function Comparar({ p, pode, agir, salvando }: Props) {
  const [lados, setLados] = useState<Array<{ id: number; fonte: string; publicada: string | null; texto: string }> | null>(null);
  const [falhou, setFalhou] = useState(false);
  const com = p.possivel_repetida_de!;
  const abrir = (aberto: boolean) => {
    if (!aberto) return;
    setFalhou(false);
    Promise.all([com, p.id].map((id) => intimacoesApi.detalhe(id))).then((r) => setLados(r.map(({ intimacao: i }) => (
      { id: i.id, fonte: (i.fontes || ['djen']).map(nomeDaFonte).join(' e '), publicada: i.data_publicacao, texto: i.texto || 'Sem texto.' }
    )))).catch(() => setFalhou(true));
  };
  return (
    <Dialog onOpenChange={abrir}>
      <DialogTrigger asChild><Button disabled={!pode || salvando}><Files data-icon="inline-start" />Comparar as duas</Button></DialogTrigger>
      <DialogContent className="flex max-h-[90vh] flex-col overflow-hidden sm:max-w-3xl">
        <DialogHeader><DialogTitle>São a mesma publicação?</DialogTitle><DialogDescription>Processo {p.numero_cnj}. Juntar guarda as duas fontes e deixa uma só na lista.</DialogDescription></DialogHeader>
        <div tabIndex={0} role="group" aria-label="As duas publicações" className="grid min-h-0 gap-3 overflow-y-auto rounded-lg md:grid-cols-2">
          {falhou ? <p role="alert">Não foi possível carregar as duas. Feche e tente de novo.</p> : !lados ? <Spinner /> : lados.map((x) => (
            <article key={x.id} className="rounded-lg border p-4">
              <h3 className="font-semibold">{x.fonte}</h3>
              {x.publicada && <p className="text-muted-foreground tabular-nums">Publicada em {br(x.publicada)}</p>}
              <p className="mt-3 whitespace-pre-wrap break-words leading-relaxed">{x.texto}</p>
            </article>
          ))}
        </div>
        <DialogFooter>
          <DialogClose asChild><Button variant="outline" onClick={() => void agir(p, { fica: true, aviso: 'Mantida como publicação separada.', fazer: async () => { await publicacoesApi.naoRepetida(p.id); return () => filaApi.voltarRepetida(p.id, com); } })}>Não, manter separadas</Button></DialogClose>
          <DialogClose asChild><Button disabled={!lados} onClick={() => void agir(p, { aviso: 'Juntada com a outra publicação.', segue: com, fazer: async () => {
            await publicacoesApi.juntar(p.id, com);
            return async () => { await publicacoesApi.separar(p.id); await filaApi.voltarRepetida(p.id, com).catch(() => undefined); };
          } })}>Sim, juntar</Button></DialogClose>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
export const nomeDaFonte = (f: string) => (f === 'djen' ? 'DJEN' : f === 'publijus' ? 'Publijus' : f);

const opcoesDe = (equipe: MembroEquipe[]) => equipe.filter((m) => m.papel !== 'secretaria');

function Cadastrar({ p, pode, agir, clientes, equipe, salvando, erro }: Props) {
  const [aberto, setAberto] = useState(false);
  const [cliente, setCliente] = useState('depois');
  const [polo, setPolo] = useState<'ativo' | 'passivo' | 'terceiro'>('ativo');
  const [quem, setQuem] = useState('eu');
  const enviar = async (e: FormEvent) => {
    e.preventDefault();
    const ok = await agir(p, { fica: true, aviso: 'Processo cadastrado e monitorado.', fazer: async () => {
      await intimacoesApi.cadastrarProcesso(p.id, { cliente_ids: cliente !== 'depois' ? [Number(cliente)] : undefined, polo: cliente !== 'depois' ? polo : undefined, responsavel_id: quem !== 'eu' ? Number(quem) : undefined });
    } });
    if (ok) setAberto(false);
  };
  return (
    <Sheet open={aberto} onOpenChange={setAberto}>
      <SheetTrigger asChild><Button disabled={!pode || salvando}><FolderPlus data-icon="inline-start" />Cadastrar processo</Button></SheetTrigger>
      <SheetContent className="w-full sm:max-w-md">
        <form className="flex h-full min-h-0 flex-col" onSubmit={(e) => void enviar(e)}>
          <SheetHeader><SheetTitle>Cadastrar processo</SheetTitle><SheetDescription>Número, tribunal e vara já vieram da publicação. Depois de cadastrar, não dá para desfazer.</SheetDescription></SheetHeader>
          <FieldGroup className="flex-1 gap-5 overflow-y-auto px-4 pb-4">
            <div><p className="font-semibold tabular-nums">{p.numero_cnj}</p><p className="text-muted-foreground">{[p.sigla_tribunal, p.nome_orgao].filter(Boolean).join(', ')}</p>
              {p.partes.length > 0 && <p className="mt-2">Partes na publicação: {p.partes.join(' × ')}</p>}</div>
            <Field><FieldLabel htmlFor="pub-cli">Quem é o cliente</FieldLabel>
              <Select value={cliente} onValueChange={setCliente}><SelectTrigger id="pub-cli" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent><SelectGroup><SelectItem value="depois">Decidir depois</SelectItem>{clientes.map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.nome}</SelectItem>)}</SelectGroup></SelectContent></Select>
            </Field>
            {cliente !== 'depois' && (
              <Field><FieldLabel id="pub-polo">O cliente é</FieldLabel>
                <ToggleGroup type="single" variant="outline" aria-labelledby="pub-polo" value={polo} onValueChange={(v) => v && setPolo(v as typeof polo)} className="w-full">
                  {([['ativo', 'Autor'], ['passivo', 'Réu'], ['terceiro', 'Terceiro']] as const).map(([k, t]) => <ToggleGroupItem key={k} value={k} className="h-10 flex-1 max-[1100px]:h-11">{t}</ToggleGroupItem>)}
                </ToggleGroup>
              </Field>
            )}
            <Field><FieldLabel htmlFor="pub-resp">Responsável</FieldLabel>
              <Select value={quem} onValueChange={setQuem}><SelectTrigger id="pub-resp" className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent><SelectGroup><SelectItem value="eu">Você</SelectItem>{opcoesDe(equipe).map((m) => <SelectItem key={m.id} value={String(m.id)}>{m.nome}</SelectItem>)}</SelectGroup></SelectContent></Select>
            </Field>
            {erro && <p role="alert" className="rounded-lg border border-hoje p-3"><b className="font-semibold">Não foi salvo.</b> {erro}</p>}
          </FieldGroup>
          <SheetFooter>
            <Button type="submit" disabled={salvando}>{salvando && <Spinner data-icon="inline-start" />}Cadastrar</Button>
            <SheetClose asChild><Button type="button" variant="outline">Cancelar</Button></SheetClose>
          </SheetFooter>
        </form>
      </SheetContent>
    </Sheet>
  );
}

function FormPrazo({ p, fechar, ...c }: Props & { fechar?: () => void }) {
  const { hoje, pode, equipe, rascunhos, salvando, certo, erro, agir } = c;
  const s = p.prazo_sugerido;
  const novo = p.prazos.length > 0;
  const serve = !!s && s.certeza === 'regra' && !novo;
  const publicacao = s?.inicio || p.data_publicacao || '';
  const [f, setF] = useState<Required<Rascunho>>(() => ({ oque: serve ? s.descricao : '', dias: serve ? String(s.dias) : '', quem: 'padrao', corridos: serve ? !s.dias_uteis : false, inicio: publicacao, conta: false, ...rascunhos.current[p.id] }));
  const [tocou, setTocou] = useState(false);
  const [calculo, setCalculo] = useState<{ chave: string; vencimento: string } | null>(null);
  const muda = (x: Rascunho) => setF((a) => { const n = { ...a, ...x }; rascunhos.current[p.id] = n; return n; });
  const n = Number(f.dias);
  const diasOk = Number.isInteger(n) && n >= 1 && n <= 3650;
  // o início que a API sugeriu vale sempre; o digitado vai até hoje ou até o dia desta publicação
  const limite = limiteDaData(hoje, p.data_publicacao, s?.inicio);
  const inicioOk = dataAceita(f.inicio, limite);
  const chave = diasOk && inicioOk ? `${f.inicio}/${n}/${f.corridos}` : '';
  const igualSugestao = !!s && n === s.dias && f.corridos === !s.dias_uteis && f.inicio === s.inicio;
  useEffect(() => {
    if (!chave || igualSugestao) return;
    let vivo = true;
    const t = setTimeout(() => {
      filaApi.calcular({ inicio: f.inicio, dias: n, dias_uteis: !f.corridos, tribunal: p.tribunal ?? undefined })
        .then((r) => { if (vivo) setCalculo({ chave, vencimento: r.vencimento }); }).catch(() => undefined);
    }, 250);
    return () => { vivo = false; clearTimeout(t); };
  }, [chave]);
  const fim = !chave ? null : igualSugestao ? s.vencimento : calculo?.chave === chave ? calculo.vencimento : null;
  const errO = tocou && !f.oque.trim();
  const errD = !diasOk && (f.dias !== '' || tocou);
  const id = `pub-${p.id}`;
  // sem escolher, a API dá o prazo a quem responde pelo processo; sem processo, a quem está criando
  const padrao = equipe.find((m) => m.id === p.processo_responsavel)?.nome ?? 'Você';

  const criar = async (mais: boolean) => {
    setTocou(true);
    if (!diasOk || !inicioOk || !f.oque.trim()) {
      document.getElementById(id + (!f.oque.trim() ? 'o' : !diasOk ? 'd' : 'i'))?.focus();
      if (!inicioOk) muda({ conta: true });
      return;
    }
    const feito = await agir(p, { tipo: 'prazo', fica: mais || novo, mais, aviso: fim ? `Prazo criado para ${brAno(fim, hoje)}.` : 'Prazo criado.', fazer: async () => {
      const r = await intimacoesApi.criarPrazo(p.id, { descricao: f.oque.trim(), dias: n, dias_uteis: !f.corridos, inicio: f.inicio, responsavel_id: f.quem !== 'padrao' ? Number(f.quem) : undefined });
      delete rascunhos.current[p.id];
      return () => filaApi.desfazerPrazo(r.prazo.id);
    } });
    if (feito) fechar?.();
  };

  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); void criar(false); }}>
      <Painel erro={erro} pode={pode}
        titulo={<>{serve ? 'Prazo sugerido: ' : 'Novo prazo: '}{fim ? <Data d={fim} hoje={hoje} /> : diasOk ? (inicioOk ? 'calculando' : 'informe o início') : 'informe os dias'}</>}
        texto={serve ? `${(s.base ?? 'Sugestão').replace(/\.+$/, '')}. É uma sugestão: confira no texto.${p.republicada?.primeira_publicacao ? ` Conta da primeira publicação, em ${br(p.republicada.primeira_publicacao)}.` : ''}` : publicacao ? `Contado da publicação, em ${br(f.inicio || publicacao)}.` : 'Informe de quando contar.'}
        acoes={<>
          <Button type="submit" disabled={!pode || salvando} data-certo={certo === 'prazo'}>{salvando && !certo ? <Spinner data-icon="inline-start" /> : <Troca certo={certo === 'prazo'} de={CalendarPlus} />}{certo === 'prazo' ? 'Prazo criado' : salvando && !certo ? 'Salvando' : erro ? 'Tentar de novo' : 'Criar prazo'}</Button>
          {fechar ? <Button type="button" variant="outline" onClick={fechar}>Cancelar</Button> : <Lida p={p} {...c} />}
          {!novo && <Button type="button" variant="ghost" disabled={!pode || salvando} onClick={() => void criar(true)}><Plus data-icon="inline-start" />Criar e adicionar outro</Button>}
        </>}>
        <FieldGroup className="mt-4 gap-4">
          <Field className="gap-1.5" data-invalid={errO}>
            <FieldLabel htmlFor={`${id}o`}>O que fazer</FieldLabel>
            <Input id={`${id}o`} value={f.oque} maxLength={300} disabled={!pode} aria-invalid={errO} onChange={(e) => muda({ oque: e.target.value })} />
            {errO && <FieldError>Escreva o que precisa ser feito.</FieldError>}
          </Field>
          <div className="grid grid-cols-[104px_minmax(0,1fr)] gap-3">
            <Field className="gap-1.5" data-invalid={errD}>
              <FieldLabel htmlFor={`${id}d`}>{f.corridos ? 'Dias corridos' : 'Dias úteis'}</FieldLabel>
              <Input id={`${id}d`} type="number" inputMode="numeric" min="1" max="3650" value={f.dias} disabled={!pode} aria-invalid={errD} onChange={(e) => muda({ dias: e.target.value })} />
            </Field>
            <Field className="gap-1.5">
              <FieldLabel htmlFor={`${id}q`}>Responsável</FieldLabel>
              <Select value={f.quem} onValueChange={(v) => muda({ quem: v })} disabled={!pode}><SelectTrigger id={`${id}q`} className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent><SelectGroup><SelectItem value="padrao">{padrao}</SelectItem>{opcoesDe(equipe).map((m) => <SelectItem key={m.id} value={String(m.id)}>{m.nome}</SelectItem>)}</SelectGroup></SelectContent></Select>
            </Field>
          </div>
          {errD && <FieldError>Use um número de 1 a 3650.</FieldError>}
          {f.conta ? (
            <div className="grid gap-4">
              <Field className="gap-1.5">
                <FieldLabel id={`${id}c`}>Como contar</FieldLabel>
                <ToggleGroup type="single" variant="outline" aria-labelledby={`${id}c`} value={f.corridos ? 'c' : 'u'} onValueChange={(v) => v && muda({ corridos: v === 'c' })} className="w-full">
                  <ToggleGroupItem value="u" className="h-10 flex-1 max-[1100px]:h-11">Dias úteis</ToggleGroupItem>
                  <ToggleGroupItem value="c" className="h-10 flex-1 max-[1100px]:h-11">Dias corridos</ToggleGroupItem>
                </ToggleGroup>
                {f.corridos && <FieldDescription>O Rito conta todos os dias. Confira o resultado.</FieldDescription>}
              </Field>
              <Field className="gap-1.5" data-invalid={!inicioOk}>
                <FieldLabel htmlFor={`${id}i`}>Contar da publicação em</FieldLabel>
                <Input id={`${id}i`} type="date" value={f.inicio} max={limite} aria-invalid={!inicioOk} disabled={!pode} onChange={(e) => muda({ inicio: e.target.value })} />
                {!inicioOk && <FieldError>{f.inicio ? 'Essa data ainda não chegou. Confira o dia e o ano.' : 'Informe a data de início.'}</FieldError>}
                {inicioOk && diasAte(f.inicio, hoje) < -60 && <Nota>Essa data tem mais de 60 dias. Confira o ano.</Nota>}
              </Field>
            </div>
          ) : <Button type="button" variant="link" disabled={!pode} className="h-auto min-h-6 self-start p-0 text-muted-foreground max-[1100px]:min-h-11" onClick={() => muda({ conta: true })}>Mudar a contagem</Button>}
          {fim && diasAte(fim, hoje) < 0 && <Nota>Esta data já passou. Crie assim só se for para registrar o atraso.</Nota>}
        </FieldGroup>
      </Painel>
    </form>
  );
}

function Resolvida({ p, abrirForm, ...c }: Props & { abrirForm?: boolean }) {
  const { pode, agir, erro, hoje, salvando } = c;
  const [novo, setNovo] = useState(!!abrirForm);
  if (novo) return <FormPrazo p={p} {...c} fechar={() => setNovo(false)} />;
  const voltar = p.juntada_por ? (
    <Button variant="outline" disabled={!pode || salvando} onClick={() => void agir(p, { aviso: 'Separada de novo.', fazer: async () => { await publicacoesApi.separar(p.id); } })}><Undo2 data-icon="inline-start" />Separar de novo</Button>
  ) : !p.prazos.length && !p.cancelada && (
    <Button variant="outline" disabled={salvando} onClick={() => void agir(p, { aviso: 'Voltou para as pendentes.', fazer: async () => { await filaApi.naoLida(p.id); } })}><Undo2 data-icon="inline-start" />Voltar para pendentes</Button>
  );
  if (!p.prazos.length) {
    return <Painel erro={erro} titulo={p.juntada_por ? 'Juntada com outra' : 'Lida, sem prazo'} texto={p.lida_por_nome ? `Por ${p.lida_por_nome}.` : undefined} acoes={voltar} />;
  }
  return (
    <Painel erro={erro} pode={pode} titulo={p.prazos.length > 1 ? `${p.prazos.length} prazos criados` : 'Prazo criado'}
      acoes={<><Button variant="outline" disabled={!pode} onClick={() => setNovo(true)}><Plus data-icon="inline-start" />Criar outro prazo</Button>{voltar}</>}>
      <ul className="mt-3 grid gap-3">
        {p.prazos.map((z) => (
          <li key={z.id}>
            <b className="font-semibold">{z.descricao}</b>
            <span className="block"><Data d={z.vencimento.slice(0, 10)} hoje={hoje} />{z.situacao !== 'aberto' && ` (${z.situacao})`}</span>
            {z.responsavel_nome && <span className="block text-muted-foreground">{z.responsavel_nome}</span>}
          </li>
        ))}
      </ul>
    </Painel>
  );
}

export function Decisao({ p, abrirForm, ...c }: Props & { abrirForm?: boolean }) {
  const [novo, setNovo] = useState(!!abrirForm);
  const { pode, erro } = c;
  if (resolvida(p)) return <Resolvida p={p} abrirForm={abrirForm} {...c} />;
  if (p.data_a_conferir) return <ConferirData p={p} {...c} />;
  if (p.situacao === 'repetida') return <Painel erro={erro} pode={pode} titulo="Parece repetida" texto="Este processo já tem uma publicação parecida. O Rito não junta na dúvida." acoes={<Comparar p={p} {...c} />} />;
  if (!p.processo_id && !novo) {
    return <Painel erro={erro} pode={pode} titulo="Processo fora do Rito" texto="Cadastre o processo para ligar esta publicação a um cliente. Depois, crie o prazo."
      acoes={<><Cadastrar p={p} {...c} /><Button variant="outline" disabled={!pode} onClick={() => setNovo(true)}><CalendarPlus data-icon="inline-start" />Criar prazo sem cadastrar</Button><Lida p={p} {...c} /></>} />;
  }
  const generica = p.prazo_sugerido?.certeza !== 'regra';
  if (generica && !novo) {
    return <Painel erro={erro} pode={pode} titulo="Leia e decida" texto="O Rito não soube sugerir um prazo. Isso não quer dizer que não exista um."
      acoes={<><Button variant="outline" disabled={!pode} onClick={() => setNovo(true)}><CalendarPlus data-icon="inline-start" />Criar prazo</Button><Lida p={p} {...c} /></>} />;
  }
  return <FormPrazo key={`${p.id}/${p.data_publicacao}`} p={p} {...c} fechar={generica || !p.processo_id ? () => setNovo(false) : undefined} />;
}
