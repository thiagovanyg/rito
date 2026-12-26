// PRAZOS — prazos fatais, tarefas e cartões com prazo num lugar só, em Lista, Quadro (colunas por vencimento) ou
// Calendário. "prazo" é só o fatal; a tarefa tem vencimento.
// Regra: o que não carregou aparece como falha, nunca como lista vazia ("Nada pendente"); e nenhum filtro esconde prazo
// atrasado ou de hoje sem avisar.
import { useEffect, useState } from 'react';
import { contem } from '../lib/busca';
import { AlertTriangle, Check, Lock } from 'lucide-react';
import type { SessaoRito } from '../lib/api';
import { afazeresApi, type NumerosDoDia } from '../lib/api-afazeres';
import { colunaDe, contar, detalheDe, ehFatal, ordenar, ORDENS, type Afazer, type Ordem } from '../lib/afazeres';
import { diaLocal } from '../lib/format';
import { useVer } from '../lib/endereco';
import { recorteDosPrazos } from '../lib/recorte-prazos';
import { Avatar, Busca, Chips, FalhaAoCarregar, Pagina, Pilula, Recorte, Topo, Vazio } from '../ui/kit';
import { abrirAfazer, ir, podeReabrir, useAcoes, useAfazeres } from '../components/afazeres/Comum';
import { ListaAfazeres } from '../components/afazeres/Lista';
import { QuadroAfazeres } from '../components/afazeres/Quadro';
import { Blocos } from '../components/afazeres/Blocos';
import { PaginaPrazos } from './Prazos';
import { TrocaSuave } from '../ui/troca';

type Vista = 'lista' | 'quadro' | 'calendario';
type Tipo = 'tudo' | 'prazos' | 'tarefas' | 'cartoes';
/** quem: id do responsável, 0 = sem responsável, null = todos */
interface Escolhas { vista: Vista; tipo: Tipo; ordem: Ordem; quem: number | null }

const PADRAO: Escolhas = { vista: 'lista', tipo: 'tudo', ordem: 'proximo', quem: null };
const chaveDe = (usuario: number) => `rito.prazos.${usuario}`;

/** as escolhas ficam no navegador de cada pessoa */
function lerEscolhas(usuario: number): Escolhas {
  try { return { ...PADRAO, ...JSON.parse(localStorage.getItem(chaveDe(usuario)) || '{}') as Partial<Escolhas> }; }
  catch { return PADRAO; }
}

const doTipo: Record<Tipo, (i: Afazer) => boolean> = {
  tudo: () => true, prazos: ehFatal, tarefas: (i) => i.tipo === 'tarefa', cartoes: (i) => i.tipo === 'cartao',
};
const daPessoa = (quem: number | null) => (i: Afazer) => quem === null || (i.responsavel?.id ?? 0) === quem;

export function PaginaPraFazer({ sessao, onAtualizarResumo }: { sessao: SessaoRito; onAtualizarResumo?: () => void }) {
  if (!sessao.permissoes.juridico) {
    return (
      <Pagina>
        <Topo titulo="Prazos" />
        <div className="k-tabela-caixa">
          <Vazio icone={Lock} titulo="Seu acesso não inclui prazos">Prazos são vistos pela equipe jurídica. As suas tarefas estão na aba Tarefas.</Vazio>
        </div>
      </Pagina>
    );
  }
  return <Prazos sessao={sessao} onAtualizarResumo={onAtualizarResumo} />;
}

