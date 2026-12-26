import { useEffect, useMemo, useState, type ReactNode } from 'react';
import { contem } from '../lib/busca';
import { createPortal } from 'react-dom';
import { Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { auditoriaApi, ErroApi, type RegistroAuditoria } from '../lib/api';

import { Botao, Busca, FalhaAoCarregar, Paginado, emCartoes, Blocos } from '../ui/kit';
import { fusoDoEscritorio } from '../lib/format';
import { descreverAuditoria, moduloDaAuditoria } from '../lib/auditoria';

function formatarDataHora(iso: string): string {
  try {
    return new Date(iso).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: fusoDoEscritorio(),
    });
  } catch {
    return iso;
  }
}

export function PaginaAuditoria({ alvoAcoes, alvoMeio }: { alvoAcoes?: HTMLElement | null; alvoMeio?: HTMLElement | null } = {}) {
  const [busca, setBusca] = useState('');
  const campoBusca = <Busca valor={busca} onChange={setBusca} placeholder="Pessoa ou o que foi feito" />;
  const acoes = (n: ReactNode) => (alvoAcoes ? createPortal(n, alvoAcoes) : <div className="flex justify-end gap-2">{n}</div>);
  const [registros, setRegistros] = useState<RegistroAuditoria[]>([]);
  const [entidade, setEntidade] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [falha, setFalha] = useState<{ motivo: string | null } | null>(null);

  async function carregar() {
    setCarregando(true);
    try {
      const r = await auditoriaApi.listar(entidade);
      setRegistros(r.registros);
      setFalha(null);
    } catch (err) {
      setRegistros([]);
      setFalha({ motivo: err instanceof ErroApi && err.status === 403 ? err.message : null });
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, [entidade]);

  const mostrados = useMemo(() => registros.map((r) => ({ ...r, ...descreverAuditoria(r), quem: r.usuario_nome || 'Sistema', modulo: moduloDaAuditoria(r.entidade) })), [registros]);

  return (
    <div className="space-y-5">
      {alvoMeio ? createPortal(campoBusca, alvoMeio) : <div className="k-barra">{campoBusca}</div>}
      {acoes(
        <>
          <span className="k-pilula" data-tom="ok"><Lock className="w-3.5 h-3.5" /> Somente inclusão</span>
          <Botao icone={RefreshCw} onClick={() => void carregar()} disabled={carregando} className={carregando ? '[&_svg]:animate-spin' : ''}>Atualizar</Botao>
        </>,
      )}

      {/* Filtros por módulo */}
      <div className="k-chips">
        {[
          ['', 'Tudo'],
          ['cliente', 'Clientes'],
          ['processo', 'Processos'],
          ['prazo', 'Prazos'],
          ['documento', 'Documentos'],
          ['honorario', 'Honorários'],
          ['equipe', 'Equipe'],
          ['ajustes', 'Ajustes'],
          ['sessao', 'Acessos'],
        ].map(([val, label]) => (
          <button
            key={val || 'tudo'}
            type="button"
            onClick={() => setEntidade(val)}
            className="k-chip"
            data-ativo={entidade === val}
          >
            {label}
          </button>
        ))}
      </div>

      {falha ? <FalhaAoCarregar oQue="os registros da auditoria" motivo={falha.motivo} onTentar={() => void carregar()} /> : (
      <section className="k-cartao">
        {carregando && registros.length === 0 ? (
          <div className="k-tabela-caixa"><Blocos tipo="tabela" linhas={10} /></div>
        ) : registros.length === 0 ? (
          <div className="py-12 text-center">
            <ShieldCheck className="w-8 h-8 mx-auto text-apoio mb-2" />
            <p className="text-sm font-semibold text-tinta">Nenhum evento neste filtro</p>
          </div>
        ) : (
          <div className="k-tabela-caixa">
            <table className="k-tabela" ref={emCartoes}>
              <thead>
                <tr>
                  <th>Quando</th>
                  <th>Quem</th>
                  <th>O que foi feito</th>
                  <th>Módulo</th>
                </tr>
              </thead>
              <tbody>
                <Paginado itens={mostrados.filter((r) => contem(busca, `${r.quem} ${r.frase} ${r.modulo} ${r.detalhes}`))} rotulo="registros" tabela porPagina={20} reiniciarCom={busca}>{(visRegistros) => visRegistros.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap text-apoio tabular-nums">
                      {formatarDataHora(r.criado_em)}
                    </td>
                    <td className="whitespace-nowrap font-medium">{r.quem}</td>
                    <td className="k-principal w-full">
                      <span className="font-semibold">{r.frase}</span>
                      {r.detalhes && <span className="block mt-0.5 text-apoio">{r.detalhes}</span>}
                    </td>
                    <td className="whitespace-nowrap">
                      <span className="k-pilula" data-tom="suave" data-sem-ponto="true">{r.modulo}</span>
                    </td>
                  </tr>
                ))}</Paginado>
              </tbody>
            </table>
          </div>
        )}
      </section>
      )}
    </div>
  );
}
