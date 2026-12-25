import { useCallback, useEffect, useState } from 'react';
import { BookOpen, Bot, ChevronDown, ExternalLink, Loader2, MessageCircle, Scale } from 'lucide-react';
import { ErroApi } from '../lib/api';
import { cerebroApi, type CerebroProcesso as Cerebro } from '../lib/api-cerebro';
import { Grupo, Pilula } from '../ui/kit';

const dataBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const ehLink = (s: string | null) => !!s && /^https:\/\//.test(s);

// Card "O que a lei diz" no processo aberto: cada ato relevante com o significado, os artigos (texto do índice de
// legislação, quando instalado) e como o cliente é avisado; precedentes pelos assuntos; e a leitura da IA (opcional).
export function CerebroProcesso({ processoId }: { processoId: number }) {
  const [c, setC] = useState<Cerebro | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [carregandoIa, setCarregandoIa] = useState(false);
  const [aberto, setAberto] = useState<number | null>(0);

  const carregar = useCallback(async (ia = false) => {
    setErro(null);
    if (ia) setCarregandoIa(true);
    try {
      setC(await cerebroApi.obter(processoId, ia));
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível abrir o que a lei diz deste processo.');
    } finally {
      setCarregandoIa(false);
    }
  }, [processoId]);

  useEffect(() => {
    void carregar();
  }, [carregar]);

  return (
    <Grupo icone={Scale} titulo="O que a lei diz" className="k-pilha"
      extra={c ? <Pilula semPonto tom="suave">{c.ramo === 'trabalho' ? 'Trabalhista (CLT + CPC)' : c.ramo === 'juizado' ? 'Juizado Especial (Lei 9.099)' : 'Cível (CPC)'}</Pilula> : undefined}>
      {erro && <p className="text-[13px] text-vermelho">{erro}</p>}
      {!c && !erro && (
        <p className="flex items-center gap-2 text-[13px] text-apoio">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Lendo os atos do processo…
        </p>
      )}
      {c && (
        <>
          {c.atos.length === 0 ? (
            <p className="text-[13px] text-apoio">Nenhum ato relevante registrado ainda.</p>
          ) : (
            c.atos.map((a, i) => (
              <div key={`${a.data}-${i}`} className="rounded-[var(--rito-canto)] border border-linha bg-recuo">
                <button
                  type="button"
                  onClick={() => setAberto((x) => (x === i ? null : i))}
                  className="flex w-full items-start justify-between gap-2 p-3 text-left cursor-pointer"
                >
                  <div className="min-w-0">
                    <div className="text-[13px] text-apoio">
                      <b className="tabular-nums text-tinta">{dataBr(a.data)}</b> · {a.rotulo || a.nome}
                    </div>
                    <p className="mt-0.5 text-[13px] text-tinta">{a.significado}</p>
                  </div>
                  <ChevronDown className={`h-4 w-4 shrink-0 text-apoio transition ${aberto === i ? 'rotate-180' : ''}`} />
                </button>
                {aberto === i && (
                  <div className="space-y-2 border-t border-linha px-3 pb-3 pt-2">
                    {a.fundamentos.map((f) => (
                      <div key={f.referencia} className="text-[13px]">
                        <div className="flex items-center gap-1.5 font-semibold text-tinta">
                          <BookOpen className="h-3 w-3 text-apoio" /> {f.referencia}
                          {ehLink(f.fonte) && (
                            <a href={f.fonte!} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-0.5 font-normal text-apoio hover:underline">
                              fonte <ExternalLink className="h-2.5 w-2.5" />
                            </a>
                          )}
                        </div>
                        {f.texto && <p className="mt-0.5 text-apoio">{f.texto}</p>}
                      </div>
                    ))}
                    <div className="rounded-[var(--rito-canto)] bg-recuo px-2.5 py-1.5 text-[13px] text-tinta">
                      <span className="flex items-center gap-1 font-semibold">
                        <MessageCircle className="h-3 w-3 shrink-0" /> Como o cliente fica sabendo:
                      </span>
                      <p className="mt-0.5 first-letter:uppercase">{a.para_o_cliente}</p>
                    </div>
                  </div>
                )}
              </div>
            ))
          )}

          {c.precedentes.length > 0 && (
            <div className="space-y-1.5">
              <h3 className="text-[13px] font-semibold text-tinta">Precedentes para conferir (pelos assuntos)</h3>
              {c.precedentes.map((x) => (
                <div key={x.titulo} className="rounded-[var(--rito-canto)] border border-linha p-2.5 text-[13px]">
                  <div className="font-medium text-tinta">
                    {x.titulo}
                    {x.tribunal ? ` · ${x.tribunal}` : ''}
                  </div>
                  {x.trecho && <p className="mt-0.5 text-apoio line-clamp-3">{x.trecho}</p>}
                </div>
              ))}
            </div>
          )}

          {c.ia?.texto ? (
            <div className="rounded-[var(--rito-canto)] bg-recuo p-3">
              <div className="mb-1 flex items-center gap-1.5 text-[13px] font-semibold text-tinta">
                <Bot className="h-3.5 w-3.5" /> Leitura da IA{c.ia.provedor ? ` · ${c.ia.provedor}` : ''}
              </div>
              <p className="whitespace-pre-line text-[13px] leading-relaxed text-tinta">{c.ia.texto}</p>
            </div>
          ) : (
            <button
              type="button"
              disabled={carregandoIa}
              onClick={() => void carregar(true)}
              className="k-botao k-botao-mini self-start"
            >
              {carregandoIa ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Bot className="h-3.5 w-3.5" />} Pedir a leitura da IA
            </button>
          )}
          {c.ia?.aviso && <p className="text-[13px] text-apoio">{c.ia.aviso}</p>}
          <p className="text-[13px] text-apoio">
            {c.aviso} Índice de legislação: {c.indice_legislacao}.
          </p>
        </>
      )}
    </Grupo>
  );
}