function Prazos({ sessao, onAtualizarResumo }: { sessao: SessaoRito; onAtualizarResumo?: () => void }) {
  const [guardadas, setGuardadas] = useState(() => lerEscolhas(sessao.usuario.id));
  // vindo de um número dos Dashboards, o recorte vale só agora: as escolhas guardadas da pessoa não mudam
  const [ver, tirarRecorte] = useVer();
  const recorte = recorteDosPrazos(ver, sessao.usuario.id);
  const [doRecorte, setDoRecorte] = useState<Partial<Escolhas>>({});
  useEffect(() => setDoRecorte({}), [ver]);
  const escolhas: Escolhas = recorte ? { ...guardadas, vista: 'lista', tipo: 'prazos', quem: recorte.quem, ...doRecorte } : guardadas;
  const [busca, setBusca] = useState('');
  const [antigos, setAntigos] = useState(false);
  const [numeros, setNumeros] = useState<NumerosDoDia | 'falhou' | null>(null);
  const { dados, falha, carregar, mudou } = useAfazeres(onAtualizarResumo);
  const { cumprir, reabrir, concluindo, erro, janelas } = useAcoes(mudou);
  const escolher = (e: Partial<Escolhas>) => (recorte ? setDoRecorte((a) => ({ ...a, ...e })) : setGuardadas((a) => ({ ...a, ...e })));

  useEffect(() => {
    try { localStorage.setItem(chaveDe(sessao.usuario.id), JSON.stringify(guardadas)); } catch { /* sem armazenamento: vale só agora */ }
  }, [guardadas, sessao.usuario.id]);
  useEffect(() => { afazeresApi.numeros().then(setNumeros).catch(() => setNumeros('falhou')); }, [dados]);

  const { vista, tipo, ordem, quem } = escolhas;
  const hoje = dados?.hoje || '';
  const todos = dados?.itens || [];
  const termo = busca.trim();
  const achou = (i: Afazer) => contem(termo, `${i.titulo} ${detalheDe(i)} ${i.responsavel?.nome || ''}`);
  const passa = (i: Afazer) => doTipo[tipo](i) && daPessoa(quem)(i) && achou(i) && (!recorte || recorte.passa(i, hoje));
  const filtrados = ordenar(todos.filter(passa), ordem, hoje);
  const naLista = filtrados.filter((i) => !i.feito || antigos || recorte?.feitos || diaLocal(i.feito_em) === hoje);
  const feitosAntigos = filtrados.filter((i) => i.feito && diaLocal(i.feito_em) !== hoje).length;
  const n = contar(todos, hoje);

  // o filtro (ou a busca) não pode deixar um prazo atrasado ou de hoje fora de vista sem avisar
  const urgente = (i: Afazer) => !i.feito && ehFatal(i) && ['atrasado', 'hoje'].includes(colunaDe(i, hoje));
  const escondidos = todos.filter(urgente).length - filtrados.filter(urgente).length;

  // faixa de pessoas: conta o que está aberto no tipo escolhido
  const abertos = todos.filter((i) => !i.feito && doTipo[tipo](i));
  const pessoas = new Map<number, { nome: string; total: number; urgentes: number }>();
  for (const i of abertos) {
    const id = i.responsavel?.id ?? 0;
    const p = pessoas.get(id) || { nome: i.responsavel?.nome || 'Sem responsável', total: 0, urgentes: 0 };
    p.total += 1;
    if (['atrasado', 'hoje'].includes(colunaDe(i, hoje))) p.urgentes += 1;
    pessoas.set(id, p);
  }
  // a pessoa escolhida continua na faixa mesmo sem nada aberto, para dar para desmarcar
  if (quem !== null && dados && !pessoas.has(quem)) {
    pessoas.set(quem, { nome: todos.find((i) => i.responsavel?.id === quem)?.responsavel?.nome || (quem === 0 ? 'Sem responsável' : 'Pessoa escolhida'), total: 0, urgentes: 0 });
  }
  const ordemDasPessoas = [...pessoas].sort(([a, x], [b, y]) => Number(a === 0) - Number(b === 0) || x.nome.localeCompare(y.nome, 'pt-BR'));
  const urgentesNoTotal = abertos.filter((i) => ['atrasado', 'hoje'].includes(colunaDe(i, hoje))).length;

  const num = numeros && numeros !== 'falhou' ? numeros : null;
  const semCartao = num?.novidades.publicacoes_sem_cartao || 0;
  const aProtocolar = num?.a_protocolar || 0;

  return (
    <Pagina>
      <Topo
        titulo="Prazos"
        lado={dados && (n.prazosAtrasados > 0 || n.prazosHoje > 0) ? (
          <>
            {n.prazosAtrasados > 0 && <Pilula tom="urgente">{n.prazosAtrasados === 1 ? '1 prazo atrasado' : `${n.prazosAtrasados} prazos atrasados`}</Pilula>}
            {n.prazosHoje > 0 && <Pilula tom="urgente">{n.prazosHoje === 1 ? '1 prazo para hoje' : `${n.prazosHoje} prazos para hoje`}</Pilula>}
          </>
        ) : undefined}
        acoes={
          <nav className="k-abas" aria-label="Como ver">
            {([['lista', 'Lista'], ['quadro', 'Quadro'], ['calendario', 'Calendário']] as const).map(([id, rotulo]) => (
              <button key={id} type="button" data-ativo={vista === id} aria-pressed={vista === id} onClick={() => escolher({ vista: id })}>{rotulo}</button>
            ))}
          </nav>
        }
      />

      {erro && <div className="k-aviso" data-tom="urgente" role="alert"><AlertTriangle className="w-4 h-4 shrink-0" />{erro}</div>}
      {falha && <FalhaAoCarregar oQue="os prazos e as tarefas" motivo={falha.motivo} onTentar={() => void carregar()} />}
      {numeros === 'falhou' && <div className="k-aviso" data-tom="alerta">Não consegui conferir se há publicações novas ou petições a protocolar.</div>}
      {(semCartao > 0 || aProtocolar > 0) && (
        <div className="k-faixa-aviso">
          {semCartao > 0 && (
            <button type="button" onClick={() => ir('intimacoes')}>
              <b>{semCartao}</b> {semCartao === 1 ? 'publicação nova sem cartão' : 'publicações novas sem cartão'} <span>Abrir Publicações</span>
            </button>
          )}
          {aProtocolar > 0 && (
            <button type="button" onClick={() => ir('peticoes')}>
              <b>{aProtocolar}</b> {aProtocolar === 1 ? 'petição a protocolar' : 'petições a protocolar'} <span>Abrir Petições</span>
            </button>
          )}
        </div>
      )}

      {!dados ? (falha ? null : <Blocos linhas={6} />) : (
        <>
          <div className="k-filtros-prazos">
            <Busca valor={busca} onChange={setBusca} placeholder="Processo, cliente ou assunto" />
            <Chips valor={tipo} onChange={(v) => escolher({ tipo: v })} opcoes={[
              { id: 'tudo', rotulo: 'Tudo' }, { id: 'prazos', rotulo: 'Prazos' }, { id: 'tarefas', rotulo: 'Tarefas' }, { id: 'cartoes', rotulo: 'Cartões' },
            ]} />
            <label className="k-ordenar">
              <span>Ordenar</span>
              <select value={ordem} onChange={(e) => escolher({ ordem: e.target.value as Ordem })}>
                {ORDENS.map((o) => <option key={o.id} value={o.id}>{o.rotulo}</option>)}
              </select>
            </label>
          </div>

          <div className="k-pessoas-faixa" role="group" aria-label="De quem">
            <button type="button" data-ativo={quem === null} aria-pressed={quem === null} onClick={() => escolher({ quem: null })}>
              Todos <span>{abertos.length}</span>{urgentesNoTotal > 0 && <em aria-label={`${urgentesNoTotal} atrasados ou para hoje`}>{urgentesNoTotal}</em>}
            </button>
            {ordemDasPessoas.map(([id, p]) => (
              <button key={id} type="button" data-ativo={quem === id} aria-pressed={quem === id} onClick={() => escolher({ quem: quem === id ? null : id })}>
                {id !== 0 && <Avatar nome={p.nome} tamanho={28} />}{p.nome} <span>{p.total}</span>{p.urgentes > 0 && <em aria-label={`${p.urgentes} atrasados ou para hoje`}>{p.urgentes}</em>}
              </button>
            ))}
          </div>

          {recorte && <Recorte titulo={`Mostrando só os prazos ${recorte.titulo}`} onTirar={tirarRecorte} />}
          {escondidos > 0 && (
            <div className="k-aviso" data-tom="urgente" role="status">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{escondidos === 1 ? 'Há 1 prazo atrasado ou para hoje fora deste filtro.' : `Há ${escondidos} prazos atrasados ou para hoje fora deste filtro.`}</span>
              <button type="button" className="k-falha-botao" onClick={() => { setBusca(''); tirarRecorte(); setGuardadas((a) => ({ ...a, tipo: 'tudo', quem: null })); }}>Ver tudo</button>
            </div>
          )}

          <TrocaSuave chave={vista}>
            {vista === 'calendario' ? (
              <PaginaPrazos sessao={sessao} itens={filtrados} filtro={passa} hoje={hoje} concluindo={concluindo}
                onCumprir={(i) => void cumprir(i)} onReabrir={reabrir} onAbrir={abrirAfazer} onMudou={mudou} onVerLista={() => escolher({ vista: 'lista' })} />
            ) : vista === 'quadro' ? (
              <QuadroAfazeres itens={filtrados} hoje={hoje} concluindo={concluindo} onCumprir={(i) => void cumprir(i)} onAbrir={abrirAfazer} />
            ) : (
              <>
                <div className="k-tabela-caixa">
                  {naLista.length > 0
                    ? <ListaAfazeres itens={naLista} hoje={hoje} concluindo={concluindo} onCumprir={(i) => void cumprir(i)} onAbrir={abrirAfazer}
                        onReabrir={(i) => void reabrir(i)} podeReabrir={podeReabrir(sessao)} />
                    : todos.length > 0
                      ? <Vazio titulo="Nada com este filtro">Troque o tipo, a pessoa ou a busca.</Vazio>
                      : <Vazio icone={Check} titulo="Nada pendente">Sem prazo aberto nem tarefa.</Vazio>}
                </div>
                {!recorte?.feitos && (feitosAntigos > 0 || antigos) && (
                  <button type="button" className="k-mais" onClick={() => setAntigos((v) => !v)}>
                    {antigos ? 'Esconder os feitos antes de hoje' : `Mostrar os feitos nos últimos 30 dias (${feitosAntigos})`}
                  </button>
                )}
              </>
            )}
          </TrocaSuave>
        </>
      )}

      {janelas}
    </Pagina>
  );
}
