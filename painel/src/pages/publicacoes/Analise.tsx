// "Análise da IA" dentro da publicação. Quem calcula datas e confere a lei é a API; aqui só se mostra.
// "Usar no prazo" apenas preenche o formulário: quem cria o prazo é a pessoa.
import { useState } from 'react';
import { ArrowDown, ArrowRight, Check, ChevronDown, CircleCheck, ScanText, TriangleAlert, UserCheck, UserSearch, Users, UserX } from 'lucide-react';
import { Badge } from '../../ui/novo/badge';
import { Button } from '../../ui/novo/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '../../ui/novo/collapsible';
import { filaApi, type AcaoIa, type ItemFila } from './api';
import { brAno, falta, resolvida } from './logica';
import type { Contexto } from './Decisao';

export const PARA = { nosso: 'Para o nosso cliente', ambas: 'Para as duas partes', contraria: 'Para a parte contrária', incerto: 'Destinatário a confirmar' } as const;
const QUEM = { nosso: UserCheck, ambas: Users, contraria: UserX, incerto: UserSearch } as const;
const SEM_ANALISE = {
  desligada: 'Ainda não ligada. Quando o agente estiver pronto, o resumo, o destinatário, as ações e os prazos sugeridos aparecem aqui.',
  aguardando: 'Aguardando a leitura. Você não precisa esperar: o texto oficial está logo abaixo.',
  sem: 'Esta publicação não passou pela análise da IA.',
  falhou: 'A IA não respondeu. Leia o texto oficial e decida por ele.',
} as const;

const Moldura = ({ selo, children }: { selo?: React.ReactNode; children: React.ReactNode }) => (
  <section aria-label="Análise da IA" className="max-w-[72ch] rounded-2xl border px-5 py-4 leading-normal">
    <header className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2"><h3 className="flex items-center gap-2 text-base font-semibold"><ScanText size={18} aria-hidden="true" />Análise da IA</h3>{selo}</header>
    {children}
  </section>
);

function irAoTexto(id: number) {
  const t = document.getElementById(`pub-texto-${id}`);
  t?.closest('article')?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  t?.focus({ preventScroll: true });
}

export function Analise({ p, usar, hoje, pode, salvando, agir }: Contexto & { p: ItemFila; usar: (a: AcaoIa) => void }) {
  const [tudo, setTudo] = useState(() => window.innerWidth >= 1100);
  const ia = p.ia;
  if (ia.estado !== 'pronta') {
    return (
      <Moldura>
        <p className={ia.estado === 'falhou' ? 'flex gap-2' : 'text-muted-foreground'}>{ia.estado === 'falhou' && <TriangleAlert size={18} className="mt-0.5 shrink-0 text-atencao" aria-hidden="true" />}<span>{SEM_ANALISE[ia.estado]}</span></p>
      </Moldura>
    );
  }
  const d = ia.destinatario;
  const Icone = d ? QUEM[d.para] : null;
  const trava = p.data_a_conferir ? 'Confira a data antes de usar os prazos.' : p.situacao === 'repetida' ? 'Resolva a repetida antes de usar os prazos.' : p.situacao === 'processo' ? 'Sem processo no Rito: confira o cliente antes de usar os prazos.' : null;
  const travado = p.data_a_conferir || p.situacao === 'repetida';
  const livre = pode && !travado && !(resolvida(p) && !p.prazos.length);
  const temPrazo = ia.acoes.some((a) => a.dias);
  const conferir = () => void agir(p, { fica: true, aviso: 'Análise marcada como conferida.', fazer: async () => {
    await filaApi.conferirAnalise(p.id);
    return () => filaApi.conferirAnalise(p.id, true);
  } });
  return (
    <Moldura selo={ia.conferida_em ? <Badge variant="feito"><CircleCheck />Conferida{ia.conferida_por ? ` por ${ia.conferida_por}` : ''}</Badge> : <Badge variant="atencao">Ainda não conferida</Badge>}>
      {d && Icone && (
        <div className={`flex gap-3 rounded-lg p-3 ${d.para === 'contraria' || d.para === 'incerto' ? 'bg-amanhaf' : 'bg-(--painel)'}`}>
          <Icone size={20} className="mt-0.5 shrink-0" aria-hidden="true" />
          <p><b className="font-semibold">{PARA[d.para]}</b>{d.quem && <span className="block">{d.quem}</span>}{d.porque && <span className="block text-muted-foreground">{d.porque}</span>}</p>
        </div>
      )}
      <Button variant="ghost" size="sm" className="-ms-3 mt-2" onClick={() => irAoTexto(p.id)}>Ir para o texto oficial<ArrowDown data-icon="inline-end" /></Button>
      <h4 className="mt-2 font-semibold">Resumo</h4>
      <p>{ia.resumo}</p>
      {ia.acoes.length > 0 && (
        <>
          <h4 className="mt-4 mb-1 font-semibold">O que fazer</h4>
          {trava && temPrazo && <p className="text-atencao">{trava}</p>}
          <ul className="grid gap-3">
            {ia.acoes.map((a, k) => (
              <li key={k} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1">
                <span className="min-w-0 flex-1 basis-60">
                  <span className={a.dias ? 'font-semibold' : ''}>{a.o_que}</span>
                  {a.dias && <span className="block text-muted-foreground tabular-nums">{a.dias} dias {a.dias_uteis ? 'úteis' : 'corridos'}{a.vencimento && !travado && <>, até <b className="font-semibold text-foreground">{brAno(a.vencimento, hoje)}</b> ({falta(a.vencimento, hoje)})</>}</span>}
                  {a.base && <span className="block text-muted-foreground">{a.base}{a.verificado === false && <Badge variant="atencao" className="ms-2">Não verificado</Badge>}</span>}
                </span>
                {a.dias && (p.prazos.some((z) => z.descricao === a.o_que)
                  ? <Badge variant="feito"><Check />Prazo criado</Badge>
                  : livre && <Button variant="outline" size="sm" aria-label={`Usar no prazo: ${a.o_que}`} onClick={() => usar(a)}>Usar no prazo<ArrowRight data-icon="inline-end" /></Button>)}
              </li>
            ))}
          </ul>
        </>
      )}
      {(ia.analise || ia.atencao.length > 0) && (
        <Collapsible open={tudo} onOpenChange={setTudo}>
          <CollapsibleTrigger asChild><Button variant="ghost" size="sm" className="group -ms-3 mt-2">Análise jurídica<ChevronDown data-icon="inline-end" className="group-data-[state=open]:rotate-180" /></Button></CollapsibleTrigger>
          <CollapsibleContent>
            {ia.analise && <p className="whitespace-pre-wrap">{ia.analise}</p>}
            {ia.atencao.length > 0 && <><h4 className="mt-4 mb-1 font-semibold">Pontos de atenção</h4><ul className="list-disc ps-5">{ia.atencao.map((t, k) => <li key={k}>{t}</li>)}</ul></>}
          </CollapsibleContent>
        </Collapsible>
      )}
      <footer className="mt-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t pt-3">
        <p className="text-xs text-muted-foreground">Feita por IA. As datas são calculadas pelo Rito.</p>
        {pode && !ia.conferida_em && <Button variant="outline" size="sm" disabled={salvando} onClick={conferir}><Check data-icon="inline-start" />Marcar como conferida</Button>}
      </footer>
    </Moldura>
  );
}
