// Procedimentos: os quadros de trabalho do escritório, um por item no menu lateral da área.
// O quadro escolhido fica no endereço (?quadro=3#procedimentos), para voltar, recarregar e mandar o link.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Plus, Workflow } from 'lucide-react';
import { equipeApi, type SessaoRito } from '../lib/api';
import { fluxosApi, type FluxoComFases, type Setor } from '../lib/api-fluxos';
import { EVENTO_QUADRO, EVENTO_QUADROS_MUDOU, irParaQuadro, quadroDoEndereco } from '../lib/quadros';
import { Botao, Campo, Chips, Modal, Pagina, Topo, Vazio } from '../ui/kit';
import type { Opcao } from '../components/fluxos/CamposFormulario';
import { mensagem } from '../components/fluxos/Modais';
import { ImportarModelo } from '../components/fluxos/ImportarModelo';
import { PaginaFluxo } from './Fluxo';
import { PaginaFluxoConfig, SETORES, type AbaConfig } from './FluxoConfig';
import '../components/fluxos/fluxos.css';

export function PaginaProcedimentos({ sessao }: { sessao: SessaoRito }) {
  const [fluxos, setFluxos] = useState<FluxoComFases[] | null>(null);
  const [pessoas, setPessoas] = useState<Opcao[]>([]);
  const [atual, setAtual] = useState(quadroDoEndereco);
  /** aba (e fase) em que a configuração abre; null = vendo o quadro */
  const [configurando, setConfigurando] = useState<{ aba: AbaConfig; fase?: number } | null>(null);
  const [novo, setNovo] = useState(false);
  const [erro, setErro] = useState('');
  const podeConfigurar = sessao.permissoes.advogado;
  const ehDono = sessao.usuario.papel === 'dono';
  const [importando, setImportando] = useState(false);

  const listar = useCallback(() => {
    fluxosApi.listar().then((r) => { setFluxos(r.fluxos); setErro(''); }).catch((e) => setErro(mensagem(e)));
  }, []);
  useEffect(listar, [listar]);
  // depois de mudar algo, a lista daqui e a do menu lateral se atualizam
  const carregar = useCallback(() => { listar(); window.dispatchEvent(new Event(EVENTO_QUADROS_MUDOU)); }, [listar]);
  // escolha feita no menu lateral
  useEffect(() => {
    const atender = () => {
      if (sessionStorage.getItem('rito-novo-quadro')) { sessionStorage.removeItem('rito-novo-quadro'); setNovo(true); }
      setAtual(quadroDoEndereco());
      setConfigurando(null);
    };
    atender();
    window.addEventListener(EVENTO_QUADRO, atender);
    return () => window.removeEventListener(EVENTO_QUADRO, atender);
  }, []);
  useEffect(() => {
    // sem acesso à equipe: a própria pessoa continua podendo ser escolhida
    equipeApi.listar().then((r) => setPessoas(r.equipe.filter((m) => m.ativo).map((m) => ({ id: m.id, nome: m.nome }))))
      .catch(() => setPessoas([{ id: sessao.usuario.id, nome: sessao.usuario.nome }]));
  }, [sessao]);

  if (!fluxos) return <Pagina>{erro ? <p className="k-modal-erro">{erro}</p> : <p>Carregando…</p>}</Pagina>;
  const escolhido = fluxos.find((f) => f.id === atual) || fluxos[0];

  const corpo = !escolhido ? (
    <>
      <Topo titulo="Procedimentos" sub="Os quadros de trabalho do escritório" />
      <Vazio icone={Workflow} titulo="Nenhum quadro ainda">
        {podeConfigurar ? <Botao escuro icone={Plus} onClick={() => setNovo(true)}>Criar o primeiro quadro</Botao>
          : <p>Peça ao responsável pelo escritório para criar um quadro ou liberar o seu cargo.</p>}
        {ehDono && <Botao onClick={() => setImportando(true)}>Importar modelo</Botao>}
      </Vazio>
    </>
  ) : configurando && podeConfigurar ? (
    <PaginaFluxoConfig key={escolhido.id} id={escolhido.id} pessoas={pessoas} abaInicial={configurando.aba} faseInicial={configurando.fase} onVoltar={() => setConfigurando(null)} onMudouQuadros={carregar} />
  ) : (
    <PaginaFluxo key={escolhido.id} id={escolhido.id} fluxos={fluxos} pessoas={pessoas} sessao={sessao}
      onConfigurar={(aba = 'geral', fase) => setConfigurando({ aba, fase })} onMudouQuadros={carregar} />
  );

  return (
    <Pagina>
      {/* no computador os quadros ficam no menu da esquerda; no celular, aqui */}
      {escolhido && (
        <div className="md:hidden" style={{ marginBottom: 12 }}>
          <Chips valor={String(escolhido.id)} onChange={(id) => irParaQuadro(Number(id))}
            opcoes={fluxos.map((f) => ({ id: String(f.id), rotulo: f.nome }))} />
        </div>
      )}
      <div>{corpo}</div>
      {novo && <NovoQuadro onFechar={() => setNovo(false)} onCriado={(id) => { setNovo(false); carregar(); irParaQuadro(id); setConfigurando({ aba: 'fases' }); }}
        onImportar={ehDono ? () => { setNovo(false); setImportando(true); } : undefined} />}
      {importando && <ImportarModelo onFechar={() => setImportando(false)} onImportado={carregar} />}
    </Pagina>
  );
}

function NovoQuadro({ onFechar, onCriado, onImportar }: { onFechar: () => void; onCriado: (id: number) => void; onImportar?: () => void }) {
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
        <div className="k-modal-rodape">{onImportar && <Botao onClick={onImportar}>Importar modelo de arquivo</Botao>}<Botao onClick={onFechar}>Cancelar</Botao><Botao escuro type="submit">Criar</Botao></div>
      </form>
    </Modal>
  );
}
