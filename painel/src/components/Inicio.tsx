// HOME (E14c, passo 4): os números do dia, "Prazos e tarefas", "Prazos em dia", a agenda de hoje e o gráfico.
// Regra: o que não carregou aparece como falha ou bloco cinza, nunca como "0", "vazio" ou "em dia".
import { useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, CalendarClock, Check, FileCheck2, ListChecks, MessageCircle, UserCheck } from 'lucide-react';
import { cargoPode, prazosApi, type PrazosEmDia, type SessaoRito } from '../lib/api';
import { afazeresApi, type NumerosDoDia } from '../lib/api-afazeres';
import { compromissosApi, type Compromisso } from '../lib/api-agenda';
import { publicacoesApi, type Vigilancia } from '../lib/api-intimacoes';
import { colunaDe, contar, detalheDe, ehFatal, ordenar, type Afazer } from '../lib/afazeres';
import { diaLocal, hojeIso, horaLocal as hora, instanteDe, primeiroNome, saudacao } from '../lib/format';
import type { SecaoDestino } from '../lib/menu';
import { FalhaAoCarregar, Kpi, Pagina, Pilula, Vazio } from '../ui/kit';
import { abrirProcesso, CartaoAberto, useAcoes, useAfazeres } from './afazeres/Comum';
import { ListaAfazeres } from './afazeres/Lista';
import { GraficoSemanas } from './afazeres/GraficoSemanas';
import { Blocos } from './afazeres/Blocos';

export type { SecaoDestino };

interface Props {
  sessao: SessaoRito;
  buscaGlobal: string;
  onIrPara: (secao: SecaoDestino) => void;
  onAtualizarResumo?: () => void;
}

const LINHAS = 8;
/** undefined = carregando; 'falhou' = não respondeu */
type Resposta<T> = T | 'falhou' | undefined;

function usar<T>(pedir: (() => Promise<T>) | null, mudou: unknown): Resposta<T> {
  const [r, setR] = useState<Resposta<T>>(undefined);
  useEffect(() => {
    if (!pedir) return;
    let vale = true;
    pedir().then((v) => vale && setR(() => v)).catch(() => vale && setR(() => 'falhou'));
    return () => { vale = false; };
  }, [mudou]);
  return r;
}
const ok = <T,>(r: Resposta<T>): T | null => (r === undefined || r === 'falhou' ? null : r);

const EXTENSO = ['Nenhum', 'Um', 'Dois', 'Três', 'Quatro', 'Cinco', 'Seis', 'Sete', 'Oito', 'Nove', 'Dez'];

