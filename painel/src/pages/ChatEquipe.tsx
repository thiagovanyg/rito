// Chat da equipe: o escritório conversando sem WhatsApp (modelo do Zapflow, ChatInterno).
// Salas: o escritório todo, cada equipe da pessoa e conversa a dois. O texto fica cifrado no servidor
// (api/src/chat-interno.js); conversa a dois, só os dois leem.
import { useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { contem } from '../lib/busca';
import { Building2, Send, Trash2, UsersRound, ArrowLeft } from 'lucide-react';
import { useCelular } from '../lib/celular';
import { usePorConversa } from '../lib/porConversa';
import { abrirItem, fecharItem, useTextoDoItem } from '../lib/endereco';
import { chatApi, ErroApi, type MensagemChat, type SalaChat, type SessaoRito } from '../lib/api';
import { Avatar, Busca, Pagina, Topo, Vazio, Blocos } from '../ui/kit';
import { diaLocal, fusoDoEscritorio, horaLocal } from '../lib/format';

const hora = (iso: string) => horaLocal(iso);
const dia = (iso: string) => {
  if (diaLocal(iso) === diaLocal(new Date().toISOString())) return 'Hoje';
  if (diaLocal(iso) === diaLocal(new Date(Date.now() - 864e5).toISOString())) return 'Ontem';
  return new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: 'short', timeZone: fusoDoEscritorio() });
};

