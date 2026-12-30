import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Mic } from 'lucide-react';
import { transcricaoApi, type SituacaoTranscricao } from '../lib/api-atendimento';
import { agentesApi } from '../lib/api-agentes';

// Configurações › WhatsApp: transcrição dos áudios que os clientes mandam (OpenAI). Só o dono muda.
export function TranscricaoConfig({ ehDono, onOk, onErro }: { ehDono: boolean; onOk: (t: string) => void; onErro: (e: unknown, padrao: string) => void }) {
  const [s, setS] = useState<SituacaoTranscricao | null>(null);
  const [ligada, setLigada] = useState(false);
  const [modelo, setModelo] = useState('');
  const [chave, setChave] = useState('');
  const [aceite, setAceite] = useState(false);
  const [salvando, setSalvando] = useState(false);

  const aplicar = useCallback((x: SituacaoTranscricao) => { setS(x); setLigada(x.ligada); setModelo(x.modelo); setAceite(x.aceite); setChave(''); }, []);
  useEffect(() => { transcricaoApi.ler().then((r) => aplicar(r.transcricao)).catch((e) => onErro(e, 'Não foi possível ler a transcrição de áudios.')); }, [aplicar, onErro]);
  if (!s) return null;

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    try {
      if (chave.trim() || aceite !== s!.aceite) {
        await agentesApi.salvarProvedor('openai', { ...(chave.trim() ? { token: chave.trim() } : {}), aceite_nuvem: aceite });
      }
      const r = await transcricaoApi.salvar({ ligada, modelo: modelo.trim() });
      aplicar(r.transcricao);
      onOk(r.transcricao.pronta ? 'Transcrição de áudios ligada.' : 'Salvo. ' + (r.transcricao.motivo ?? ''));
    } catch (err) {
      onErro(err, 'Não foi possível salvar a transcrição.');
    } finally {
      setSalvando(false);
    }
  }

  return (
    <section className="rounded-[var(--rito-canto-painel)] card-superficie p-6 mt-5">
      <h2 className="text-sm font-semibold text-tinta mb-1 flex items-center gap-1.5"><Mic className="w-4 h-4" /> Transcrição dos áudios dos clientes</h2>
      <p className="text-[13px] text-apoio mb-1">
        Quando um cliente manda um áudio pelo WhatsApp, o Rito pode escrever o que foi dito logo abaixo do áudio (a equipe lê sem precisar ouvir).
      </p>
      <p className="text-[13px] text-apoio mb-4">
        <b className="text-tinta">Atenção:</b> para transcrever, <b>o áudio sai do servidor do escritório e é enviado à OpenAI</b> (empresa dos EUA). O áudio não
        pode ser anonimizado. Vale para os números do escritório conectados por QR Code. <b>No número pessoal nada é transcrito sozinho</b>: o áudio só vai à OpenAI quando a própria pessoa clica em “Tentar transcrever” naquele áudio.
        Números da API oficial da Meta ainda não recebem áudio. A transcrição é automática e pode conter erros; confira sempre antes de agir. Cada minuto de áudio custa cerca de US$ 0,005 na sua conta da OpenAI.
      </p>
      <form onSubmit={(e) => void salvar(e)}>
        <fieldset disabled={!ehDono || salvando} className="space-y-4">
          <label className="flex items-start gap-2 text-sm text-tinta">
            <input type="checkbox" className="mt-1" checked={ligada} onChange={(e) => setLigada(e.target.checked)} />
            <span>Transcrever os áudios que os clientes mandam</span>
          </label>
          <div>
            <label className="block text-[13px] font-medium text-apoio mb-1">
              Chave da OpenAI <span className="font-normal">{s.chave ? '(já cadastrada; deixe em branco para manter)' : '(nenhuma salva)'}</span>
            </label>
            <input type="password" value={chave} onChange={(e) => setChave(e.target.value)} autoComplete="off" placeholder="sk-…" className="k-input font-mono" />
            <p className="text-[12px] text-apoio mt-1">Crie em platform.openai.com. Fica guardada cifrada no servidor e nunca volta para a tela.</p>
          </div>
          <label className="flex items-start gap-2 text-sm text-tinta">
            <input type="checkbox" className="mt-1" checked={aceite} onChange={(e) => setAceite(e.target.checked)} />
            <span>
              Autorizo enviar os áudios dos clientes à OpenAI para transcrição
              <span className="block text-[12px] text-apoio">Esta autorização é a mesma dos agentes de IA que usam o ChatGPT (OpenAI): marcar libera os dois, desmarcar bloqueia os dois.</span>
            </span>
          </label>
          <div>
            <label className="block text-[13px] font-medium text-apoio mb-1">Modelo de transcrição</label>
            <input list="modelos-transcricao" value={modelo} onChange={(e) => setModelo(e.target.value)} maxLength={60} className="k-input font-mono" placeholder={s.modelo_padrao} />
            <datalist id="modelos-transcricao">{s.modelos_sugeridos.map((m) => <option key={m} value={m} />)}</datalist>
            <p className="text-[12px] text-apoio mt-1">O padrão ({s.modelo_padrao}) é o recomendado pela OpenAI. Só mude se houver motivo.</p>
          </div>
        </fieldset>
        {s.motivo && <p className="text-[13px] text-apoio mt-3">Situação agora: {s.motivo}</p>}
        {ehDono ? (
          <button type="submit" disabled={salvando} className="k-botao k-botao-escuro mt-4">{salvando ? 'Salvando…' : 'Salvar'}</button>
        ) : (
          <p className="text-[13px] text-apoio mt-3">Só o responsável pelo escritório pode mudar isto.</p>
        )}
      </form>
    </section>
  );
}
