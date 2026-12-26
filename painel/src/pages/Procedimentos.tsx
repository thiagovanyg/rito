// Quadros de trabalho do escritório: cada um é um item do menu, na seção do setor dele.
// O quadro escolhido fica no endereço (?quadro=3#procedimentos), para voltar, recarregar e mandar o link.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Columns3, Plus, Workflow } from 'lucide-react';
import { equipeApi, type SessaoRito } from '../lib/api';
import { fluxosApi, type FluxoComFases, type Setor } from '../lib/api-fluxos';
import { EVENTO_QUADRO, EVENTO_QUADROS_MUDOU, irParaQuadro, quadroDoEndereco } from '../lib/quadros';
import { Botao, Campo, Modal, Pagina, Topo, Vazio, Blocos } from '../ui/kit';
import { EsqueletoQuadro } from '../components/fluxos/EsqueletoQuadro';
import type { Opcao } from '../components/fluxos/CamposFormulario';
import { mensagem } from '../components/fluxos/Modais';
import { MenuSuspenso } from '../components/fluxos/MenuSuspenso';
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
  // escolha feita no menu lateral, na lista de Quadros e automações ou no voltar/avançar do navegador
  useEffect(() => {
    const atender = () => {
      if (sessionStorage.getItem('rito-novo-quadro')) { sessionStorage.removeItem('rito-novo-quadro'); setNovo(true); }
      const configurar = sessionStorage.getItem('rito-configurar-quadro') as AbaConfig | null;
      sessionStorage.removeItem('rito-configurar-quadro');
      setAtual(quadroDoEndereco());
      setConfigurando(configurar ? { aba: configurar } : null);
    };
    atender();
    window.addEventListener(EVENTO_QUADRO, atender);
    window.addEventListener('popstate', atender);
    return () => { window.removeEventListener(EVENTO_QUADRO, atender); window.removeEventListener('popstate', atender); };
  }, []);
  useEffect(() => {
    // sem acesso à equipe: a própria pessoa continua podendo ser escolhida
    equipeApi.listar().then((r) => setPessoas(r.equipe.filter((m) => m.ativo).map((m) => ({ id: m.id, nome: m.nome }))))
      .catch(() => setPessoas([{ id: sessao.usuario.id, nome: sessao.usuario.nome }]));
  }, [sessao]);

  if (!fluxos) return <Pagina>{erro ? <div className="k-modal-erro" role="alert">Os quadros não carregaram. {erro} <Botao onClick={carregar}>Tentar de novo</Botao></div> : <EsqueletoQuadro />}</Pagina>;
  const escolhido = fluxos.find((f) => f.id === atual) || fluxos[0];

  const corpo = !escolhido ? (
    <>
      <Topo titulo="Quadros" sub="Os quadros de trabalho do escritório" />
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
      {/* no computador os quadros ficam no menu da esquerda; no celular, também aqui, recolhidos num botão */}
      {escolhido && (
        <nav className="fx-nav fx-trocar md:hidden!" aria-label="Trocar de quadro">
          <MenuSuspenso rotulo="Trocar de quadro" icone={Columns3}>
            {(fechar) => fluxos.map((f) => (
              <button key={f.id} type="button" className="fx-opcao" data-ativo={f.id === escolhido.id} aria-current={f.id === escolhido.id ? 'page' : undefined}
                onClick={() => { fechar(); irParaQuadro(f.id); }}>{f.nome}</button>
            ))}
          </MenuSuspenso>
        </nav>
      )}
      <div>{corpo}</div>
      {novo && <NovoQuadro onFechar={() => setNovo(false)} onCriado={(id) => { setNovo(false); carregar(); irParaQuadro(id); setConfigurando({ aba: 'fases' }); }}
        onImportar={ehDono ? () => { setNovo(false); setImportando(true); } : undefined} />}
      {importando && <ImportarModelo onFechar={() => setImportando(false)} onImportado={carregar} />}
    </Pagina>
  );
}

/** abre um quadro (na configuração, se `aba` for dada) vindo de outra tela */
function abrirQuadro(id: number, aba?: AbaConfig) {
  if (aba) sessionStorage.setItem('rito-configurar-quadro', aba);
  irParaQuadro(id);
  window.dispatchEvent(new CustomEvent('rito:ir', { detail: 'procedimentos' }));
}

/** Administrativo › Quadros e automações: criar, configurar e saber em que seção do menu cada um aparece */
export function PaginaQuadros({ sessao }: { sessao: SessaoRito }) {
  const [fluxos, setFluxos] = useState<FluxoComFases[] | null>(null);
  const [erro, setErro] = useState('');
  const [novo, setNovo] = useState(false);
  const [importando, setImportando] = useState(false);
  const ehDono = sessao.usuario.papel === 'dono';
  const listar = useCallback(() => {
    fluxosApi.listar().then((r) => { setFluxos(r.fluxos); setErro(''); }).catch((e) => setErro(mensagem(e)));
  }, []);
  useEffect(listar, [listar]);
  const carregar = useCallback(() => { listar(); window.dispatchEvent(new Event(EVENTO_QUADROS_MUDOU)); }, [listar]);
  const secaoDoSetor = (setor: string) => (setor === 'juridico' ? 'Operacional' : SETORES.find(([v]) => v === setor)?.[1] ?? setor);
  return (
    <Pagina>
      <Topo titulo="Quadros e automações" sub="Cada quadro aparece no menu, na seção do setor dele. As fases, os formulários e as automações ficam em Configurar."
        acoes={<>
          {ehDono && <Botao onClick={() => setImportando(true)}>Importar modelo</Botao>}
          <Botao escuro icone={Plus} onClick={() => setNovo(true)}>Novo quadro</Botao>
        </>} />
      {erro && <div className="k-modal-erro" role="alert">{erro} <Botao onClick={listar}>Tentar de novo</Botao></div>}
      {!fluxos ? (!erro && <Blocos linhas={4} />) : fluxos.length === 0 ? <Vazio icone={Workflow} titulo="Nenhum quadro ainda" /> : (
        <ul className="space-y-2">
          {fluxos.map((f) => (
            <li key={f.id} className="sl-card flex flex-wrap items-center gap-3 p-4">
              <div className="min-w-0 flex-1">
                <b className="block truncate">{f.nome}</b>
                <span className="k-suave text-[13px]">Menu: {secaoDoSetor(f.setor)} · {f.fases.length} {f.fases.length === 1 ? 'fase' : 'fases'}{f.ativo ? '' : ' · desativado'}</span>
              </div>
              <Botao onClick={() => abrirQuadro(f.id)}>Abrir</Botao>
              <Botao onClick={() => abrirQuadro(f.id, 'geral')}>Configurar</Botao>
            </li>
          ))}
        </ul>
      )}
      {novo && <NovoQuadro onFechar={() => setNovo(false)} onCriado={(id) => { setNovo(false); carregar(); abrirQuadro(id, 'fases'); }}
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