export function Inicio({ sessao, buscaGlobal, onIrPara, onAtualizarResumo }: Props) {
  const juridico = sessao.permissoes.juridico;
  const vePrazos = juridico && cargoPode(sessao, 'processos');
  const [aba, setAba] = useState<'tudo' | 'prazos' | 'tarefas'>('tudo');
  const [soMeus, setSoMeus] = useState(false);
  const [cartao, setCartao] = useState<number | null>(null);
  const { dados, falha, carregar, mudou } = useAfazeres(onAtualizarResumo);
  const { cumprir, concluindo, erro, janelas } = useAcoes(mudou);
  const hoje = dados?.hoje || hojeIso();

  const numeros = usar<NumerosDoDia>(() => afazeresApi.numeros(), dados);
  const emDia = usar<PrazosEmDia>(vePrazos ? () => prazosApi.emDia().then((r) => r.em_dia) : null, dados);
  const agenda = usar<Compromisso[]>(cargoPode(sessao, 'agenda')
    ? () => compromissosApi.listar({ de: instanteDe(hoje)!, ate: instanteDe(hoje, '23:59')! }).then((r) => r.compromissos.filter((c) => c.situacao !== 'cancelado'))
    : null, hoje);
  // só para quem vê Publicações: para os outros a API recusa, e o aviso de falha não seria com eles
  const vePublicacoes = juridico && cargoPode(sessao, 'intimacoes');
  const vigia = usar<Vigilancia>(vePublicacoes ? () => publicacoesApi.vigilancia().then((r) => r.vigilancia) : null, vePublicacoes);

  const num = ok(numeros);
  const todos = dados?.itens || [];
  const n = contar(todos, hoje);
  const urgentes = n.prazosAtrasados + n.prazosHoje;

  const termo = buscaGlobal.trim().toLowerCase();
  const doFiltro = todos.filter((i) => (aba === 'tudo' || (aba === 'prazos') === ehFatal(i))
    && (!soMeus || i.responsavel?.id === sessao.usuario.id)
    && (!termo || `${i.titulo} ${detalheDe(i)}`.toLowerCase().includes(termo)));
  const abertos = ordenar(doFiltro.filter((i) => !i.feito), 'proximo', hoje);
  // nenhum atrasado nem de hoje fica fora da lista curta
  const obrigatorios = abertos.filter((i) => ['atrasado', 'hoje'].includes(colunaDe(i, hoje))).length;
  const mostrados = [...abertos.slice(0, Math.max(LINHAS, obrigatorios)),
    ...doFiltro.filter((i) => i.feito && diaLocal(i.feito_em) === hoje).slice(0, 3)];
  const restantes = abertos.length - Math.min(abertos.length, Math.max(LINHAS, obrigatorios));
  const meusFora = soMeus ? todos.filter((i) => !i.feito && ehFatal(i) && i.responsavel?.id !== sessao.usuario.id && ['atrasado', 'hoje'].includes(colunaDe(i, hoje))).length : 0;

  function abrir(i: Afazer) {
    if (i.card_id) setCartao(i.card_id);
    else if (i.tipo === 'tarefa') onIrPara('tarefas');
    else if (i.processo) abrirProcesso(i.processo.id);
    else onIrPara('prazos');
  }

  const agora = Date.now();
  const compromissos = ok(agenda);
  const proximo = compromissos?.find((c) => Date.parse(c.inicio) > agora);
  const emMinutos = proximo ? Math.round((Date.parse(proximo.inicio) - agora) / 60000) : 0;
  const faltam = !proximo ? '' : emMinutos < 60 ? `daqui a ${emMinutos} min` : emMinutos < 120 ? 'daqui a 1 hora' : `daqui a ${Math.floor(emMinutos / 60)} horas`;

  const frase = [
    !vePrazos || !dados ? '' : urgentes === 0 ? (n.aDefinir ? 'Nenhum prazo definido está atrasado ou vence hoje.' : 'Nenhum prazo atrasado nem para hoje.')
      : `${EXTENSO[urgentes] || urgentes} ${urgentes === 1 ? 'prazo pede' : 'prazos pedem'} você hoje.`,
    proximo ? `O próximo compromisso é às ${hora(proximo.inicio)}.` : '',
  ].filter(Boolean).join(' ');

  const semDjen = vigia && vigia !== 'falhou' && (!vigia.oabs.length ? 'Nenhuma OAB está sendo vigiada no DJEN.'
    : vigia.oabs.some((o) => o.erro || !o.consultado_em || agora - Date.parse(o.consultado_em) > 48 * 3600000) ? 'A consulta ao DJEN precisa ser conferida: pode haver publicação que não chegou.' : '');

  const novidades = ([
    // publicação cujo prazo ninguém conferiu: não é "nenhum prazo", é prazo que ainda não se sabe
    [vePrazos && n.aDefinir ? n.aDefinir : null, 'publicação espera definir o prazo', 'publicações esperam definir o prazo', 'prazos'],
    [num?.novidades.publicacoes ?? null, 'publicação nova', 'publicações novas', 'intimacoes'],
    [num?.novidades.andamentos ?? null, 'andamento novo', 'andamentos novos', 'processos'],
    [num?.novidades.contatos ?? null, 'contato novo', 'contatos novos', 'clientes'],
  ] as const).filter(([q]) => q !== null);

  const cartaoNumero = (rotulo: string, icone: typeof Check, valor: ReactNode, nota: ReactNode, destino: SecaoDestino, tom?: 'urgente' | 'alerta') => (
    <Kpi rotulo={rotulo} icone={icone} valor={valor} nota={nota} tom={tom} onClick={() => onIrPara(destino)} />
  );
  const diferenca = num?.atendimento ? num.atendimento.contatos - num.atendimento.contatos_ontem : 0;

  return (
    <Pagina>
      <header className="k-inicio-topo">
        <h1 className="k-titulo">{saudacao()}, {primeiroNome(sessao.usuario.nome)}</h1>
        {frase && <p>{frase}</p>}
      </header>

      {erro && <div className="k-aviso" data-tom="urgente" role="alert"><AlertTriangle className="w-4 h-4 shrink-0" />{erro}</div>}
      {falha && <FalhaAoCarregar oQue="os prazos e as tarefas" motivo={falha.motivo} onTentar={() => void carregar()} />}
      {numeros === 'falhou' && <FalhaAoCarregar oQue="os números do dia" onTentar={() => void carregar()} />}
      {semDjen && <div className="k-aviso" data-tom="urgente" role="status"><AlertTriangle className="w-4 h-4 shrink-0" /><span>{semDjen}</span><button type="button" className="k-falha-botao" onClick={() => onIrPara('intimacoes')}>Abrir Publicações</button></div>}
      {vigia === 'falhou' && <div className="k-aviso" data-tom="alerta">Não consegui conferir se a consulta ao DJEN está em dia.</div>}

      {numeros === undefined || (!dados && !falha) ? <Blocos linhas={1} /> : (
        <div className="k-numeros">
          {vePrazos && dados && cartaoNumero('Prazos fatais', CalendarClock, urgentes,
            urgentes ? `${n.prazosAtrasados} ${n.prazosAtrasados === 1 ? 'atrasado' : 'atrasados'}, ${n.prazosHoje} para hoje` : 'nenhum para hoje', 'prazos', urgentes ? 'urgente' : undefined)}
          {dados && cargoPode(sessao, 'agenda') && cartaoNumero('Tarefas do dia', ListChecks, n.tarefasDoDia,
            [n.tarefasAtrasadas ? `${n.tarefasAtrasadas} em atraso` : '', `${n.tarefasFeitasHoje} ${n.tarefasFeitasHoje === 1 ? 'feita' : 'feitas'} hoje`].filter(Boolean).join(' · '),
            vePrazos ? 'prazos' : 'tarefas')}
          {num?.atendimento && cartaoNumero('Contatos atendidos', UserCheck, num.atendimento.contatos,
            diferenca === 0 ? 'o mesmo que ontem' : `${Math.abs(diferenca)} a ${diferenca > 0 ? 'mais' : 'menos'} que ontem`, 'whatsapp')}
          {num?.atendimento && cartaoNumero('Mensagens enviadas', MessageCircle, num.atendimento.mensagens, `${num.atendimento.mensagens_ia} pelo assistente`, 'whatsapp')}
          {num?.peticoes && cartaoNumero('Petições feitas', FileCheck2, num.peticoes.feitas,
            num.peticoes.aguardando ? `${num.peticoes.aguardando} ${num.peticoes.aguardando === 1 ? 'espera' : 'esperam'} aprovação` : 'nenhuma esperando aprovação',
            'pecas', num.peticoes.aguardando ? 'alerta' : undefined)}
        </div>
      )}

      {novidades.length > 0 && (
        <div className="k-faixa-aviso">
          {novidades.map(([q, um, varios, destino]) => (
            <button key={destino} type="button" data-tom={destino === 'prazos' ? 'alerta' : undefined} onClick={() => onIrPara(destino)}><b>{q}</b> {q === 1 ? um : varios} <span>Abrir</span></button>
          ))}
        </div>
      )}

      <div className="k-inicio">
        <section className="k-tabela-caixa k-inicio-lista" aria-label="Prazos e tarefas">
          <div className="k-inicio-cab">
            <h2>{vePrazos ? 'Prazos e tarefas' : 'Tarefas'}</h2>
            {vePrazos && (
              <nav className="k-abas" aria-label="Mostrar">
                {([['tudo', 'Tudo'], ['prazos', 'Prazos'], ['tarefas', 'Tarefas']] as const).map(([id, rotulo]) => (
                  <button key={id} type="button" data-ativo={aba === id} aria-pressed={aba === id} onClick={() => setAba(id)}>{rotulo}</button>
                ))}
              </nav>
            )}
            <label className="k-marcar"><input type="checkbox" checked={soMeus} onChange={(e) => setSoMeus(e.target.checked)} />Só os meus</label>
          </div>
          {meusFora > 0 && <div className="k-aviso" data-tom="urgente" role="status">{meusFora === 1 ? 'Há 1 prazo atrasado ou para hoje de outra pessoa ou sem responsável.' : `Há ${meusFora} prazos atrasados ou para hoje de outras pessoas ou sem responsável.`}</div>}
          {!dados ? (falha ? null : <div className="k-inicio-corpo"><Blocos linhas={5} /></div>)
            : mostrados.length ? <ListaAfazeres itens={mostrados} hoje={hoje} curta concluindo={concluindo} onCumprir={(i) => void cumprir(i)} onAbrir={abrir} />
              : <Vazio icone={Check} titulo="Nada pendente">Sem prazo aberto nem tarefa.</Vazio>}
          {dados && (
            <button type="button" className="k-mais k-inicio-corpo" onClick={() => onIrPara(vePrazos ? 'prazos' : 'tarefas')}>
              {restantes > 0 ? `Ver tudo (mais ${restantes})` : 'Ver tudo'}
            </button>
          )}
        </section>

        <div className="k-inicio-lado">
          {vePrazos && (
            <section className="k-cartao k-inicio-bloco" aria-label="Prazos em dia">
              <h2>Prazos em dia</h2>
              {emDia === undefined ? <Blocos linhas={2} /> : emDia === 'falhou' ? <p className="k-suave">Não consegui carregar a medida.</p>
                : emDia.percentual === null ? <p className="k-suave">Sem prazo para medir ainda.</p> : (
                  <>
                    <div className="k-emdia">
                      <b>{emDia.percentual.toLocaleString('pt-BR')}%</b>
                      <span>Meta do escritório: {emDia.meta}%<br />{emDia.no_prazo} de {emDia.total} nos últimos {emDia.dias} dias</span>
                    </div>
                    <div className="k-emdia-barra" data-abaixo={emDia.abaixo_da_meta} role="img" aria-label={`${emDia.percentual}% em dia; meta ${emDia.meta}%`}>
                      <i style={{ width: `${Math.min(100, emDia.percentual)}%` }} /><em style={{ left: `${emDia.meta}%` }} />
                    </div>
                    {emDia.abaixo_da_meta && <p><Pilula tom="alerta">Abaixo da meta</Pilula></p>}
                    <p className="k-suave">O traço marcado é a meta. Conta só o cumprido até o vencimento.</p>
                    <details><summary>Como é contado</summary><p className="k-suave">{emDia.definicao}</p></details>
                  </>
                )}
            </section>
          )}

          {agenda !== undefined || cargoPode(sessao, 'agenda') ? (
            <section className="k-cartao k-inicio-bloco" aria-label="Hoje na agenda">
              <h2><button type="button" onClick={() => onIrPara('agenda')}>Hoje na agenda</button></h2>
              {agenda === undefined ? <Blocos linhas={2} /> : agenda === 'falhou' ? <p className="k-suave">Não consegui carregar a agenda.</p>
                : !compromissos?.length ? <p className="k-suave">Nada marcado para hoje.</p> : (
                  <ul className="k-agenda-hoje">
                    {compromissos.map((c) => (
                      <li key={c.id} data-proximo={c.id === proximo?.id} data-passou={Date.parse(c.inicio) <= agora}>
                        <time dateTime={c.inicio}>{hora(c.inicio)}</time>
                        <button type="button" onClick={() => onIrPara('agenda')}>
                          <b>{c.titulo || (c.tipo === 'audiencia' ? 'Audiência' : c.tipo === 'pericia' ? 'Perícia' : 'Atendimento')}</b>
                          <small>{[c.cliente_nome, c.id === proximo?.id ? faltam : ''].filter(Boolean).join(' · ')}</small>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
            </section>
          ) : null}
        </div>
      </div>

      {num?.semanas && (
        <section className="k-cartao k-inicio-bloco" aria-label="Concluídos por semana">
          <h2>Prazos e petições concluídos, por semana</h2>
          <GraficoSemanas semanas={num.semanas} />
        </section>
      )}

      {janelas}
      {cartao && <CartaoAberto cardId={cartao} sessao={sessao} onFechar={() => setCartao(null)} onMudou={() => void mudou()} />}
    </Pagina>
  );
}
