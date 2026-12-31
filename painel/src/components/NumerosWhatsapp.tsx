// Números de WhatsApp do escritório (modelo do Zapflow, NumerosWhatsApp): o principal aparece como "Organização" (conecta em
// Integrações; aqui mudam só o nome e a cor) e cada equipe pode ter o seu. Número não é apagado, é desativado: as conversas ficam. Cada número tem provedor, credenciais (guardadas cifradas, nunca voltam para a tela)
// e as equipes que o atendem: quem tem cargo com alcance "equipe" só vê as conversas dos números dele.
// O número pessoal é de quem o cadastrou: só essa pessoa muda, conecta e vê as conversas. Os outros só podem desativar.
// Cada número mostra a situação (ponto e texto) e o botão certo (lib/numeros-whatsapp.ts). Por QR Code: components/LigarWhatsapp.tsx.
// Onde entram os contatos novos de cada número: components/DestinoDoNumero.tsx (nos do escritório, só o dono muda).
import { useEffect, useState } from 'react';
import { Check, Copy, Phone, Plug, Plus, PowerOff, QrCode, RotateCcw, Lock } from 'lucide-react';
import { equipesApi } from '../lib/api-equipes';
import { ErroApi, meuNumeroApi, numerosApi, type DestinoNumero, type MeuNumero, type NumeroWhatsapp, type ProvedorNumero, type SaidaNumero, type SessaoRito } from '../lib/api';
import { nomeSugeridoDoMeu, situacaoDoCartao } from '../lib/numeros-whatsapp';
import { avisar, confirmar } from '../ui/perguntas';
import { Botao, Campo, Modal, Pilula, Vazio } from '../ui/kit';
import { CORES_NUMERO as CORES, JanelaQr, LigarMeuWhatsapp } from './LigarWhatsapp';
import { fluxosApi, type FluxoComFases } from '../lib/api-fluxos';
import { corpoDestino, DestinoDoNumero, escolhaDe, fraseDoDestino, mudouDestino, type EscolhaDestino } from './DestinoDoNumero';
type Equipe = { id: number; nome: string; cor: string };
type Funcao = 'geral' | 'pessoal' | 'campanhas' | 'posvenda';
type Form = { id?: number; principal?: boolean; nome: string; cor: string; telefone: string; provedor: string; setores: number[]; campos: Record<string, string>; ativo: boolean; funcao: Funcao; limite: string; iguais: string };

// o primeiro provedor de verdade: o simulador não existe em produção, e o QR Code é escolhido por quem cadastra
const provedorPadrao = (provedores: ProvedorNumero[]) => provedores.find((p) => p.id !== 'simulador' && p.id !== 'baileys')?.id ?? 'simulador';
const novo = (provedor: string): Form => ({ nome: '', cor: '#3f3f46', telefone: '', provedor, setores: [], campos: {}, ativo: true, funcao: 'geral', limite: '', iguais: '' });
// o que sobrou a fazer no celular depois de desconectar: numa janela que a pessoa fecha
const mostrarSaida = (r: SaidaNumero) => (r.aviso ? avisar({ titulo: 'Confira no celular', texto: r.aviso }) : Promise.resolve());

// o que cada função faz, em palavras simples (as regras são aplicadas na API, não só aqui)
const FUNCOES: Array<{ id: Funcao; nome: string; texto: string }> = [
  { id: 'geral', nome: 'Geral', texto: 'Sem regra especial.' },
  { id: 'pessoal', nome: 'Pessoal', texto: 'As conversas são só suas: ninguém mais do escritório vê nem responde, nem o dono. Entra todo contato que escrever, sem virar lead nem cartão sozinho. Nenhuma automação nem IA envia mensagem por ele. Fica no seu nome e não muda depois.' },
  { id: 'campanhas', nome: 'Campanhas (anúncios)', texto: 'Recebe os contatos dos anúncios e vira lead no CRM. Use a API oficial da Meta; depois de 24 horas só vai modelo aprovado pela Meta.' },
  { id: 'posvenda', nome: 'Pós-venda', texto: 'Acompanhamento de quem já é cliente. Envios espaçados, limite por hora e nada de texto igual para muita gente.' },
];
// para um número que ainda não existe, só o destino geral vale
const semEscolha = (d?: DestinoNumero): DestinoNumero | undefined => d && { ...d, fluxo_id: null, fase_id: null, auto: null, proprio: false, aviso: null };
const NOME_FUNCAO: Record<string, string> = { pessoal: 'pessoal', campanhas: 'campanhas', posvenda: 'pós-venda' };

