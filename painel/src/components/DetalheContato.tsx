import { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle, BellRing, Briefcase, CalendarClock, ExternalLink, Link2, Loader2, Lock, Mail, MapPin, MessageCircle, Phone, ShieldCheck,
  UserRound,
} from 'lucide-react';
import { ErroApi } from '../lib/api';
import { atendimentoWhatsappApi, type DetalheContato as Detalhe, type ProcessoDoContato } from '../lib/api-atendimento';
import { dataDoMomento, diffDiasIso, fusoDoEscritorio } from '../lib/format';
import { semaforoPorDias } from '../lib/semaforo';
import { Modal, Pilula } from '../ui/kit';

// Detalhe do contato (clicar no nome da conversa): abre já carregando o cliente e os processos em correlação.

const dataBr = (v: string | null | undefined) => (v ? new Date(v.length === 10 ? `${v}T12:00:00` : v).toLocaleDateString('pt-BR', { timeZone: v.length === 10 ? undefined : fusoDoEscritorio() }) : '');
const quando = (v: string) => new Date(v).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: fusoDoEscritorio() });
const fone = (n: string | null) => {
  const d = String(n || '').replace(/\D/g, '');
  const sem55 = d.length >= 12 && d.startsWith('55') ? d.slice(2) : d;
  return sem55.length === 11 ? `(${sem55.slice(0, 2)}) ${sem55.slice(2, 7)}-${sem55.slice(7)}` : sem55.length === 10 ? `(${sem55.slice(0, 2)}) ${sem55.slice(2, 6)}-${sem55.slice(6)}` : n || '';
};
const CORRELACAO: Record<ProcessoDoContato['correlacao'], { rotulo: string; tom: string; ajuda: string }> = {
  vinculado: { rotulo: 'Vinculado', tom: 'bg-verde/10 text-verde', ajuda: 'Ligado a este cliente no Rito.' },
  documento: { rotulo: 'CPF/CNPJ nas partes', tom: 'bg-azul/10 text-azul', ajuda: 'O CPF/CNPJ do cliente aparece nas partes do processo (PJe), mas ele ainda não está ligado.' },
  nome: { rotulo: 'Nome nas partes', tom: 'bg-amarelo/10 text-amarelo', ajuda: 'O nome completo aparece nas partes. Pode ser homônimo: confira antes de ligar.' },
};
const TIPO_COMP: Record<string, string> = { atendimento: 'Atendimento', audiencia: 'Audiência', pericia: 'Perícia', outro: 'Compromisso' };

