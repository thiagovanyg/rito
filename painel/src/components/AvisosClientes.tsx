import { useCallback, useEffect, useState } from 'react';
import { Check, Loader2, Trash2 } from 'lucide-react';
import { ErroApi } from '../lib/api';
import { cerebroApi, type AvisoCliente, type ModoAviso } from '../lib/api-cerebro';
import { Modal } from '../ui/kit';

const SITUACAO: Record<AvisoCliente['situacao'], { rotulo: string; tom: string }> = {
  revisao: { rotulo: 'Esperando revisão', tom: 'bg-amarelo/10 text-amarelo' },
  pendente: { rotulo: 'Na fila', tom: 'bg-azul/10 text-azul' },
  enviada: { rotulo: 'Enviado', tom: 'bg-verde/10 text-verde' },
  cancelada: { rotulo: 'Cancelado', tom: 'bg-recuo text-apoio' },
  incerta: { rotulo: 'Envio não confirmado', tom: 'bg-amarelo/10 text-amarelo' },
  erro: { rotulo: 'Erro', tom: 'bg-vermelho/10 text-vermelho' },
};
const MODOS: Array<{ id: ModoAviso; rotulo: string; ajuda: string }> = [
  { id: 'automatico', rotulo: 'Automático', ajuda: 'O aviso sai pela fila da secretaria (no horário permitido).' },
  { id: 'revisar', rotulo: 'Revisar antes', ajuda: 'O aviso espera um advogado aprovar (pode editar o texto).' },
  { id: 'desligado', rotulo: 'Desligado', ajuda: 'Nenhum aviso automático.' },
];

// Avisos de novidade do processo ao cliente vinculado (src/cerebro.js): modo, revisão e histórico.
export function AvisosClientes({ podeMudarModo, onFechar }: { podeMudarModo: boolean; onFechar: () => void }) {
  const [avisos, setAvisos] = useState<AvisoCliente[]>([]);
  const [modo, setModo] = useState<ModoAviso | null>(null);
  const [editando, setEditando] = useState<Record<number, string>>({});
  const [ocupado, setOcupado] = useState<number | 'modo' | null>(null);
  const [erro, setErro] = useState<string | null>(null);

  const carregar = useCallback(async () => {
    try {
      const [a, c] = await Promise.all([cerebroApi.avisos(), cerebroApi.config()]);
      setAvisos(a.avisos);
      setModo(c.config.atualizar_cliente?.modo ?? 'automatico');
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Erro ao carregar os avisos.');
    }
  }, []);
  useEffect(() => {
    void carregar();
  }, [carregar]);

  async function mudarModo(m: ModoAviso) {
    setOcupado('modo');
    try {
      const r = await cerebroApi.definirModo(m);
      setModo(r.config.atualizar_cliente.modo);
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Erro ao mudar o modo.');
    } finally {
      setOcupado(null);
    }
  }

  async function decidir(a: AvisoCliente, acao: 'aprovar' | 'descartar') {
    setOcupado(a.id);
    setErro(null);
    try {
      if (acao === 'aprovar') await cerebroApi.aprovar(a.id, editando[a.id] !== undefined && editando[a.id] !== a.texto ? editando[a.id] : undefined);
      else await cerebroApi.descartar(a.id);
      await carregar();
    } catch (e) {
      setErro(e instanceof ErroApi ? e.message : 'Não foi possível concluir.');
    } finally {
      setOcupado(null);
    }
  }

  return (
    <Modal titulo="Avisos aos clientes" sub="Quando chega citação, audiência, decisão, sentença, acórdão, trânsito ou baixa, o cliente vinculado recebe o que aconteceu em palavras simples (sem prazo, valor nem opinião). Só para quem autorizou mensagens e tem a consulta do processo liberada." onFechar={onFechar} largura={680}>
      <div className="space-y-4">
        <div className="flex-1 space-y-3 overflow-y-auto p-6">
          {erro && <div className="rounded-[var(--rito-canto)] border border-vermelho/30 bg-vermelho/10 px-3 py-2 text-[13px] text-vermelho">{erro}</div>}
          <div className="flex flex-wrap gap-2">
            {MODOS.map((m) => (
              <button
                key={m.id}
                type="button"
                disabled={!podeMudarModo || ocupado === 'modo'}
                title={m.ajuda}
                onClick={() => void mudarModo(m.id)}
                className={`rounded-[var(--rito-canto)] px-3 py-1.5 text-[13px] font-medium transition cursor-pointer disabled:cursor-default ${
                  modo === m.id ? 'bg-botao text-botao-letra' : 'border border-contorno bg-solido text-tinta hover:bg-recuo'
                }`}
              >
                {m.rotulo}
              </button>
            ))}
          </div>
          <p className="text-[13px] text-apoio">{MODOS.find((m) => m.id === modo)?.ajuda}{!podeMudarModo && ' Só o responsável pelo escritório muda o modo.'}</p>

          {avisos.length === 0 && <p className="text-[13px] text-apoio">Nenhum aviso ainda.</p>}
          {avisos.map((a) => (
            <div key={a.id} className="space-y-2 rounded-[var(--rito-canto)] border border-linha p-3.5">
              <div className="flex flex-wrap items-center gap-2 text-[13px]">
                <span className={`rounded-[var(--rito-canto-etiqueta)] px-2 py-0.5 font-semibold ${SITUACAO[a.situacao].tom}`}>{SITUACAO[a.situacao].rotulo}</span>
                <b className="text-tinta">{a.cliente_nome || 'Cliente'}</b>
                <span className="text-apoio">processo {a.numero_cnj}</span>
              </div>
              {a.situacao === 'revisao' ? (
                <textarea
                  rows={6}
                  value={editando[a.id] ?? a.texto}
                  onChange={(e) => setEditando((x) => ({ ...x, [a.id]: e.target.value }))}
                  className="w-full resize-y rounded-[var(--rito-canto)] border border-contorno bg-recuo px-3 py-2 text-[13px] text-tinta focus:border-tinta focus:outline-none"
                />
              ) : (
                <p className="whitespace-pre-line text-[13px] text-tinta">{a.texto}</p>
              )}
              {a.erro && <p className="text-[13px] text-apoio">{a.erro}</p>}
              {a.situacao === 'revisao' && (
                <div className="flex justify-end gap-2">
                  <button
                    type="button"
                    disabled={ocupado === a.id}
                    onClick={() => void decidir(a, 'descartar')}
                    className="k-botao k-botao-mini"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Descartar
                  </button>
                  <button
                    type="button"
                    disabled={ocupado === a.id}
                    onClick={() => void decidir(a, 'aprovar')}
                    className="k-botao k-botao-escuro k-botao-mini"
                  >
                    {ocupado === a.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />} Aprovar e enviar
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}
