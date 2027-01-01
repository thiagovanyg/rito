// Fila antiga (só o responsável): mostra quantas sairiam e o que fica, e só então marca como lidas.
import { useEffect, useState } from 'react';
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../ui/novo/dialog';
import { Button } from '../../ui/novo/button';
import { Input } from '../../ui/novo/input';
import { Spinner } from '../../ui/novo/spinner';
import { Field, FieldLabel } from '../../ui/novo/field';
import { filaApi, type PreviaLimpeza } from './api';

export function LimparFila({ aberto, fechar, hoje, feito }: { aberto: boolean; fechar: () => void; hoje: string; feito: (n: number) => void }) {
  const [antes, setAntes] = useState(() => new Date(Date.parse(`${hoje}T12:00:00Z`) - 30 * 86400000).toISOString().slice(0, 10));
  const [previa, setPrevia] = useState<PreviaLimpeza | null>(null);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  useEffect(() => {
    setPrevia(null);
    setErro('');
    if (!aberto || !antes || antes > hoje) return;
    let vivo = true;
    filaApi.previaLimpeza(antes).then((r) => { if (vivo) setPrevia(r); }).catch((e: Error) => { if (vivo) setErro(e.message); });
    return () => { vivo = false; };
  }, [aberto, antes]);
  const limpar = async () => {
    setSalvando(true);
    setErro('');
    try { const r = await filaApi.limpar(antes); fechar(); feito(r.marcadas); } catch (e) { setErro((e as Error).message); } finally { setSalvando(false); }
  };
  const m = previa?.mantidas;
  return (
    <Dialog open={aberto} onOpenChange={(v) => !v && fechar()}>
      <DialogContent>
        <DialogHeader><DialogTitle>Limpar a fila antiga</DialogTitle><DialogDescription>Marca como lidas, sem prazo, as publicações antigas que já não pedem atenção. Nada é apagado, mas não há botão de desfazer para o grupo: cada uma fica na aba Resolvidas (use a busca para achar) e volta de lá.</DialogDescription></DialogHeader>
        <Field><FieldLabel htmlFor="pub-antes">Disponibilizadas antes de</FieldLabel><Input id="pub-antes" type="date" value={antes} max={hoje} onChange={(e) => setAntes(e.target.value)} /></Field>
        <div aria-live="polite">
          {erro ? <p role="alert" className="text-hoje">{erro}</p> : !previa ? <Spinner /> : (
            <>
              <p className="font-semibold">{previa.total === 1 ? '1 publicação será marcada como lida.' : `${previa.total} publicações serão marcadas como lidas.`}</p>
              <p className="mt-2 text-muted-foreground">Ficam na fila: {m!.vence_de_hoje_em_diante} com prazo de hoje em diante, {m!.data_a_conferir} com data a conferir, {m!.repetida} possíveis repetidas e {m!.sem_sugestao_recente} recentes sem sugestão.</p>
            </>
          )}
        </div>
        <DialogFooter>
          <DialogClose asChild><Button variant="outline">Cancelar</Button></DialogClose>
          <Button disabled={!previa?.total || salvando} onClick={() => void limpar()}>{salvando && <Spinner data-icon="inline-start" />}Marcar como lidas</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
