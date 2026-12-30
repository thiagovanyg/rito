import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { contem } from '../lib/busca';
import { createPortal } from 'react-dom';
import { Check, Copy, Plus, Shield, UserCheck, UserX, X } from 'lucide-react';
import { cargosApi, equipeApi, ErroApi, type Cargo, type MembroEquipe } from '../lib/api';
import { iniciais, tomAvatar } from '../lib/format';
import { avisar, confirmar } from '../ui/perguntas';

import { AvisoErro, Botao, Busca, Campo, Modal, Paginado, Blocos, Salvo, useSalvo } from '../ui/kit';
export function PaginaEquipe({ alvoAcoes, alvoMeio }: { alvoAcoes?: HTMLElement | null; alvoMeio?: HTMLElement | null } = {}) {
  const [busca, setBusca] = useState('');
  const campoBusca = <Busca valor={busca} onChange={setBusca} placeholder="Nome, e-mail, papel ou OAB" />;
  const acoes = (n: ReactNode) => (alvoAcoes ? createPortal(n, alvoAcoes) : <div className="flex justify-end gap-2">{n}</div>);
  const [equipe, setEquipe] = useState<MembroEquipe[]>([]);
  const [carregou, setCarregou] = useState(false);
  const [salvo, marcarSalvo] = useSalvo();
  const [erro, setErro] = useState<string | null>(null);
  const [modalNovo, setModalNovo] = useState(false);
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [papel, setPapel] = useState<'advogado' | 'assistente' | 'estagiario' | 'secretaria'>('advogado');
  const [oab, setOab] = useState('');
  const [erroModal, setErroModal] = useState<string | null>(null);
  const [salvando, setSalvando] = useState(false);
  const [criadoRecente, setCriadoRecente] = useState<{ nome: string; email: string; senha: string } | null>(null);
  const [copiado, setCopiado] = useState(false);

  const [cargos, setCargos] = useState<Cargo[]>([]);
  useEffect(() => { cargosApi.listar().then((r) => setCargos(r.cargos)).catch(() => setCargos([])); }, []);
  async function darCargo(m: MembroEquipe, valor: string) {
    setErro(null);
    try {
      await cargosApi.atribuir(m.id, valor ? Number(valor) : null);
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível mudar o cargo.');
    }
  }

  async function carregar() {
    setErro(null);
    try {
      const r = await equipeApi.listar();
      setEquipe(r.equipe);
      setCarregou(true);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar a equipe.');
    }
  }

  useEffect(() => {
    void carregar();
  }, []);

  async function adicionarMembro(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    setErroModal(null);
    setErro(null);
    try {
      const res = await equipeApi.criar({
        nome,
        email,
        papel,
        oab: oab.trim() || undefined,
      });
      setCriadoRecente({ nome: res.usuario.nome, email: res.usuario.email, senha: res.senha_provisoria });
      setCopiado(false);
      setModalNovo(false);
      setNome('');
      setEmail('');
      setOab('');
      await carregar();
    } catch (err) {
      setErroModal(err instanceof ErroApi ? err.message : 'Erro ao adicionar integrante.');
    } finally {
      setSalvando(false);
    }
  }

  async function alternarAtivo(m: MembroEquipe) {
    if (m.ativo && !await confirmar({ titulo: `Desativar o acesso de ${m.nome}?`, texto: 'A pessoa não entra mais no Rito. Se ela usa um número pessoal de WhatsApp aqui, ele é desligado e as conversas dele vão para a lixeira dela, onde ninguém mais vê, e são apagadas em 30 dias. As que viraram cartão deixam o histórico no cartão. Se o acesso for reativado antes, ela mesma pode restaurar. O celular não é tocado.', botao: 'Desativar', cancelar: 'Cancelar' })) return;
    try {
      const r = await equipeApi.atualizar(m.id, { ativo: !m.ativo });
      await carregar();
      const n = r.numero_pessoal?.com_historico;
      const avisos = [
        r.numero_pessoal?.aparelho_encerrado === false ? 'O WhatsApp não confirmou a saída. Peça para a pessoa abrir Aparelhos conectados, no celular, e remover o Rito.' : null,
        n ? `${n === 1 ? 'Uma conversa' : `${n} conversas`} do número pessoal ${n === 1 ? 'tem' : 'têm'} cartão: o histórico está sendo guardado no cartão, em segundo plano, antes de ${n === 1 ? 'ela ir' : 'elas irem'} para a lixeira.` : null,
      ].filter(Boolean);
      if (avisos.length) await avisar({ titulo: 'Acesso desativado', texto: avisos.join('\n\n') });
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao atualizar acesso.');
    }
  }

  async function alternarTarefas(m: MembroEquipe) {
    setErro(null);
    try {
      await equipeApi.atualizar(m.id, { ver_tarefas_equipe: !m.ver_tarefas_equipe });
      marcarSalvo(`tarefas-${m.id}`, !m.ver_tarefas_equipe);
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao mudar quem vê as tarefas da equipe.');
    }
  }

  async function alternarEscopo(m: MembroEquipe) {
    try {
      await equipeApi.atualizar(m.id, {
        acesso_processos: m.acesso_processos === 'todos' ? 'selecionados' : 'todos',
      });
      await carregar();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao alterar permissão de processos.');
    }
  }

  return (
    <div className="space-y-5">
      {alvoMeio ? createPortal(campoBusca, alvoMeio) : <div className="k-barra">{campoBusca}</div>}
      {acoes(
        <Botao escuro icone={Plus} onClick={() => { setErroModal(null); setModalNovo(true); }}>Adicionar integrante</Botao>,
      )}

      {erro && <AvisoErro texto={erro} />}

      {criadoRecente && (
        <div className="k-cartao k-senha-nova">
          <div className="k-pessoa-topo">
            <strong>Conta criada para {criadoRecente.nome}: copie a senha provisória agora (ela não aparece de novo)</strong>
            <button type="button" className="k-pessoa-icone" aria-label="Fechar" onClick={() => setCriadoRecente(null)}><X className="w-4 h-4" /></button>
          </div>
          <div className="k-pessoa-acoes">
            <span className="k-senha-texto">{criadoRecente.email} · <strong>{criadoRecente.senha}</strong></span>
            <Botao escuro icone={copiado ? Check : Copy} onClick={() => {
              void navigator.clipboard.writeText(`Acesso Rito\nE-mail: ${criadoRecente.email}\nSenha provisória: ${criadoRecente.senha}`);
              setCopiado(true);
            }}>{copiado ? 'Copiado!' : 'Copiar acesso'}</Botao>
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {!carregou && !erro && [1, 2, 3].map((n) => <div key={n} className="k-cartao"><Blocos linhas={3} /></div>)}
        <Paginado itens={equipe.filter((m) => contem(busca, `${m.nome} ${m.email} ${m.papel_rotulo} ${m.oab ?? ''}`))} rotulo="pessoas" reiniciarCom={busca}>{(visEquipe) => visEquipe.map((m) => (
          <section key={m.id} className={`k-cartao k-pessoa ${m.ativo ? '' : 'k-pessoa-inativa'}`}>
            <div className="k-pessoa-quem">
              <span className={`k-pessoa-avatar ${tomAvatar(m.nome)}`}>{iniciais(m.nome)}</span>
              <div>
                <strong>{m.nome}{m.ativo ? '' : ' (desativada)'}</strong>
                <small>{m.email}</small>
                <div className="k-pessoa-etiquetas">
                  {m.cargo_nome
                    ? <span className="k-cargo-pilula" style={{ ['--cor' as string]: m.cargo_cor || 'var(--rito-apoio)' }}>{m.cargo_nome}</span>
                    : <span>{m.papel_rotulo}</span>}
                  {m.oab && <span>OAB {m.oab}</span>}
                </div>
              </div>
            </div>

            {m.papel !== 'dono' && (
              <label className="k-cargo-escolha">
                <span>Cargo</span>
                <select aria-label={`Cargo de ${m.nome}`} className="k-select k-select-mini" value={m.cargo_id ?? ''} onChange={(e) => void darCargo(m, e.target.value)}>
                  <option value="">Sem cargo (vale o papel)</option>
                  {cargos.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
                </select>
              </label>
            )}

            {m.papel === 'dono' ? <p className="k-pessoa-tarefas">Vê as tarefas de toda a equipe</p> : (
              <label className="k-pessoa-tarefas">
                <input type="checkbox" checked={m.ver_tarefas_equipe} onChange={() => void alternarTarefas(m)} />
                <span>Vê e altera as tarefas da equipe<small>Desmarcado: só as próprias e as sem responsável</small></span>
                <Salvo estado={salvo(`tarefas-${m.id}`)} />
              </label>
            )}

            <div className="k-pessoa-rodape">
              <span>
                <Shield className="w-4 h-4" />
                {m.papel === 'secretaria' ? 'Sem conteúdo jurídico' : m.acesso_processos === 'todos' ? 'Vê todos os processos' : 'Só processos selecionados'}
              </span>
              {m.papel !== 'dono' && (
                <div className="k-pessoa-acoes">
                  {(m.papel === 'advogado' || m.papel === 'assistente' || m.papel === 'estagiario') && (
                    <Botao onClick={() => void alternarEscopo(m)}>{m.acesso_processos === 'todos' ? 'Restringir' : 'Liberar todos'}</Botao>
                  )}
                  <button type="button" className="k-pessoa-icone" onClick={() => void alternarAtivo(m)}
                    title={m.ativo ? 'Desativar conta' : 'Reativar conta'} aria-label={`${m.ativo ? 'Desativar' : 'Reativar'} a conta de ${m.nome}`}>
                    {m.ativo ? <UserX className="w-4 h-4" /> : <UserCheck className="w-4 h-4" />}
                  </button>
                </div>
              )}
            </div>
          </section>
        ))}</Paginado>
      </div>

      {modalNovo && (
        <Modal titulo="Novo integrante da equipe" onFechar={() => setModalNovo(false)} largura={480}>
          <form onSubmit={adicionarMembro} className="k-form">
            {erroModal && <AvisoErro texto={erroModal} />}
            <Campo rotulo="Nome"><input className="k-input" required value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Nome completo" /></Campo>
            <Campo rotulo="E-mail"><input className="k-input" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="pessoa@escritorio.test" /></Campo>
            <Campo rotulo="Papel">
              <select value={papel} onChange={(e) => setPapel(e.target.value as 'advogado' | 'assistente' | 'estagiario' | 'secretaria')}>
                <option value="advogado">Advogado(a)</option>
                <option value="assistente">Assistente jurídico</option>
                <option value="estagiario">Estagiário(a)</option>
                <option value="secretaria">Secretaria</option>
              </select>
            </Campo>
            <Campo rotulo="OAB (opcional)"><input className="k-input" value={oab} onChange={(e) => setOab(e.target.value)} placeholder="000000/UF" /></Campo>
            <div className="k-modal-rodape">
              <Botao onClick={() => setModalNovo(false)}>Cancelar</Botao>
              <Botao escuro type="submit" disabled={salvando}>{salvando ? 'Criando...' : 'Criar acesso'}</Botao>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
