// Aba "Clientes monitorados": onde o nome apareceu em processo que o escritório não tem, e quem está sendo procurado.
// Adicionar e retirar é só do responsável pelo escritório (a API decide); ignorar, cadastrar e consultar, de advogado.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import { EyeOff, FolderPlus, RefreshCw, Trash2, UserPlus } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '../../ui/novo/button';
import { Spinner } from '../../ui/novo/spinner';
import { Input } from '../../ui/novo/input';
import { Field, FieldDescription, FieldGroup, FieldLabel } from '../../ui/novo/field';
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from '../../ui/novo/select';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '../../ui/novo/dialog';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '../../ui/novo/alert-dialog';
import type { Cliente } from '../../lib/api';
import { termosApi, type AparicaoTermo, type TermoMonitorado } from '../../lib/api-intimacoes';
import { abrirItem } from '../../lib/endereco';
import { br, liso } from './logica';

const motivo = (e: unknown) => (e instanceof Error && !(e instanceof TypeError) ? e.message : 'O servidor não respondeu e nada mudou.');
const quando = (v: string | null) => (v ? `Consultado em ${new Date(v).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : 'Ainda não consultado');
const polo = (p: string | null) => (p?.toUpperCase().startsWith('A') ? ' (autor)' : p?.toUpperCase().startsWith('P') ? ' (réu)' : '');

export function Clientes({ busca, dono, pode, clientes }: { busca: string; dono: boolean; pode: boolean; clientes: Cliente[] }) {
  const [termos, setTermos] = useState<TermoMonitorado[] | null>(null);
  const [apar, setApar] = useState<AparicaoTermo[]>([]);
  const [falha, setFalha] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [aberto, setAberto] = useState(false);
  const [cli, setCli] = useState('');
  const [como, setComo] = useState('');
  const titulo = useRef<HTMLHeadingElement>(null);

  const carregar = () => Promise.all([termosApi.listar(), termosApi.aparicoes(true)])
    .then(([t, a]) => { setTermos(t.termos); setApar(a.aparicoes); setFalha(null); })
    .catch((e) => setFalha(motivo(e)));
  useEffect(() => { void carregar(); }, []);
  const consultando = termos?.some((t) => t.consultando);
  useEffect(() => {
    if (!consultando) return;
    const t = setTimeout(() => void carregar(), 8000);
    return () => clearTimeout(t);
  }, [termos]);

  /** um clique de cada vez; o que falhar fica como estava */
  const fazer = async (chave: string, f: () => Promise<void>) => {
    if (ocupado) return false;
    setOcupado(chave);
    try { await f(); await carregar(); return true; } catch (e) { toast.error(motivo(e)); return false; } finally { setOcupado(null); }
  };
  const ignorar = (a: AparicaoTermo) => void fazer(`a${a.id}`, async () => {
    await termosApi.ignorarAparicao(a.id);
    titulo.current?.focus();
    toast.success('Aparição ignorada.', { description: a.cliente_nome, duration: 10000, action: { label: 'Desfazer', onClick: () => void fazer(`a${a.id}`, async () => { await termosApi.voltar(a.id); }) } });
  });
  const cadastrar = (a: AparicaoTermo) => void fazer(`a${a.id}`, async () => {
    const r = await termosApi.cadastrarAparicao(a.id);
    toast.success('Processo cadastrado e ligado ao cliente.', { description: a.cliente_nome, duration: 10000, action: { label: 'Abrir', onClick: () => abrirItem('processo', r.processo_id, 'processos') } });
  });
  const monitorar = async (e: FormEvent) => {
    e.preventDefault();
    if (!cli) return;
    const ok = await fazer('novo', async () => {
      const r = await termosApi.adicionar(Number(cli), como.trim() || undefined);
      toast.success('Cliente monitorado.', { description: r.termo.termo });
    });
    if (ok) setAberto(false);
  };

  const q = liso(busca.trim());
  const tem = (...t: Array<string | null | undefined>) => !q || liso(t.filter(Boolean).join(' ')).includes(q);
  const A = apar.filter((a) => tem(a.cliente_nome, a.termo, a.numero_cnj, a.numero_limpo));
  const N = (termos ?? []).filter((t) => tem(t.termo, t.cliente_nome));
  const escolhido = clientes.find((c) => String(c.id) === cli);

  if (falha && !termos) return <p role="alert" className="px-3.5 py-6">{falha} <Button variant="outline" size="sm" onClick={() => void carregar()}>Tentar de novo</Button></p>;
  if (!termos) return <div className="flex min-h-[30vh] items-center justify-center"><Spinner /></div>;
  return (
    <div className="grid gap-8 px-3.5 pt-4">
      <p className="max-w-[72ch] text-muted-foreground">O Rito procura o nome destes clientes no DJEN a cada 12 horas e avisa quando um deles aparece num processo que o escritório ainda não tem.</p>
      <section>
        <h2 ref={titulo} tabIndex={-1} className="text-base font-semibold outline-none">Apareceram em processo fora do Rito <span className="text-muted-foreground tabular-nums">{A.length}</span></h2>
        {A.length ? (
          <ul className="mt-2 grid gap-2">
            {A.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3 rounded-xl bg-card p-4">
                <div className="min-w-0">
                  <p className="font-semibold">{a.cliente_nome}<span className="font-normal text-muted-foreground">{polo(a.polo)}</span></p>
                  <p className="tabular-nums">{a.numero_cnj || a.numero_limpo}</p>
                  <p className="text-muted-foreground">{[a.sigla_tribunal, a.tipo_documento?.toLowerCase()].filter(Boolean).join(', ')}. {a.publicacoes === 1 ? `1 publicação, em ${br(a.ultima_data)}` : `${a.publicacoes} publicações, de ${br(a.primeira_data)} a ${br(a.ultima_data)}`}.</p>
                </div>
                {pode ? (
                  <div className="flex flex-wrap gap-2">
                    <Button variant="outline" disabled={!!ocupado} onClick={() => ignorar(a)}><EyeOff data-icon="inline-start" />Não é meu cliente</Button>
                    <Button disabled={!!ocupado} onClick={() => cadastrar(a)}>{ocupado === `a${a.id}` ? <Spinner data-icon="inline-start" /> : <FolderPlus data-icon="inline-start" />}Cadastrar processo</Button>
                  </div>
                ) : <p className="text-muted-foreground">Só um advogado cadastra.</p>}
              </li>
            ))}
          </ul>
        ) : <p className="py-4 text-muted-foreground">{q ? 'Nada com essa busca.' : 'Nenhum cliente apareceu em processo novo.'}</p>}
        {A.length > 0 && <p className="mt-3 text-muted-foreground">Pode ser outra pessoa com o mesmo nome. Confira antes de cadastrar.</p>}
      </section>
      <section>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-base font-semibold">Clientes monitorados <span className="text-muted-foreground tabular-nums">{N.length}</span></h2>
          {dono && (
            <Dialog open={aberto} onOpenChange={(v) => { setAberto(v); setCli(''); setComo(''); }}>
              <DialogTrigger asChild><Button variant="outline"><UserPlus data-icon="inline-start" />Monitorar cliente</Button></DialogTrigger>
              <DialogContent>
                <DialogHeader><DialogTitle>Monitorar cliente</DialogTitle><DialogDescription>O Rito passa a procurar este nome no DJEN.</DialogDescription></DialogHeader>
                <form onSubmit={(e) => void monitorar(e)}>
                  <FieldGroup className="gap-5">
                    <Field><FieldLabel htmlFor="pub-mcli">Cliente</FieldLabel>
                      <Select value={cli} onValueChange={setCli}><SelectTrigger id="pub-mcli" className="w-full"><SelectValue placeholder="Escolha" /></SelectTrigger>
                        <SelectContent><SelectGroup>{clientes.filter((c) => c.ativo).map((c) => <SelectItem key={c.id} value={String(c.id)}>{c.nome}</SelectItem>)}</SelectGroup></SelectContent></Select>
                    </Field>
                    <Field><FieldLabel htmlFor="pub-mcomo">Nome como sai nas publicações</FieldLabel><Input id="pub-mcomo" value={como} maxLength={150} onChange={(e) => setComo(e.target.value)} placeholder={escolhido?.nome} /><FieldDescription>Só preencha se for diferente do nome do cadastro.</FieldDescription></Field>
                    <DialogFooter><DialogClose asChild><Button type="button" variant="outline">Cancelar</Button></DialogClose><Button type="submit" disabled={!cli || !!ocupado}>{ocupado === 'novo' && <Spinner data-icon="inline-start" />}Monitorar</Button></DialogFooter>
                  </FieldGroup>
                </form>
              </DialogContent>
            </Dialog>
          )}
        </div>
        {N.length ? (
          <ul className="mt-2">
            {N.map((t) => (
              <li key={t.id} className="flex items-center justify-between gap-4 border-t py-3">
                <div className="min-w-0">
                  <p className="font-semibold">{t.termo}</p>
                  <p className="text-muted-foreground">{t.termo !== t.cliente_nome && `Cliente: ${t.cliente_nome}. `}{t.consultando ? 'Consultando agora' : quando(t.consultado_em)}</p>
                  {t.ultimo_erro && <p className="text-hoje">{t.ultimo_erro}</p>}
                </div>
                <div className="flex gap-1">
                  {pode && <Button variant="ghost" size="icon" disabled={!!ocupado || t.consultando} aria-label={`Consultar ${t.termo} agora`} title="Consultar agora (o DJEN aceita uma vez a cada 5 minutos)" onClick={() => void fazer(`t${t.id}`, async () => { await termosApi.consultar(t.id); toast.success('Consulta iniciada.', { description: t.termo }); })}>{ocupado === `t${t.id}` || t.consultando ? <Spinner /> : <RefreshCw />}</Button>}
                  {dono && (
                    <AlertDialog>
                      <AlertDialogTrigger asChild><Button variant="ghost" size="icon" aria-label={`Parar de monitorar ${t.termo}`}><Trash2 /></Button></AlertDialogTrigger>
                      <AlertDialogContent>
                        <AlertDialogHeader><AlertDialogTitle>Parar de monitorar?</AlertDialogTitle><AlertDialogDescription>{t.termo}. O que já foi encontrado continua guardado. Nada novo será procurado por este nome.</AlertDialogDescription></AlertDialogHeader>
                        <AlertDialogFooter>
                          <AlertDialogCancel variant="default">Voltar</AlertDialogCancel>
                          <AlertDialogAction variant="outline" onClick={() => void fazer(`t${t.id}`, async () => { await termosApi.remover(t.id); toast.success('Não é mais monitorado.', { description: t.termo }); })}>Parar de monitorar</AlertDialogAction>
                        </AlertDialogFooter>
                      </AlertDialogContent>
                    </AlertDialog>
                  )}
                </div>
              </li>
            ))}
          </ul>
        ) : <p className="py-4 text-muted-foreground">{q ? 'Nada com essa busca.' : 'Nenhum cliente monitorado.'}</p>}
      </section>
    </div>
  );
}