export function NumerosWhatsapp({ sessao, onFechar, onMudou }: { sessao: SessaoRito; onFechar: () => void; onMudou?: () => void }) {
  const [numeros, setNumeros] = useState<NumeroWhatsapp[]>([]);
  const [provedores, setProvedores] = useState<ProvedorNumero[]>([]);
  const [podeCadastrar, setPodeCadastrar] = useState(false);
  const [limite, setLimite] = useState<{ total: number; emUso: number } | null>(null);
  const [limiteNovo, setLimiteNovo] = useState('');
  const [meu, setMeu] = useState<MeuNumero | null>(null);
  const [equipes, setEquipes] = useState<Equipe[]>([]);
  const [form, setForm] = useState<Form | null>(null);
  const [meuForm, setMeuForm] = useState<{ id: number; nome: string; cor: string } | null>(null);
  const [fluxos, setFluxos] = useState<FluxoComFases[]>([]);
  const [destino, setDestino] = useState<EscolhaDestino>(escolhaDe()); // o do número aberto na edição
  const [ligando, setLigando] = useState(false);
  const [qr, setQr] = useState<{ id: number; nome: string; pelaPropria: boolean; daEquipe: boolean } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);
  const [copiado, setCopiado] = useState<number | null>(null);
  const dono = sessao.usuario.papel === 'dono';

  async function carregar() {
    try {
      const [r, m] = await Promise.all([numerosApi.listar(), meuNumeroApi.ver()]);
      setNumeros(r.numeros);
      setProvedores(r.provedores);
      setPodeCadastrar(r.pode_cadastrar);
      setMeu(m);
      setLimite(r.limite_pessoais_qr === undefined ? null : { total: r.limite_pessoais_qr, emUso: r.pessoais_qr_em_uso ?? 0 });
      setLimiteNovo(r.limite_pessoais_qr === undefined ? '' : String(r.limite_pessoais_qr));
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível carregar os números.');
    }
  }
  const atualizarTudo = async () => { await carregar(); onMudou?.(); };
  useEffect(() => {
    void carregar();
    fluxosApi.listar().then((r) => setFluxos(r.fluxos.filter((f) => f.ativo))).catch(() => setFluxos([]));
    equipesApi.listar().then((r) => setEquipes(r.equipes.filter((e) => e.ativo !== false))).catch(() => setEquipes([]));
  }, []);

  /** faz uma ação de um botão; o erro aparece no alto da janela */
  async function fazer(acao: () => Promise<unknown>, falha: string) {
    setErro(null);
    setOk(null);
    setOcupado(true);
    try {
      await acao();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : falha);
    } finally {
      setOcupado(false);
    }
  }

  async function salvar() {
    if (!form) return;
    await fazer(async () => {
      const campos = Object.fromEntries(Object.entries(form.campos).filter(([, v]) => v !== ''));
      const porQr = form.provedor === 'baileys';
      const dados = form.principal ? { nome: form.nome, cor: form.cor } : { nome: form.nome, cor: form.cor, telefone: porQr ? null : form.telefone || null, provedor: form.provedor, setores: form.funcao === 'pessoal' ? [] : form.setores, campos, ativo: form.ativo,
        funcao: form.funcao, limite_hora: form.limite ? Number(form.limite) : null, max_textos_iguais: form.iguais ? Number(form.iguais) : null };
      const r: { numero: NumeroWhatsapp } & SaidaNumero = form.id ? await numerosApi.atualizar(form.id, dados) : await numerosApi.criar(dados);
      // o destino vai em pedido próprio (permissão própria); gravado o número, uma recusa aqui fica na janela
      const pessoalForm = form.funcao === 'pessoal';
      const antes = numeros.find((n) => n.id === form.id);
      if (podeDestino(form) && mudouDestino(destino, escolhaDe(antes?.destino))) {
        // número novo: já está gravado; se o destino for recusado, "Salvar" de novo não cadastra outro
        if (!form.id) { await atualizarTudo(); setForm({ ...form, id: r.numero.id, campos: {} }); }
        await (pessoalForm ? meuNumeroApi.destino : numerosApi.destino)(r.numero.id, corpoDestino(destino, pessoalForm));
      }
      setForm(null);
      await atualizarTudo();
      await mostrarSaida(r);
      const n = r.numero;
      if (!n.ativo || n.conectado || n.principal) return;
      if (n.provedor === 'baileys') {
        // o QR Code abre na própria janela; com o interruptor desligado não há o que ligar
        if (meu?.liberado && (n.meu || n.funcao !== 'pessoal')) setQr({ id: n.id, nome: n.nome, pelaPropria: false, daEquipe: n.funcao !== 'pessoal' });
        return;
      }
      const c = await numerosApi.conectar(n.id);
      await atualizarTudo();
      if (!c.conectado) setErro(`Salvo, mas "${n.nome}" não conectou${c.detalhe ? `: ${c.detalhe}` : '.'}`);
    }, 'Não foi possível salvar o número.');
  }
  async function desativar() {
    if (!form?.id) return;
    const id = form.id;
    await fazer(async () => {
      const r = await numerosApi.desativar(id);
      setForm(null);
      await atualizarTudo();
      await mostrarSaida(r);
    }, 'Não foi possível desativar.');
  }
  // número pessoal de outra pessoa: a única coisa que quem cadastra números pode fazer
  async function desativarDeOutro(n: NumeroWhatsapp) {
    if (!await confirmar({ titulo: `Desativar "${n.nome}"?`, texto: 'Só a pessoa dele pode ligar de novo.', botao: 'Desativar' })) return;
    await fazer(async () => {
      const r = await numerosApi.desativar(n.id);
      await atualizarTudo();
      await mostrarSaida(r);
    }, 'Não foi possível desativar.');
  }
  async function desativarMeu(n: NumeroWhatsapp) {
    if (!await confirmar({ titulo: `Desativar "${n.nome}"?`, texto: 'O WhatsApp sai do Rito (o celular não é tocado). As conversas continuam guardadas.', botao: 'Desativar' })) return;
    await fazer(async () => {
      const r = await meuNumeroApi.desativar(n.id);
      await atualizarTudo();
      await mostrarSaida(r);
    }, 'Não foi possível desativar.');
  }
  async function desconectar(n: NumeroWhatsapp) {
    await fazer(async () => {
      const r = await numerosApi.sair(n.id);
      await atualizarTudo();
      setOk(`"${n.nome}" desconectado.`);
      await mostrarSaida({ aviso: r.aparelho_encerrado === false ? r.aviso : null });
    }, 'Não foi possível desconectar.');
  }
  async function reativar(n: NumeroWhatsapp) {
    await fazer(async () => {
      if (n.meu && meu?.pode && n.provedor === 'baileys') await meuNumeroApi.atualizar(n.id, { ativo: true });
      else await numerosApi.atualizar(n.id, { ativo: true });
      await atualizarTudo();
    }, 'Não foi possível reativar.');
  }
  async function conectar(n: NumeroWhatsapp) {
    await fazer(async () => {
      const r = await numerosApi.conectar(n.id);
      if (!r.conectado) setErro(`"${n.nome}" não conectou${r.detalhe ? `: ${r.detalhe}` : '.'}`);
      await atualizarTudo();
    }, 'Não foi possível conectar.');
  }
  async function salvarMeu() {
    if (!meuForm) return;
    await fazer(async () => {
      await meuNumeroApi.atualizar(meuForm.id, { nome: meuForm.nome.trim(), cor: meuForm.cor });
      if (mudouDestino(destino, escolhaDe(meu?.numeros.find((n) => n.id === meuForm.id)?.destino))) await meuNumeroApi.destino(meuForm.id, corpoDestino(destino, true));
      setMeuForm(null);
      await atualizarTudo();
    }, 'Não foi possível salvar.');
  }
  async function mudarLimite() {
    await fazer(async () => {
      await numerosApi.limite(Number(limiteNovo));
      await atualizarTudo();
      setOk('Limite atualizado.');
    }, 'Não foi possível mudar o limite.');
  }

  // o destino do pessoal é da própria pessoa; o dos números do escritório, só do dono
  const podeDestino = (f: Form) => fluxos.length > 0 && (f.funcao === 'pessoal' ? !f.id || numeros.find((n) => n.id === f.id)?.meu !== false : dono);
  const conectouPorQr = () => { setQr(null); setLigando(false); setOk('Conectado'); void atualizarTudo(); };

  const prov = provedores.find((p) => p.id === form?.provedor);
  const pessoalSalvo = form?.id ? numeros.find((n) => n.id === form.id)?.funcao === 'pessoal' : false; // não muda mais de função
  const nomeEquipe = (id: number) => equipes.find((e) => e.id === id);
  const liberado = !!meu?.liberado;
  const temMeuQr = !!meu?.numeros.some((n) => n.provedor === 'baileys' && n.ativo);
  const podeLigar = !!meu && meu.liberado && meu.pode;
  const porQrDaEquipe = form?.provedor === 'baileys' && form.funcao !== 'pessoal';

  if (ligando) {
    return <LigarMeuWhatsapp nomeSugerido={nomeSugeridoDoMeu(sessao.usuario.nome.split(' ')[0], numeros.map((n) => n.nome))} onFechar={() => { setLigando(false); void atualizarTudo(); }} onMudou={() => void atualizarTudo()} onConectado={conectouPorQr} />;
  }
  if (qr) {
    return <JanelaQr numeroId={qr.id} nome={qr.nome} conectar={() => (qr.pelaPropria ? meuNumeroApi.conectar(qr.id) : numerosApi.conectar(qr.id))} daEquipe={qr.daEquipe} onConectado={conectouPorQr} onFechar={() => { setQr(null); void atualizarTudo(); }} />;
  }
  if (meuForm) {
    return (
      <Modal titulo="Meu WhatsApp" onFechar={() => setMeuForm(null)} largura={480}
        rodape={<>
          <Botao onClick={() => setMeuForm(null)}>Voltar</Botao>
          <Botao escuro icone={Check} disabled={ocupado || !meuForm.nome.trim()} onClick={() => void salvarMeu()}>Salvar</Botao>
        </>}>
        <div className="space-y-4">
          {erro && <div className="k-aviso-linha" data-tom="urgente">{erro}</div>}
          <Campo rotulo="Nome"><input className="k-input" value={meuForm.nome} maxLength={60} onChange={(e) => setMeuForm({ ...meuForm, nome: e.target.value })} autoFocus /></Campo>
          <div className="k-campo">
            <span>Cor</span>
            <div className="k-cores">
              {CORES.map((c) => <button key={c} type="button" data-ativo={meuForm.cor === c} style={{ background: c }} aria-label={`Cor ${c}`} onClick={() => setMeuForm({ ...meuForm, cor: c })} />)}
            </div>
          </div>
          {fluxos.length > 0 && <DestinoDoNumero pessoal valor={destino} onChange={setDestino} fluxos={fluxos} atual={meu?.numeros.find((n) => n.id === meuForm.id)?.destino} />}
        </div>
      </Modal>
    );
  }

  if (form) {
    return (
      <Modal titulo={form.id ? form.nome || 'Número' : 'Novo número'} sub={form.funcao === 'pessoal' ? 'Número pessoal: só você vê as conversas e só você responde por ele.' : form.principal ? 'O número principal do escritório: atende todas as equipes e conecta em Integrações › WhatsApp.' : 'Cada número atende as equipes marcadas; a resposta sai sempre pelo número em que o cliente escreveu.'} onFechar={() => setForm(null)} largura={620}
        rodape={<>
          {form.id && form.ativo && !form.principal && <Botao icone={PowerOff} className="mr-auto" title="As conversas dele continuam guardadas" disabled={ocupado} onClick={() => void desativar()}>Desativar número</Botao>}
          <Botao onClick={() => setForm(null)}>Voltar</Botao>
          <Botao escuro icone={Check} disabled={ocupado || !form.nome.trim()} onClick={() => void salvar()}>{ocupado ? 'Salvando…' : 'Salvar número'}</Botao>
        </>}>
        <div className="space-y-4">
          {erro && <div className="k-aviso-linha" data-tom="urgente">{erro}</div>}
          <div className="grid grid-cols-2 gap-3">
            <Campo rotulo="Nome"><input className="k-input" value={form.nome} maxLength={60} onChange={(e) => setForm({ ...form, nome: e.target.value })} placeholder="Ex.: Trabalhista" autoFocus /></Campo>
            {!form.principal && form.provedor !== 'baileys' && <Campo rotulo="Telefone (opcional)"><input className="k-input" value={form.telefone} onChange={(e) => setForm({ ...form, telefone: e.target.value.replace(/\D/g, '') })} placeholder="5511999990000" /></Campo>}
          </div>
          <div className="k-campo">
            <span>Cor</span>
            <div className="k-cores">
              {CORES.map((c) => <button key={c} type="button" data-ativo={form.cor === c} style={{ background: c }} aria-label={`Cor ${c}`} onClick={() => setForm({ ...form, cor: c })} />)}
            </div>
          </div>
          {!form.principal && <>
          <div className="k-campo">
            <span>Para que serve este número</span>
            <div className="k-abas">
              {FUNCOES.filter((f) => !pessoalSalvo || f.id === 'pessoal').map((f) => <button key={f.id} type="button" data-ativo={form.funcao === f.id} onClick={() => setForm({ ...form, funcao: f.id, provedor: f.id === 'campanhas' && form.provedor === 'baileys' ? provedorPadrao(provedores) : form.provedor })}>{f.nome}</button>)}
            </div>
            <small className="k-campo-dica">{porQrDaEquipe && form.funcao === 'posvenda' ? 'Acompanhamento de quem já é cliente.' : FUNCOES.find((f) => f.id === form.funcao)?.texto}</small>
            {form.funcao === 'campanhas' && form.provedor !== 'meta' && <small className="k-campo-dica">Atenção: para campanhas, a decisão do escritório é usar a API oficial da Meta.</small>}
          </div>
          {form.funcao !== 'pessoal' && form.funcao !== 'geral' && !porQrDaEquipe && (
            <div className="grid grid-cols-2 gap-3">
              <Campo rotulo="Mensagens automáticas por hora (vazio = padrão)"><input className="k-input" type="number" min={1} max={500} value={form.limite} placeholder={form.funcao === 'posvenda' ? '20' : '40'} onChange={(e) => setForm({ ...form, limite: e.target.value })} /></Campo>
              <Campo rotulo="Mesmo texto para quantas pessoas por dia (vazio = 3)"><input className="k-input" type="number" min={1} max={50} value={form.iguais} placeholder="3" onChange={(e) => setForm({ ...form, iguais: e.target.value })} /></Campo>
            </div>
          )}
          {form.funcao !== 'pessoal' && <div className="k-campo">
            <span>Equipes que atendem este número</span>
            <div className="k-especiais k-especiais-linha">
              {equipes.map((e) => {
                const on = form.setores.includes(e.id);
                return (
                  <button key={e.id} type="button" data-ativo={on} onClick={() => setForm({ ...form, setores: on ? form.setores.filter((x) => x !== e.id) : [...form.setores, e.id] })}>
                    <span className="k-marca" data-ativo={on}>{on && <Check className="w-3.5 h-3.5" strokeWidth={2.4} />}</span>
                    <span><b>{e.nome}</b></span>
                  </button>
                );
              })}
            </div>
          </div>}
          <div className="k-campo">
            <span>Como conecta</span>
            <div className="k-abas">
              {provedores.filter((p) => p.id !== 'baileys' || form.funcao !== 'campanhas').map((p) => <button key={p.id} type="button" data-ativo={form.provedor === p.id} onClick={() => setForm({ ...form, provedor: p.id, campos: {} })}>{p.nome}</button>)}
            </div>
            {prov && <small className="k-campo-dica">{prov.dica}</small>}
            {porQrDaEquipe && <small className="k-campo-dica">Por este número nada é enviado automaticamente (saudação, assistente, avisos e automações): só a equipe responde. O QR Code não é oficial e o número pode ser bloqueado.</small>}
          </div>
          {prov && prov.campos.length > 0 && (
            <div className="grid grid-cols-2 gap-3">
              {prov.campos.map((f) => {
                const salvo = form.id ? numeros.find((n) => n.id === form.id)?.campos?.[f.key] : undefined;
                const definido = typeof salvo === 'object' && salvo?.definido;
                return (
                  <Campo key={f.key} rotulo={`${f.label}${f.required ? '' : ' (opcional)'}`}>
                    <input
                      className="k-input"
                      type={f.secret ? 'password' : 'text'}
                      autoComplete="off"
                      value={form.campos[f.key] ?? ''}
                      onChange={(e) => setForm({ ...form, campos: { ...form.campos, [f.key]: e.target.value } })}
                      placeholder={definido ? `guardado ••••${(salvo as { fim?: string }).fim || ''}` : f.placeholder}
                    />
                  </Campo>
                );
              })}
            </div>
          )}
          {form.id && (
            <label className="flex items-center gap-2 text-[13.5px]">
              <input type="checkbox" checked={form.ativo} onChange={(e) => setForm({ ...form, ativo: e.target.checked })} />
              Número ligado (desligado, ninguém responde por ele; as conversas continuam guardadas)
            </label>
          )}
          </>}
          {podeDestino(form)
            // número novo: o resumo do geral é o mesmo para todos, vem de qualquer um da lista
            ? <DestinoDoNumero pessoal={form.funcao === 'pessoal'} valor={destino} onChange={setDestino} fluxos={fluxos}
                atual={form.id ? numeros.find((n) => n.id === form.id)?.destino : semEscolha(numeros.find((n) => n.destino)?.destino)} />
            : form.id && numeros.find((n) => n.id === form.id)?.destino && (
              <p className="k-campo-dica">{fraseDoDestino(numeros.find((n) => n.id === form.id)!.destino!, false)} Quem muda é o responsável pelo escritório.</p>
            )}
        </div>
      </Modal>
    );
  }

  return (
    <Modal titulo="Números do escritório" sub="A Organização é o número principal e conecta em Integrações › WhatsApp. Os outros são os números de cada equipe." onFechar={onFechar} largura={720}
      rodape={podeCadastrar || podeLigar ? <>
        {podeLigar && <Botao icone={QrCode} disabled={meu!.limite_atingido} title={meu!.limite_atingido ? 'O escritório já usa todos os números por QR Code' : undefined} onClick={() => { setErro(null); setOk(null); setLigando(true); }}>{temMeuQr ? 'Ligar outro WhatsApp meu' : 'Ligar meu WhatsApp'}</Botao>}
        {podeCadastrar && <Botao escuro icone={Plus} onClick={() => { setErro(null); setOk(null); setDestino(escolhaDe()); setForm(novo(provedorPadrao(provedores))); }}>Novo número</Botao>}
      </> : undefined}>
      {erro && <div className="k-aviso-linha mb-3" data-tom="urgente">{erro}</div>}
      {ok && <div className="k-aviso-linha mb-3" role="status">{ok}</div>}
      {liberado && limite && (
        <div className="mb-3 flex flex-wrap items-center gap-2 text-[13px] text-apoio">
          <span className="mr-auto">{limite.emUso} de {limite.total} números por QR Code em uso</span>
          {dono && <>
            <label className="flex items-center gap-2">Limite
              <input type="number" min={0} max={30} className="k-input k-input-mini w-[80px]!" value={limiteNovo} onChange={(e) => setLimiteNovo(e.target.value)} />
            </label>
            <button type="button" className="k-botao k-botao-mini" disabled={ocupado || limiteNovo === '' || Number(limiteNovo) === limite.total} onClick={() => void mudarLimite()}>Mudar</button>
          </>}
        </div>
      )}
      {podeLigar && meu!.limite_atingido && <p className="mb-3 text-[13px] text-apoio">O escritório já usa todos os números por QR Code. O responsável pode aumentar o limite ou desativar um deles.</p>}
      {numeros.length === 0 ? (
        <Vazio icone={Phone} titulo="Só o número principal por enquanto">
          Cadastre um número por equipe: cada equipe vê só as conversas do número dela.
        </Vazio>
      ) : (
        <div className="k-numeros">
          {numeros.map((n) => {
            const deOutro = n.meu === false;
            const meuQr = !!n.meu && n.provedor === 'baileys';
            const equipeQr = n.provedor === 'baileys' && n.funcao !== 'pessoal';
            const c = situacaoDoCartao(n, liberado);
            // quem não pode ligar o próprio nem cadastra números não tem o que fazer com "Conectar" e "Reativar"
            const podeMexer = meuQr ? !!meu?.pode || podeCadastrar : podeCadastrar;
            const pelaPropria = meuQr && !!meu?.pode;
            return (
              <div key={n.id} className="k-numero flex-wrap" data-ativo={n.ativo}>
                <span className="k-numero-icone" style={{ background: n.cor }}><Phone className="w-4 h-4" /></span>
                <div className="min-w-0 flex-1 basis-[200px]">
                  <div className="flex items-center gap-2 flex-wrap">
                    <b>{n.nome}</b>
                    {n.funcao && n.funcao !== 'geral' && <Pilula tom="suave" semPonto>{NOME_FUNCAO[n.funcao]}</Pilula>}
                    {c.texto && <Pilula tom={c.tom}>{c.texto}</Pilula>}
                  </div>
                  {deOutro ? (
                    <small>{n.pessoa ? `de ${n.pessoa}: só essa pessoa vê as conversas` : 'sem pessoa definida: ninguém vê as conversas. Desative e cadastre de novo'}</small>
                  ) : <>
                    <small>
                      {n.provedor_nome}{n.telefone ? ` · +${n.telefone}` : ''}{n.conversas_abertas !== null && ` · ${n.conversas_abertas} conversa${n.conversas_abertas === 1 ? '' : 's'} aberta${n.conversas_abertas === 1 ? '' : 's'}`}
                    </small>
                    {c.motivo && <small className="text-vermelho!">{c.motivo}</small>}
                    {c.nota && <small>{c.nota}{n.principal && dono && <> · <button type="button" className="underline cursor-pointer" onClick={() => { onFechar(); window.location.hash = 'integracoes'; }}>Abrir Integrações</button></>}</small>}
                    <div className="k-numero-equipes">
                      {n.principal ? <span>número principal: todas as equipes</span> : n.funcao === 'pessoal' ? <span className="inline-flex items-center gap-1"><Lock className="w-3 h-3" aria-hidden />só você vê as conversas</span> : n.setores.length === 0 ? <span>sem equipe: entra na fila geral</span> : n.setores.map((id) => {
                        const e = nomeEquipe(id);
                        return <span key={id}><i style={{ background: e?.cor || '#71717a' }} />{e?.nome || 'Equipe'}</span>;
                      })}
                    </div>
                    {n.destino && n.ativo && <small>{fraseDoDestino(n.destino, n.funcao === 'pessoal')}</small>}
                    {n.destino?.aviso && n.ativo && <small className="text-vermelho!">{n.destino.aviso}</small>}
                    {n.webhook && (
                      <button type="button" className="k-numero-webhook" onClick={() => { void navigator.clipboard.writeText(n.webhook as string); setCopiado(n.id); }}>
                        {copiado === n.id ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />} {copiado === n.id ? 'Endereço copiado' : 'Copiar endereço do webhook'}
                      </button>
                    )}
                  </>}
                </div>
                <div className="flex flex-wrap items-center gap-1.5 max-md:basis-full max-md:justify-end">
                  {podeCadastrar && deOutro && n.ativo && <Botao icone={PowerOff} disabled={ocupado} onClick={() => void desativarDeOutro(n)}>Desativar</Botao>}
                  {!deOutro && <>
                    {/* sair por QR é só da própria pessoa (a API recusa os outros) */}
                    {c.acao === 'desconectar' && (meuQr || (equipeQr && podeCadastrar)) && <Botao icone={PowerOff} disabled={ocupado} onClick={() => void desconectar(n)}>Desconectar</Botao>}
                    {c.acao === 'mostrar-qr' && podeMexer && <Botao escuro icone={QrCode} onClick={() => setQr({ id: n.id, nome: n.nome, pelaPropria, daEquipe: n.funcao !== 'pessoal' })}>Mostrar QR Code</Botao>}
                    {c.acao === 'conectar' && podeMexer && (meuQr || equipeQr
                      ? <Botao icone={Plug} disabled={ocupado} onClick={() => setQr({ id: n.id, nome: n.nome, pelaPropria, daEquipe: n.funcao !== 'pessoal' })}>Conectar</Botao>
                      : <Botao icone={Plug} disabled={ocupado} onClick={() => void conectar(n)}>Conectar</Botao>)}
                    {c.acao === 'reativar' && podeMexer && <Botao icone={RotateCcw} disabled={ocupado} onClick={() => void reativar(n)}>Reativar</Botao>}
                    {podeCadastrar ? (
                      <Botao onClick={() => { setErro(null); setDestino(escolhaDe(n.destino)); setForm({ id: n.id, principal: n.principal, nome: n.nome, cor: n.cor, telefone: n.telefone || '', provedor: n.provedor, setores: n.setores, campos: {}, ativo: n.ativo,
                        funcao: n.funcao || 'geral', limite: n.limite_hora ? String(n.limite_hora) : '', iguais: n.max_textos_iguais ? String(n.max_textos_iguais) : '' }); }}>Editar</Botao>
                    ) : meuQr && <>
                      {meu?.pode && <Botao onClick={() => { setErro(null); setDestino(escolhaDe(n.destino)); setMeuForm({ id: n.id, nome: n.nome, cor: n.cor }); }}>Editar</Botao>}
                      {n.ativo && <Botao disabled={ocupado} onClick={() => void desativarMeu(n)}>Desativar</Botao>}
                    </>}
                  </>}
                </div>
              </div>
            );
          })}
        </div>
      )}
    </Modal>
  );
}
