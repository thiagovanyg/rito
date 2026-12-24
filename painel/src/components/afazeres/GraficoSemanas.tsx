// "Prazos e petições concluídos, por semana": duas linhas suaves (as últimas 8 semanas e as 8 de antes) em SVG próprio.
// Passar o mouse (ou o teclado) numa semana mostra a caixa com os concluídos e os atrasados.
import { useState } from 'react';
import { formatarDataDiaMes } from '../../lib/format';
import type { NumerosDoDia } from '../../lib/api-afazeres';

type Semana = NonNullable<NumerosDoDia['semanas']>[number];
const L = 640, A = 160, TOPO = 12;

/** curva suave que passa pelos pontos sem descer abaixo de zero nem passar do topo */
function curva(p: Array<[number, number]>) {
  const preso = (y: number) => Math.min(A, Math.max(TOPO, y));
  let d = `M${p[0][0]},${p[0][1]}`;
  for (let i = 0; i < p.length - 1; i++) {
    const [a, b, c, e] = [p[i - 1] || p[i], p[i], p[i + 1], p[i + 2] || p[i + 1]];
    d += ` C${b[0] + (c[0] - a[0]) / 6},${preso(b[1] + (c[1] - a[1]) / 6)} ${c[0] - (e[0] - b[0]) / 6},${preso(c[1] - (e[1] - b[1]) / 6)} ${c[0]},${c[1]}`;
  }
  return d;
}

export function GraficoSemanas({ semanas }: { semanas: Semana[] }) {
  const [em, setEm] = useState<number | null>(null);
  const maximo = Math.max(1, ...semanas.flatMap((s) => [s.total, s.anterior]));
  const passo = L / semanas.length;
  const x = (i: number) => passo * (i + 0.5);
  const y = (v: number) => A - (v / maximo) * (A - TOPO);
  const atual = curva(semanas.map((s, i) => [x(i), y(s.total)]));
  const antes = curva(semanas.map((s, i) => [x(i), y(s.anterior)]));
  const s = em === null ? null : semanas[em];

  return (
    <>
      <p className="k-graf-legenda"><span><i data-serie="atual" />Últimas 8 semanas</span><span><i data-serie="antes" />As 8 anteriores</span><span className="k-graf-maximo">máximo: {maximo}</span></p>
      <div className="k-graf" onMouseLeave={() => setEm(null)}>
        <svg viewBox={`0 0 ${L} ${A + 2}`} preserveAspectRatio="none" aria-hidden="true">
          <line x1="0" x2={L} y1={TOPO} y2={TOPO} className="k-graf-grade" />
          <line x1="0" x2={L} y1={A} y2={A} className="k-graf-grade" />
          <path d={`${atual} L${x(semanas.length - 1)},${A} L${x(0)},${A} Z`} className="k-graf-area" />
          <path d={antes} className="k-graf-linha" data-serie="antes" pathLength={1} />
          <path d={atual} className="k-graf-linha" data-serie="atual" pathLength={1} />
          {em !== null && <line x1={x(em)} x2={x(em)} y1={TOPO} y2={A} className="k-graf-cursor" />}
        </svg>
        {em !== null && <i className="k-graf-ponto" style={{ left: `${(x(em) / L) * 100}%`, top: `${(y(semanas[em].total) / (A + 2)) * 100}%` }} />}
        <div className="k-graf-alvos">
          {semanas.map((w, i) => (
            <button key={w.de} type="button" onMouseEnter={() => setEm(i)} onFocus={() => setEm(i)} onBlur={() => setEm(null)} onClick={() => setEm(i)}
              aria-label={`Semana de ${formatarDataDiaMes(w.de)}: ${w.total} concluídos, ${w.atrasados} com atraso, ${w.anterior} no período anterior`} />
          ))}
        </div>
        {s && em !== null && (
          <div className="k-graf-caixa" role="status" data-lado={em >= semanas.length / 2 ? 'esquerda' : 'direita'} style={{ left: `${(x(em) / L) * 100}%` }}>
            <b>Semana de {formatarDataDiaMes(s.de)}</b>
            <span data-tom="ok">{s.total} {s.total === 1 ? 'concluído' : 'concluídos'}</span>
            <span data-tom={s.atrasados ? 'urgente' : 'suave'}>{s.atrasados ? `${s.atrasados} com atraso` : 'nenhum atrasado'}</span>
            <span data-tom="suave">{s.anterior} no período anterior</span>
          </div>
        )}
      </div>
      <div className="k-graf-eixo" aria-hidden="true">{semanas.map((w) => <span key={w.de}>{formatarDataDiaMes(w.de)}</span>)}</div>
      <details className="k-graf-tabela">
        <summary>Ver em tabela</summary>
        <table>
          <thead><tr><th>Semana de</th><th>Concluídos</th><th>Com atraso</th><th>Período anterior</th></tr></thead>
          <tbody>{semanas.map((w) => <tr key={w.de}><td>{formatarDataDiaMes(w.de)}</td><td>{w.total}</td><td>{w.atrasados}</td><td>{w.anterior}</td></tr>)}</tbody>
        </table>
      </details>
    </>
  );
}
