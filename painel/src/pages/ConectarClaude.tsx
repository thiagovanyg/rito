// Configurações › Conectar ao Claude (E14): o Claude consulta o Rito, só lendo, com o cargo de quem criou o acesso.
// O responsável liga (com aceite) e escolhe quem pode criar acesso; cada pessoa cria, vê e revoga os seus acessos.
import { useEffect, useState } from 'react';
import { Check, Copy, KeyRound, Plus, Trash2 } from 'lucide-react';
import { claudeApi, type AcessoClaude, type AcessoCriado, type ConfigClaude } from '../lib/api-mcp';
import { Botao, Campo, Modal, Pilula } from '../ui/kit';
import { mensagem } from '../components/fluxos/Modais';
import { fusoDoEscritorio } from '../lib/format';

const CAIXA = 'k-cartao gap-3';
const ROTULO_PAPEL: Record<string, string> = { advogado: 'Advogados', assistente: 'Assistentes jurídicos', estagiario: 'Estagiários', secretaria: 'Secretaria / recepção' };
const data = (iso?: string | null) => (iso ? new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: fusoDoEscritorio() }) : 'nunca');

function Copiar({ texto, rotulo = 'Copiar' }: { texto: string; rotulo?: string }) {
  const [feito, setFeito] = useState(false);
  return (
    <Botao icone={feito ? Check : Copy} onClick={() => { void navigator.clipboard?.writeText(texto).then(() => { setFeito(true); setTimeout(() => setFeito(false), 1800); }); }}>
      {feito ? 'Copiado' : rotulo}
    </Botao>
  );
}

