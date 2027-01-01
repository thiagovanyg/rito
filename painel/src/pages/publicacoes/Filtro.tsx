// A janelinha de filtros.
import { SlidersHorizontal } from 'lucide-react';
import { Popover, PopoverContent, PopoverTrigger } from '../../ui/novo/popover';
import { Button } from '../../ui/novo/button';
import { Badge } from '../../ui/novo/badge';
import { Switch } from '../../ui/novo/switch';
import { Field, FieldGroup, FieldLabel, FieldLegend, FieldSet } from '../../ui/novo/field';
import { ToggleGroup, ToggleGroupItem } from '../../ui/novo/toggle-group';
import { quantosFiltros, SEM_FILTRO, type Filtros } from './logica';

export function Filtro({ f, setF, comResolvidas, oabs, tribunais }: { f: Filtros; setF: (f: Filtros) => void; comResolvidas: boolean; oabs: string[]; tribunais: string[] }) {
  const n = quantosFiltros(f);
  const um = (v: string, set: (x: string) => void, opcoes: string[][]) => (
    <ToggleGroup type="single" variant="outline" value={v} onValueChange={(x) => x && set(x)} className="w-full flex-wrap">
      {opcoes.map(([k, t]) => <ToggleGroupItem key={k} value={k} className="h-10 flex-1 max-[1100px]:h-11">{t}</ToggleGroupItem>)}
    </ToggleGroup>
  );
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button variant="secondary" className="min-w-11" aria-label={n ? `Filtrar, ${n} em uso` : 'Filtrar'}>
          <SlidersHorizontal data-icon="inline-start" /><span className="max-md:hidden">Filtrar</span>{n > 0 && <Badge>{n}</Badge>}
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" collisionPadding={12} className="max-h-(--radix-popover-content-available-height) w-[360px] max-w-[calc(100vw-24px)] overflow-y-auto" aria-label="Filtros">
        <FieldGroup className="gap-5">
          <FieldSet className="gap-2"><FieldLegend variant="label">Vence em</FieldLegend>{um(f.ate, (v) => setF({ ...f, ate: v as Filtros['ate'] }), [['todos', 'Tudo'], ['3', '3 dias'], ['15', '15 dias']])}</FieldSet>
          {comResolvidas && <FieldSet className="gap-2"><FieldLegend variant="label">Resolvidas em</FieldLegend>{um(f.desde, (v) => setF({ ...f, desde: v as Filtros['desde'] }), [['todos', 'Tudo'], ['7', '7 dias'], ['30', '30 dias']])}</FieldSet>}
          {oabs.length > 0 && <FieldSet className="gap-2"><FieldLegend variant="label">OAB</FieldLegend>{um(f.oab, (v) => setF({ ...f, oab: v }), [['todas', 'Todas'], ...oabs.map((o) => [o, o])])}</FieldSet>}
          {tribunais.length > 0 && (
            <FieldSet className="gap-2"><FieldLegend variant="label">Tribunal</FieldLegend>
              <ToggleGroup type="multiple" variant="outline" spacing={2} value={f.tribunais} onValueChange={(v) => setF({ ...f, tribunais: v })} className="flex-wrap">
                {tribunais.map((t) => <ToggleGroupItem key={t} value={t} className="h-10 max-[1100px]:h-11">{t}</ToggleGroupItem>)}
              </ToggleGroup>
            </FieldSet>
          )}
          <Field orientation="horizontal"><FieldLabel htmlFor="pub-conferir" className="min-h-11 flex-1">Só as que precisam conferir</FieldLabel><Switch id="pub-conferir" checked={f.conferir} onCheckedChange={(v) => setF({ ...f, conferir: v })} /></Field>
          <Field orientation="horizontal" className="-mt-4"><FieldLabel htmlFor="pub-semproc" className="min-h-11 flex-1">Só as sem processo cadastrado</FieldLabel><Switch id="pub-semproc" checked={f.semProcesso} onCheckedChange={(v) => setF({ ...f, semProcesso: v })} /></Field>
          <Button variant="outline" disabled={!n} onClick={() => setF(SEM_FILTRO)}>Limpar filtros</Button>
        </FieldGroup>
      </PopoverContent>
    </Popover>
  );
}