export function DetalheContato({ conversaId, podeVincular, onFechar, onMudou }: {
  conversaId: number;
  /** advogado: liga processo ao cliente, conversa ao cliente e libera a consulta pelo WhatsApp */
  podeVincular: boolean;
  onFechar: () => void;
  onMudou: () => void;
}) {
  const [d, setD] = useState<Detalhe | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    setErro(null);
    try {
      setD(await atendimentoWhatsappApi.contato(conversaId));
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível carregar o contato.');
    }
  }, [conversaId]);
  useEffect(() => {
    setD(null);
    void carregar();
  }, [carregar]);
  async function agir(chave: string, fn: () => Promise<unknown>) {
    setOcupado(chave);
    setErro(null);
    try {
      await fn();
      await carregar();
      onMudou();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível concluir.');
    } finally {
      setOcupado(null);
    }
  }

  const abrirProcesso = (id: number) => window.dispatchEvent(new CustomEvent('rito:abrir-processo', { detail: id }));
  const cli = d?.cliente;

  return (
    <Modal
      titulo={cli?.nome || d?.contato.nome || 'Contato'}
      sub={<>{fone(d?.contato.numero ?? null)}{d ? ` · conversa desde ${dataDoMomento(d.contato.desde)} · ${d.contato.mensagens} mensagens` : ''}</>}
      largura={520}
      semAviso
      onFechar={onFechar}
    >
    <div className="space-y-4">
      {erro && <div className="rounded-xl border border-vermelho/30 bg-vermelho/10 px-3 py-2 text-[13px] text-vermelho">{erro}</div>}
      {!d && !erro && (
        <p className="flex items-center gap-2 text-[13px] text-apoio"><Loader2 className="h-3.5 w-3.5 animate-spin" /> Puxando o cliente e os processos…</p>
      )}

      {d && cli && (
        <section className="space-y-2 rounded-2xl bg-recuo p-4 text-[13px]">
          <div className="flex items-center gap-2">
            <UserRound className="h-4 w-4 text-apoio" />
            <span className="font-semibold text-tinta">Cliente</span>
            <span className="text-apoio">{cli.tipo_pessoa === 'PJ' ? 'Pessoa jurídica' : 'Pessoa física'}</span>
            {!cli.ativo && <span className="k-pilula" data-sem-ponto="true">inativo</span>}
          </div>
          {cli.cpf_cnpj && <p className="text-apoio">{cli.tipo_pessoa === 'PJ' ? 'CNPJ' : 'CPF'}: <span className="font-mono">{cli.cpf_cnpj}</span></p>}
          {cli.telefone && <p className="flex items-center gap-1.5 text-apoio"><Phone className="h-3 w-3" /> {fone(cli.telefone)}</p>}
          {cli.email && <p className="flex items-center gap-1.5 text-apoio"><Mail className="h-3 w-3" /> {cli.email}</p>}
          {cli.endereco && <p className="flex items-center gap-1.5 text-apoio"><MapPin className="h-3 w-3" /> {cli.endereco}</p>}
          <p className={`flex items-center gap-1.5 ${cli.whatsapp_autorizado ? 'text-verde' : 'text-amarelo'}`}>
            <ShieldCheck className="h-3 w-3" />
            {cli.whatsapp_autorizado ? 'Autorizou receber mensagens pelo WhatsApp' : 'Não autorizou mensagens automáticas (lembretes e avisos não vão)'}
          </p>
          {cli.observacoes && <p className="whitespace-pre-line border-t border-linha pt-2 text-apoio">{cli.observacoes}</p>}
        </section>
      )}

      {d && !cli && (
        <section className="space-y-2 rounded-2xl border border-dashed border-contorno p-4 text-[13px]">
          <p className="font-semibold text-tinta">Ainda não é cliente</p>
          {d.lead && (
            <p className="text-apoio">
              Lead ({d.lead.situacao.replace('_', ' ')}) desde {dataDoMomento(d.lead.criado_em)}{d.lead.mensagem ? `: "${d.lead.mensagem.slice(0, 120)}"` : ''}
            </p>
          )}
          {d.mesmo_telefone.length > 0 && (
            <div className="space-y-1.5">
              <p className="text-apoio">Cadastros com este telefone:</p>
              {d.mesmo_telefone.map((c) => (
                <div key={c.id} className="flex items-center justify-between gap-2 rounded-xl bg-recuo px-3 py-1.5">
                  <span>{c.nome}</span>
                  {podeVincular && (
                    <button
                      type="button"
                      disabled={!!ocupado}
                      onClick={() => void agir(`cli-${c.id}`, () => atendimentoWhatsappApi.atualizarConversa(conversaId, { cliente_id: c.id }))}
                      className="k-botao k-botao-escuro k-botao-mini"
                    >
                      {ocupado === `cli-${c.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Link2 className="h-3 w-3" />} É este
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </section>
      )}

      {d && d.ve_processos && (
        <section className="space-y-2">
          <h3 className="flex items-center gap-2 text-[13px] font-semibold text-tinta">
            <Briefcase className="h-4 w-4 text-apoio" /> Processos {d.processos.length > 0 && <span className="font-normal text-apoio">({d.processos.length})</span>}
          </h3>
          {d.processos.length === 0 && <p className="text-[13px] text-apoio">Nenhum processo ligado ou com este nome/CPF nas partes.</p>}
          {d.processos.map((p) => {
            const cor = CORRELACAO[p.correlacao];
            return (
              <div key={p.id} className={`space-y-1.5 rounded-2xl border p-3 text-[13px] ${p.arquivado_em ? 'border-linha opacity-70' : 'border-linha'}`}>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={() => abrirProcesso(p.id)} className="font-mono text-[13px] font-semibold text-tinta hover:text-apoio hover:underline cursor-pointer">
                    {p.numero_cnj}
                  </button>
                  <span title={cor.ajuda} className={`rounded-full px-2 py-0.5 text-[13px] font-semibold ${cor.tom}`}>{cor.rotulo}</span>
                  {Number(p.nivel_sigilo) > 0 && <Lock className="h-3 w-3 text-apoio" aria-label="Com sigilo" />}
                </div>
                <p className="text-apoio">{[String(p.tribunal || '').toUpperCase(), p.classe, p.orgao_julgador].filter(Boolean).join(' · ')}</p>
                {p.ultima_movimentacao && (
                  <p className="text-apoio">Último andamento: <b className="text-tinta">{p.ultima_movimentacao.nome}</b> em {dataBr(p.ultima_movimentacao.data)}</p>
                )}
                <div className="flex flex-wrap gap-1.5">
                  {p.prazos_abertos > 0 && (
                        <Pilula tom={semaforoPorDias(p.proximo_prazo ? diffDiasIso(p.proximo_prazo.slice(0, 10)) : null).tom} semPonto>
                          <CalendarClock className="h-3 w-3" /> {p.prazos_abertos} prazo{p.prazos_abertos > 1 ? 's' : ''} · próximo {dataBr(p.proximo_prazo)}
                        </Pilula>
                      )}
                      {p.intimacoes_novas > 0 && (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amarelo/10 px-2 py-0.5 text-[13px] font-semibold text-amarelo">
                      <BellRing className="h-3 w-3" /> {p.intimacoes_novas} {p.intimacoes_novas > 1 ? 'intimações' : 'intimação'} nova{p.intimacoes_novas > 1 ? 's' : ''}
                    </span>
                  )}
                  {p.arquivado_em && <span className="rounded-full bg-recuo px-2 py-0.5 text-[13px]">arquivado</span>}
                </div>
                <div className="flex flex-wrap items-center gap-2 pt-0.5">
                  <button type="button" onClick={() => abrirProcesso(p.id)} className="inline-flex items-center gap-1 text-[13px] font-medium text-apoio hover:underline cursor-pointer">
                    <ExternalLink className="h-3 w-3" /> Abrir processo
                  </button>
                  {podeVincular && cli && p.correlacao !== 'vinculado' && (
                    <button
                      type="button"
                      disabled={!!ocupado}
                      onClick={() => void agir(`vinc-${p.id}`, () => atendimentoWhatsappApi.vincularProcessos(cli.id, [p.id]))}
                      className="k-botao k-botao-mini"
                    >
                      {ocupado === `vinc-${p.id}` ? <Loader2 className="h-3 w-3 animate-spin" /> : <Link2 className="h-3 w-3" />} Ligar ao cliente
                    </button>
                  )}
                  {podeVincular && cli && p.correlacao === 'vinculado' && (
                    <label className="inline-flex items-center gap-1.5 text-[13px] text-apoio cursor-pointer">
                      <input
                        type="checkbox"
                        checked={!!p.whatsapp_consulta}
                        disabled={!!ocupado}
                        onChange={(e) => void agir(`cons-${p.id}`, () => atendimentoWhatsappApi.liberarConsulta(p.id, cli.id, e.target.checked))}
                      />
                      <MessageCircle className="h-3 w-3" /> cliente consulta pelo WhatsApp
                    </label>
                  )}
                </div>
              </div>
            );
          })}
          {d.processos.some((p) => p.correlacao === 'nome') && (
            <p className="flex items-start gap-1.5 text-[13px] text-amarelo">
              <AlertTriangle className="mt-0.5 h-3 w-3 shrink-0" /> "Nome nas partes" pode ser homônimo: confira o processo antes de ligar ao cliente.
            </p>
          )}
        </section>
      )}

      {d && d.compromissos.length > 0 && (
        <section className="space-y-1.5">
          <h3 className="flex items-center gap-2 text-[13px] font-semibold text-tinta"><CalendarClock className="h-4 w-4 text-apoio" /> Próximos compromissos</h3>
          {d.compromissos.map((c) => (
            <div key={c.id} className="rounded-xl bg-recuo px-3 py-2 text-[13px]">
              <b className="text-tinta">{TIPO_COMP[c.tipo] || c.tipo}</b>{c.titulo ? ` · ${c.titulo}` : ''}
              <div className="text-apoio">{quando(c.inicio)}{c.situacao === 'confirmado' ? ' · confirmado' : c.situacao === 'remarcar' ? ' · pediu para remarcar' : ''}</div>
            </div>
          ))}
        </section>
      )}
    </div>
    </Modal>
  );
}