export function AbaConectarClaude({ ehDono }: { ehDono: boolean }) {
  const [cfg, setCfg] = useState<ConfigClaude | null>(null);
  const [msg, setMsg] = useState<{ tom: 'ok' | 'erro'; texto: string } | null>(null);
  const [aceite, setAceite] = useState(false);
  const [papeis, setPapeis] = useState<string[]>([]);
  const [cargos, setCargos] = useState<number[]>([]);
  const [criando, setCriando] = useState(false);
  const [nome, setNome] = useState('Claude');
  const [novo, setNovo] = useState<AcessoCriado | null>(null);
  const [revogar, setRevogar] = useState<AcessoClaude | null>(null);
  const [desligar, setDesligar] = useState(false);

  async function carregar() {
    try {
      const r = await claudeApi.config();
      setCfg(r);
      setPapeis(r.papeis ?? []);
      setCargos(r.cargos ?? []);
    } catch (e) { setMsg({ tom: 'erro', texto: mensagem(e) }); }
  }
  useEffect(() => { void carregar(); }, []);

  async function salvar(corpo: Parameters<typeof claudeApi.salvar>[0], ok: string) {
    try {
      const r = await claudeApi.salvar(corpo);
      setMsg({ tom: 'ok', texto: r.acessos_revogados ? `${ok} ${r.acessos_revogados} acesso(s) deixaram de valer.` : ok });
      setAceite(false);
      await carregar();
    } catch (e) { setMsg({ tom: 'erro', texto: mensagem(e) }); }
  }

  async function criar() {
    try {
      setNovo(await claudeApi.criarAcesso(nome.trim() || 'Claude'));
      setCriando(false);
      setNome('Claude');
      await carregar();
    } catch (e) { setMsg({ tom: 'erro', texto: mensagem(e) }); setCriando(false); }
  }

  async function revogarAcesso(a: AcessoClaude) {
    try {
      await claudeApi.revogar(a.id);
      if (novo && novo.acesso.id === a.id) setNovo(null);
      setMsg({ tom: 'ok', texto: 'Acesso revogado: o Claude já não consegue usá-lo.' });
      await carregar();
    } catch (e) { setMsg({ tom: 'erro', texto: mensagem(e) }); }
    setRevogar(null);
  }

  if (!cfg) return <div className="text-sm text-apoio">{msg ? <div className="k-aviso" data-tom="erro">{msg.texto}</div> : 'Carregando...'}</div>;
  const endereco = cfg.endereco ?? '(defina RITO_URL_PUBLICA no servidor)';
  const linhaClaudeCode = novo
    ? `claude mcp add --transport http rito ${endereco} --header "Authorization: Bearer ${novo.token}"`
    : '';
  const alterouLiberacao = JSON.stringify([...papeis].sort()) !== JSON.stringify([...(cfg.papeis ?? [])].sort()) || JSON.stringify([...cargos].sort()) !== JSON.stringify([...(cfg.cargos ?? [])].sort());

  const lista = (itens: AcessoClaude[], comPessoa: boolean) => (
    <div className="divide-y divide-linha">
      {itens.map((a) => (
        <div key={a.id} className="py-2.5 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <div className="text-sm font-semibold">{a.nome}{comPessoa && <span className="font-normal text-apoio"> · {a.pessoa}</span>}</div>
            <div className="text-[13px] text-apoio">termina em ••••{a.fim} · criado {data(a.criado_em)} · vence {data(a.expira_em)} · último uso {data(a.ultimo_uso)}</div>
          </div>
          <Botao icone={Trash2} onClick={() => setRevogar(a)}>Revogar</Botao>
        </div>
      ))}
    </div>
  );

  return (
    <div className="space-y-4">
      {msg && <div className="k-aviso" data-tom={msg.tom === 'erro' ? 'erro' : undefined} role="status">{msg.texto}</div>}

      <section className={CAIXA}>
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-medium">O Claude consulta o Rito</h3>
          <Pilula tom={cfg.ligado ? 'ok' : 'suave'}>{cfg.ligado ? 'Ligado' : 'Desligado'}</Pilula>
        </div>
        <p className="k-campo-dica">
          Com um acesso, o Claude (no seu computador ou no claude.ai) pode <b>consultar</b> clientes, processos, prazos e cartões, sempre com o seu cargo: ele vê só o que você já vê no Rito e <b>nunca escreve</b> nada.
          Não entrega documentos nem conversas de WhatsApp. Cada consulta fica no registro de auditoria.
        </p>

        {ehDono && !cfg.ligado && (
          <>
            <div className="k-aviso" data-tom="alerta">{cfg.texto_do_aceite}</div>
            <label className="flex items-start gap-2 text-sm cursor-pointer">
              <input type="checkbox" checked={aceite} onChange={(e) => setAceite(e.target.checked)} className="mt-1" />
              <span>Eu entendo que os dados que o Claude consultar vão para a nuvem da Anthropic sem o filtro de sigilo, e autorizo.</span>
            </label>
            <div><Botao escuro disabled={!aceite} onClick={() => void salvar({ ligado: true, aceite: true }, 'Ligado. Agora escolha quem pode criar acesso.')}>Ligar</Botao></div>
          </>
        )}
        {ehDono && cfg.ligado && (
          <>
            <p className="k-campo-dica">Ligado por {cfg.aceite_por ?? 'o responsável'} em {data(cfg.aceite_em)}.</p>
            <div className="k-campo">
              <span>Quem pode criar acesso (o responsável sempre pode)</span>
              <div className="k-especiais k-especiais-linha">
                {(cfg.papeis_do_escritorio ?? []).map((p) => {
                  const on = papeis.includes(p);
                  return (
                    <button key={p} type="button" data-ativo={on} onClick={() => setPapeis(on ? papeis.filter((x) => x !== p) : [...papeis, p])}>
                      <span className="k-marca" data-ativo={on}>{on && <Check className="w-3.5 h-3.5" strokeWidth={2.4} />}</span><span><b>{ROTULO_PAPEL[p] ?? p}</b></span>
                    </button>
                  );
                })}
                {(cfg.cargos_do_escritorio ?? []).map((c) => {
                  const on = cargos.includes(c.id);
                  return (
                    <button key={`c${c.id}`} type="button" data-ativo={on} onClick={() => setCargos(on ? cargos.filter((x) => x !== c.id) : [...cargos, c.id])}>
                      <span className="k-marca" data-ativo={on}>{on && <Check className="w-3.5 h-3.5" strokeWidth={2.4} />}</span><span><b>Cargo: {c.nome}</b></span>
                    </button>
                  );
                })}
              </div>
              <small className="k-campo-dica">Quem tem um cargo próprio vale pelo cargo (marque o cargo); quem não tem, pelo papel. Quem sair da lista perde o acesso na hora.</small>
            </div>
            <div className="flex flex-wrap gap-2">
              <Botao escuro disabled={!alterouLiberacao} onClick={() => void salvar({ papeis, cargos }, 'Liberação salva.')}>Salvar quem pode</Botao>
              <Botao icone={Trash2} onClick={() => setDesligar(true)}>Desligar para todos</Botao>
            </div>
          </>
        )}
        {!ehDono && !cfg.ligado && <p className="k-campo-dica">Está desligado. Peça ao responsável pelo escritório para ligar.</p>}
      </section>

      {novo && (
        <section className="rounded-[var(--rito-canto-painel)] p-4 bg-verde/10 border border-verde/30 space-y-2.5">
          <div className="text-[13px] font-semibold text-verde">Acesso “{novo.acesso.nome}” criado — copie agora: ele não aparece de novo</div>
          <div className="text-[13px] text-verde">{novo.aviso}</div>
          <code className="block bg-solido px-3 py-1.5 rounded-[var(--rito-canto)] font-mono text-[13px] border border-linha break-all select-all">{novo.token}</code>
          <div className="flex flex-wrap gap-2">
            <Copiar texto={novo.token} rotulo="Copiar o acesso" />
            <Copiar texto={`Bearer ${novo.token}`} rotulo="Copiar com “Bearer” (claude.ai)" />
            <Botao onClick={() => setNovo(null)}>Já guardei</Botao>
          </div>
          <div className="text-[13px] font-semibold text-verde pt-1">No Claude Code, cole no terminal:</div>
          <code className="block bg-solido px-3 py-1.5 rounded-[var(--rito-canto)] font-mono text-[13px] border border-linha break-all select-all">{linhaClaudeCode}</code>
          <Copiar texto={linhaClaudeCode} rotulo="Copiar o comando" />
        </section>
      )}

      <section className={CAIXA}>
        <div className="flex items-center justify-between gap-3">
          <h3 className="font-medium">Meus acessos</h3>
          <Botao escuro icone={Plus} disabled={!cfg.pode_criar} onClick={() => setCriando(true)}>Criar acesso</Botao>
        </div>
        {!cfg.pode_criar && <p className="k-campo-dica">{cfg.ligado ? 'O responsável ainda não liberou este acesso para o seu cargo.' : 'O acesso do Claude está desligado.'}</p>}
        {cfg.meus_acessos.length === 0 ? <p className="k-campo-dica">Você não tem acesso ativo. Cada acesso vale {cfg.dias_de_validade} dias; depois é só criar outro.</p> : lista(cfg.meus_acessos, false)}
      </section>

      {ehDono && (cfg.todos_os_acessos ?? []).length > 0 && (
        <section className={CAIXA}>
          <h3 className="font-medium">Acessos de toda a equipe</h3>
          <p className="k-campo-dica">Como responsável, você pode revogar o acesso de qualquer pessoa.</p>
          {lista(cfg.todos_os_acessos ?? [], true)}
        </section>
      )}

      <section className={CAIXA}>
        <h3 className="font-medium flex items-center gap-2"><KeyRound className="w-4 h-4" /> Como conectar</h3>
        <ol className="list-decimal pl-5 text-sm space-y-1.5">
          <li>Crie um acesso acima e copie o texto que aparece (só aparece uma vez).</li>
          <li><b>Claude Code</b> (terminal): cole o comando mostrado ao criar o acesso.</li>
          <li><b>claude.ai ou Claude Desktop</b>: Configurações › Conectores › Adicionar conector personalizado. Em “URL”, coloque <code className="font-mono text-[13px]">{endereco}</code>; em “Cabeçalhos de solicitação”, nome <code className="font-mono text-[13px]">Authorization</code> e valor <code className="font-mono text-[13px]">Bearer</code>, um espaço e o acesso.</li>
          <li>Pergunte, por exemplo: “quais prazos vencem esta semana?”.</li>
        </ol>
        <p className="k-campo-dica">Quem tiver o acesso vê o que você vê. Em plano de equipe (Team ou Enterprise), o conector é compartilhado por todos da organização: use o Claude Code, ou uma conta individual. Se perder o acesso, revogue e crie outro.</p>
      </section>

      {criando && (
        <Modal titulo="Criar acesso para o Claude" onFechar={() => setCriando(false)}
          rodape={<><Botao onClick={() => setCriando(false)}>Cancelar</Botao><Botao escuro onClick={() => void criar()}>Criar acesso</Botao></>}>
          <Campo rotulo="Nome (para você reconhecer depois)">
            <input className="k-input" value={nome} maxLength={80} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Claude no meu notebook" />
          </Campo>
          <p className="k-campo-dica">Vale {cfg.dias_de_validade} dias, só lê e age com o seu cargo.</p>
        </Modal>
      )}
      {revogar && (
        <Modal titulo="Revogar acesso?" onFechar={() => setRevogar(null)}
          rodape={<><Botao onClick={() => setRevogar(null)}>Cancelar</Botao><Botao escuro onClick={() => void revogarAcesso(revogar)}>Revogar</Botao></>}>
          <p className="text-sm">O acesso “{revogar.nome}”{revogar.usuario_id && revogar.pessoa ? ` de ${revogar.pessoa}` : ''} (••••{revogar.fim}) para de funcionar na hora. Não dá para desfazer.</p>
        </Modal>
      )}
      {desligar && (
        <Modal titulo="Desligar o acesso do Claude?" onFechar={() => setDesligar(false)}
          rodape={<><Botao onClick={() => setDesligar(false)}>Cancelar</Botao><Botao escuro onClick={() => { setDesligar(false); void salvar({ ligado: false }, 'Desligado.'); }}>Desligar para todos</Botao></>}>
          <p className="text-sm">Todos os acessos do escritório são revogados na hora. Para ligar de novo será preciso aceitar outra vez e cada pessoa criará um acesso novo.</p>
        </Modal>
      )}
    </div>
  );
}
