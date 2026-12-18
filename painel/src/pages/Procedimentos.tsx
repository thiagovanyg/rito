// Procedimentos: os quadros de trabalho do escritório, um por item no menu lateral da área.
// O quadro escolhido fica no endereço (?quadro=3#procedimentos), para voltar, recarregar e mandar o link.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Plus, SquareKanban, Workflow } from 'lucide-react';
import { equipeApi, type SessaoRito } from '../lib/api';
import { fluxosApi, type FluxoComFases, type Setor } from '../lib/api-fluxos';
import { Botao, Campo, Modal, Pagina, Submodulos, Topo, Vazio } from '../ui/kit';
import type { Opcao } from '../components/fluxos/CamposFormulario';
import { mensagem } from '../components/fluxos/Modais';
import { PaginaFluxo } from './Fluxo';
import { PaginaFluxoConfig, SETORES } from './FluxoConfig';
import '../components/fluxos/fluxos.css';

const quadroDoEndereco = () => Number(new URLSearchParams(window.location.search).get('quadro')) || 0;

export function PaginaProcedimentos({ sessao }: { sessao: SessaoRito }) {
  const [fluxos, setFluxos] = useState<FluxoComFases[] | null>(null);
  const [pessoas, setPessoas] = useState<Opcao[]>([]);
  const [atual, setAtual] = useState(quadroDoEndereco);
  const [configurando, setConfigurando] = useState(false);
  const [novo, setNovo] = useState(false);
  const [erro, setErro] = useState('');
  const podeConfigurar = sessao.permissoes.advogado;

  const carregar = useCallback(() => {
    fluxosApi.listar().then((r) => { setFluxos(r.fluxos); setErro(''); }).catch((e) => setErro(mensagem(e)));
  }, []);
  useEffect(carregar, [carregar]);
  useEffect(() => {
    // sem acesso à equipe: a própria pessoa continua podendo ser escolhida
    equipeApi.listar().then((r) => setPessoas(r.equipe.filter((m) => m.ativo).map((m) => ({ id: m.id, nome: m.nome }))))
      .catch(() => setPessoas([{ id: sessao.usuario.id, nome: sessao.usuario.nome }]));
  }, [sessao]);

  function escolher(id: number) {
    const url = new URL(window.location.href);
    url.searchParams.set('quadro', String(id));
    window.history.replaceState(null, '', url);
    setAtual(id);
    setConfigurando(false);
  }

  if (!fluxos) return <Pagina>{erro ? <p className="k-modal-erro">{erro}</p> : <p>Carregando…</p>}</Pagina>;
  const escolhido = fluxos.find((f) => f.id === atual) || fluxos[0];

  const corpo = !escolhido ? (
    <>
      <Topo titulo="Procedimentos" sub="Os quadros de trabalho do escritório" />
      <Vazio icone={Workflow} titulo="Nenhum quadro ainda">
        {podeConfigurar ? <Botao escuro icone={Plus} onClick={() => setNovo(true)}>Criar o primeiro quadro</Botao>
          : <p>Peça ao responsável pelo escritório para criar um quadro ou liberar o seu cargo.</p>}
      </Vazio>
    </>
  ) : configurando && podeConfigurar ? (
    <PaginaFluxoConfig key={escolhido.id} id={escolhido.id} pessoas={pessoas} onVoltar={() => setConfigurando(false)} onMudouQuadros={carregar} />
  ) : (
    <PaginaFluxo key={escolhido.id} id={escolhido.id} fluxos={fluxos} pessoas={pessoas} sessao={sessao}
      onConfigurar={() => setConfigurando(true)} onMudouQuadros={carregar} />
  );

  return (
    <Pagina>
      {fluxos.length === 0 ? <div>{corpo}</div> : (
        <Submodulos titulo="Procedimentos" icone={Workflow} atual={String(escolhido.id)} onTrocar={(id) => (id === 'novo' ? setNovo(true) : escolher(Number(id)))}
          itens={[
            ...fluxos.map((f) => ({ id: String(f.id), rotulo: f.ativo ? f.nome : `${f.nome} (desativado)`, icone: SquareKanban,
              qtd: f.fases.reduce((n, x) => n + (x.cartoes || 0), 0) })),
            ...(podeConfigurar ? [{ id: 'novo', rotulo: 'Novo quadro', icone: Plus, separar: true }] : []),
          ]}>
          {corpo}
        </Submodulos>
      )}
      {novo && <NovoQuadro onFechar={() => setNovo(false)} onCriado={(id) => { setNovo(false); carregar(); escolher(id); setConfigurando(true); }} />}
    </Pagina>
  );
}

function NovoQuadro({ onFechar, onCriado }: { onFechar: () => void; onCriado: (id: number) => void }) {
  const [nome, setNome] = useState('');
  const [setor, setSetor] = useState<Setor>('operacional');
  const [erro, setErro] = useState('');
  async function criar(e: FormEvent) {
    e.preventDefault();
    try { onCriado((await fluxosApi.criar({ nome, setor })).fluxo.id); } catch (x) { setErro(mensagem(x)); }
  }
  return (
    <Modal titulo="Novo quadro" sub="Depois de criar, cadastre as fases e os formulários." onFechar={onFechar}>
      <form className="k-form" onSubmit={criar}>
        <Campo rotulo="Nome"><input className="k-input" value={nome} required maxLength={80} autoFocus onChange={(e) => setNome(e.target.value)} /></Campo>
        <Campo rotulo="Setor"><select value={setor} onChange={(e) => setSetor(e.target.value as Setor)}>{SETORES.map(([v, r]) => <option key={v} value={v}>{r}</option>)}</select></Campo>
        {erro && <div className="k-modal-erro" role="alert">{erro}</div>}
        <div className="k-modal-rodape"><Botao onClick={onFechar}>Cancelar</Botao><Botao escuro type="submit">Criar</Botao></div>
      </form>
    </Modal>
  );
}
