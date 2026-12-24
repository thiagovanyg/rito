// "Prazos e tarefas" em colunas por vencimento. Arrastar só vale para "Feito": data nunca muda arrastando.
import { useState } from 'react';
import { Check } from 'lucide-react';
import { COLUNAS, colunaDe, detalheDe, etiquetaDe, type Afazer, type Coluna } from '../../lib/afazeres';
import { Acao, TIPOS } from './Comum';
import { Avatar } from '../../ui/kit';

const POR_VEZ = 30;

export function QuadroAfazeres({ itens, hoje, concluindo, onCumprir, onAbrir }: {
  itens: Afazer[]; hoje: string; concluindo: Set<string>; onCumprir: (i: Afazer) => void; onAbrir: (i: Afazer) => void;
}) {
  const [arrastado, setArrastado] = useState<Afazer | null>(null);
  const [sobre, setSobre] = useState(false);
  const [limites, setLimites] = useState<Partial<Record<Coluna, number>>>({});

  const soltar = () => { setSobre(false); if (arrastado) onCumprir(arrastado); setArrastado(null); };

  return (
    <>
    {arrastado && (
      // a coluna "Feito" pode estar fora da vista: enquanto se arrasta, esta faixa fica sempre à mão
      <div className="k-solte-aqui" onDragOver={(e) => e.preventDefault()} onDrop={(e) => { e.preventDefault(); soltar(); }}>
        <Check className="w-5 h-5" />Solte aqui para marcar como feito
      </div>
    )}
    <div className="k-quadro-prazos">
      {COLUNAS.map((col) => {
        const daColuna = itens.filter((i) => colunaDe(i, hoje) === col.id);
        const limite = limites[col.id] ?? POR_VEZ;
        const feito = col.id === 'feito';
        return (
          <section key={col.id} className="k-coluna-prazo" data-cor={col.cor} data-alvo={feito && sobre}
            aria-label={`${col.titulo}: ${daColuna.length}`}
            onDragOver={feito && arrastado ? (e) => { e.preventDefault(); setSobre(true); } : undefined}
            onDragLeave={feito ? () => setSobre(false) : undefined}
            onDrop={feito ? (e) => { e.preventDefault(); soltar(); } : undefined}>
            <header><h2>{col.titulo}</h2><span>{daColuna.length}</span></header>
            {feito && arrastado && <p className="k-solte">Solte aqui para marcar como feito</p>}
            <ul>
              {daColuna.slice(0, limite).map((i) => {
                const e = etiquetaDe(i, hoje);
                const tipo = TIPOS[i.tipo];
                const solta = !!i.cumprir && !i.feito;
                // em "Hoje" e "Amanhã" a coluna já diz o dia
                // o botão já diz "Definir prazo"; aqui se avisa que a data ainda é só uma sugestão
                const palavra = i.a_conferir ? (i.data ? 'Data sugerida' : null) : col.id === 'hoje' || col.id === 'amanha' ? null : e.rotulo;
                return (
                  <li key={i.chave} className="k-cartao-prazo" data-feito={i.feito || concluindo.has(i.chave)} draggable={solta}
                    onDragStart={solta ? (ev) => { ev.dataTransfer.setData('text/plain', i.chave); ev.dataTransfer.effectAllowed = 'move'; setArrastado(i); } : undefined}
                    onDragEnd={() => { setArrastado(null); setSobre(false); }}>
                    <div className="k-cartao-prazo-topo">
                      <span className="k-cartao-prazo-tipo"><tipo.icone className="w-3.5 h-3.5" strokeWidth={1.7} />{tipo.rotulo}</span>
                      {palavra && <span className="k-cartao-prazo-quando" data-cor={e.cor} title={e.completo}>{palavra}</span>}
                      <Acao item={i} curto concluindo={concluindo.has(i.chave)} onCumprir={onCumprir} onAbrir={onAbrir} />
                    </div>
                    <button type="button" className="k-cartao-prazo-titulo" onClick={() => onAbrir(i)}>{i.titulo}</button>
                    <div className="k-cartao-prazo-pe">
                      {i.responsavel && <Avatar nome={i.responsavel.nome} tamanho={28} />}
                      <span>{detalheDe(i)}</span>
                    </div>
                  </li>
                );
              })}
            </ul>
            {daColuna.length > limite && (
              <button type="button" className="k-mais" onClick={() => setLimites((l) => ({ ...l, [col.id]: limite + POR_VEZ }))}>
                Mostrar mais ({daColuna.length - limite})
              </button>
            )}
            {!daColuna.length && <p className="k-coluna-nada">Nada aqui</p>}
          </section>
        );
      })}
    </div>
    </>
  );
}