export function PaginaChatEquipe({ sessao, onLidas }: { sessao: SessaoRito; onLidas?: () => void }) {
  const [salas, setSalas] = useState<SalaChat[]>([]);
  const [salaEscolhida, setSala] = useState<string>('escritorio');
  // no celular, lista e conversa aparecem uma de cada vez; sem escolher, nenhuma sala abre (abrir marca como lida)
  const celular = useCelular();
  const noEndereco = useTextoDoItem('conversa');
  const sala = celular ? noEndereco : salaEscolhida;
  const abrirSala = (s: string) => (celular ? abrirItem('conversa', s) : setSala(s));
  const [msgs, setMsgs] = useState<MensagemChat[]>([]);
  // o que ainda não saiu fica preso à sala em que foi escrito (lib/porConversa.ts)
  const [textoMsg, setTextoMsg] = usePorConversa(sala, '');
  const salaAberta = useRef(sala);
  salaAberta.current = sala;
  /** a sala cujas mensagens já chegaram: antes disso, lista vazia não quer dizer "nenhuma mensagem" */
  const [veio, setVeio] = useState('');
  const [busca, setBusca] = useState('');
  const [erro, setErro] = useState<string | null>(null);
  const [enviando, setEnviando] = useState(false);
  const fim = useRef<HTMLDivElement>(null);

  async function carregarSalas() {
    try { setSalas((await chatApi.salas()).salas); } catch { /* volta no próximo ciclo */ }
  }
  async function carregarMsgs(s = sala) {
    if (!s) return;
    try {
      const r = await chatApi.mensagens(s);
      if (salaAberta.current !== s) return; // chegou atrasada: a pessoa já está em outra sala
      setVeio(s);
      setMsgs((antes) => (antes.length === r.mensagens.length && antes.at(-1)?.id === r.mensagens.at(-1)?.id && antes.at(-1)?.apagada === r.mensagens.at(-1)?.apagada ? antes : r.mensagens));
      onLidas?.();
    } catch (e) {
      if (salaAberta.current !== s) return;
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível abrir a conversa.');
    }
  }
  useEffect(() => { void carregarSalas(); }, []);
  useEffect(() => {
    setMsgs([]);
    setErro(null);
    void carregarMsgs(sala).then(carregarSalas);
    const t = window.setInterval(() => { void carregarMsgs(sala); void carregarSalas(); }, 5000);
    return () => window.clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sala]);
  useEffect(() => { fim.current?.scrollIntoView({ block: 'end' }); }, [msgs.length]);

  async function enviar(e: FormEvent) {
    e.preventDefault();
    const t = textoMsg.trim();
    if (!t || enviando || !sala) return;
    setEnviando(true);
    setErro(null);
    try {
      const r = await chatApi.enviar(sala, t);
      // trocou de sala enquanto enviava: a mensagem não entra na conversa errada
      if (salaAberta.current === sala) setMsgs((m) => [...m, r.mensagem]);
      setTextoMsg('');
      void carregarSalas();
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Não foi possível enviar.');
    } finally {
      setEnviando(false);
    }
  }
  async function apagar(m: MensagemChat) {
    try { await chatApi.apagar(m.id); await carregarMsgs(); } catch (err) { setErro(err instanceof ErroApi ? err.message : 'Não foi possível apagar.'); }
  }

  const atual = salas.find((s) => s.sala === sala);
  const filtro = busca.trim();
  const visiveis = (tipo: SalaChat['tipo'][]) => salas.filter((s) => tipo.includes(s.tipo) && (!filtro || contem(filtro, s.nome)));
  const blocos = useMemo(() => {
    const out: Array<{ dia: string; itens: MensagemChat[] }> = [];
    for (const m of msgs) {
      const d = dia(m.criado_em);
      if (out.at(-1)?.dia !== d) out.push({ dia: d, itens: [] });
      out.at(-1)!.itens.push(m);
    }
    return out;
  }, [msgs]);

  const itemSala = (s: SalaChat) => (
    <button key={s.sala} type="button" className="k-sala" data-ativo={s.sala === sala} onClick={() => abrirSala(s.sala)}>
      {s.tipo === 'pessoa' ? <Avatar nome={s.nome} tamanho={34} /> : (
        <span className="k-sala-icone" data-tipo={s.tipo}>
          {s.tipo === 'escritorio' ? <Building2 className="w-4 h-4" /> : <UsersRound className="w-4 h-4" />}
        </span>
      )}
      <span className="k-sala-txt">
        <b>{s.nome}</b>
        <small>{s.ultima ? `${s.ultima.minha ? 'Você' : s.ultima.autor_nome.split(' ')[0]}: ${s.ultima.apagada ? 'mensagem apagada' : s.ultima.texto}` : s.tipo === 'pessoa' ? 'Conversa a dois' : 'Sem mensagens'}</small>
      </span>
      {s.nao_lidas > 0 && <span className="k-sala-n">{s.nao_lidas}</span>}
    </button>
  );

  return (
    <Pagina>
      <Topo titulo="Chat interno" />
      <section className="k-grupo k-pasta k-chat" data-vendo={sala !== null}>
        <aside className="k-chat-salas">
          <Busca valor={busca} onChange={setBusca} placeholder="Pessoa ou equipe" />
          <div className="k-chat-lista">
            {visiveis(['escritorio', 'equipe']).length > 0 && <div className="k-chat-secao">Salas</div>}
            {visiveis(['escritorio', 'equipe']).map(itemSala)}
            {visiveis(['pessoa']).length > 0 && <div className="k-chat-secao">Pessoas</div>}
            {visiveis(['pessoa']).map(itemSala)}
          </div>
        </aside>
        <div className="k-chat-conversa k-tela-conversa">
          <header className="k-chat-cab">
            <button type="button" className="k-botao k-botao-icone md:hidden!" onClick={() => fecharItem('conversa')} aria-label="Voltar às salas e pessoas" title="Voltar">
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="min-w-0">
              <b>{atual?.nome || '…'}</b>
              <small>
                {atual?.tipo === 'pessoa' ? 'Só vocês dois leem esta conversa.' : atual?.tipo === 'equipe' ? 'Quem é da equipe lê.' : 'Todo mundo do escritório lê.'}
              </small>
            </div>
          </header>
          <div className="k-chat-msgs">
            {sala && veio !== sala && !erro && <Blocos linhas={4} />}
            {veio === sala && msgs.length === 0 && !erro && (
              <Vazio icone={UsersRound} titulo="Nenhuma mensagem aqui ainda">Escreva a primeira: a equipe vê na hora.</Vazio>
            )}
            {blocos.map((b) => (
              <div key={b.dia} className="space-y-1.5">
                <div className="k-chat-dia"><span>{b.dia}</span></div>
                {b.itens.map((m, i) => {
                  const mesmoAutor = b.itens[i - 1]?.autor_id === m.autor_id;
                  return (
                    <div key={m.id} className="k-msg" data-minha={m.minha} data-colado={mesmoAutor}>
                      {!m.minha && !mesmoAutor && <Avatar nome={m.autor_nome} tamanho={28} />}
                      <div className="k-msg-balao" data-apagada={m.apagada}>
                        {!m.minha && !mesmoAutor && atual?.tipo !== 'pessoa' && <b>{m.autor_nome}</b>}
                        <p>{m.apagada ? 'Mensagem apagada' : m.texto}</p>
                        <small>{hora(m.criado_em)}</small>
                      </div>
                      {m.pode_apagar && (
                        <button type="button" className="k-msg-apagar" onClick={() => void apagar(m)} aria-label="Apagar mensagem" title="Apagar (até 15 min)">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            ))}
            <div ref={fim} />
          </div>
          {erro && <div className="k-aviso-linha mx-4" data-tom="urgente">{erro}</div>}
          <form className="k-chat-escrever" onSubmit={(e) => void enviar(e)}>
            <input
              value={textoMsg}
              onChange={(e) => setTextoMsg(e.target.value)}
              placeholder={`Mensagem para ${atual?.nome || 'a equipe'}`}
              maxLength={4000}
              aria-label="Mensagem"
            />
            <button type="submit" className="k-botao k-botao-escuro" disabled={!textoMsg.trim() || enviando}>
              <Send className="w-4 h-4" strokeWidth={1.8} />Enviar
            </button>
          </form>
        </div>
      </section>
      <p className="sr-only">Conectado como {sessao.usuario.nome}</p>
    </Pagina>
  );
}
