// Excluir conversa do WhatsApp (etapa 4): a confirmação, a lixeira e os contatos ignorados. Quem pode excluir, ver e restaurar é a
// API que decide. Nada aqui mexe no celular: a conversa sai só do Rito.
import { useCallback, useEffect, useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import { ErroApi } from '../lib/api';
import { lixeiraApi, type ConferenciaExclusao, type ContatoIgnorado, type ConversaNaLixeira } from '../lib/api-atendimento';
import { frasesDaExclusao, resultadoDaExclusao } from '../lib/lixeira';
import { fusoDoEscritorio } from '../lib/format';
import { Abas, AvisoErro, Blocos, Botao, FalhaAoCarregar, Modal, Vazio } from '../ui/kit';
import { confirmar } from '../ui/perguntas';

const erroMsg = (e: unknown, padrao: string) => (e instanceof ErroApi ? e.message : padrao);
const dia = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { timeZone: fusoDoEscritorio() });

/** "Excluir conversa": diz o que sai, o que fica e que o celular não é tocado. */
export function ConfirmarExclusao({ ids, onFechar, onFeito }: { ids: number[]; onFechar: () => void; onFeito: (texto: string) => void }) {
  const [conf, setConf] = useState<ConferenciaExclusao | null>(null);
  const [ignorar, setIgnorar] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    lixeiraApi.conferir(ids).then(setConf).catch((e) => setErro(erroMsg(e, 'Não foi possível conferir a conversa.')));
  }, []);

  async function excluir() {
    setOcupado(true); setErro(null);
    try {
      const r = await lixeiraApi.excluir(ids, ignorar, conf?.ate_mensagem ?? null);
      if (!r.excluidas && !r.em_andamento) { setErro(r.recusadas[0]?.motivo || 'Nada foi excluído.'); return; }
      onFeito(resultadoDaExclusao(r));
    } catch (e) { setErro(erroMsg(e, 'Não foi possível excluir. Nada foi mudado.')); } finally { setOcupado(false); }
  }

  const f = conf ? frasesDaExclusao(conf) : null;
  return (
    <Modal titulo={ids.length === 1 ? 'Excluir esta conversa do Rito?' : `Excluir ${ids.length} conversas do Rito?`} sub="O celular e o WhatsApp não são tocados: lá a conversa continua igual." onFechar={onFechar} largura={560}
      rodape={<><Botao onClick={onFechar}>Cancelar</Botao><Botao escuro icone={Trash2} disabled={!conf?.conversas || ocupado} onClick={() => void excluir()}>{ocupado ? 'Excluindo…' : 'Excluir'}</Botao></>}>
      <div className="k-form">
        {erro && <AvisoErro texto={erro} />}
        {!f ? !erro && <Blocos linhas={3} tipo="texto" /> : (
          <div className="text-[13px] space-y-3">
            {f.map(([titulo, itens]) => (
              <div key={titulo}>
                <strong>{titulo}</strong>
                <ul className="list-disc pl-5 mt-1 space-y-1">{itens.map((x) => <li key={x}>{x}</li>)}</ul>
              </div>
            ))}
            {conf?.pode_ignorar && (
              <label className="flex items-start gap-2 cursor-pointer border-t border-linha pt-3">
                <input type="checkbox" className="mt-0.5" checked={ignorar} onChange={(e) => setIgnorar(e.target.checked)} />
                <span><strong>Ignorar este contato também</strong><br />O que ele escrever para este número não entra mais no Rito. Fica só a contagem, sem o texto. Dá para desfazer em Lixeira › Ignorados.</span>
              </label>
            )}
          </div>
        )}
      </div>
    </Modal>
  );
}

/** Lixeira e contatos ignorados. O dono vê os do escritório; cada pessoa, os do próprio número pessoal. */
export function LixeiraWhatsapp({ onFechar, onMudou }: { onFechar: () => void; onMudou: () => void }) {
  const [aba, setAba] = useState<'lixeira' | 'ignorados'>('lixeira');
  const [conversas, setConversas] = useState<ConversaNaLixeira[] | null>(null);
  const [ignorados, setIgnorados] = useState<ContatoIgnorado[] | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const [l, i] = await Promise.all([lixeiraApi.listar(), lixeiraApi.ignorados()]);
      setConversas(l.conversas); setIgnorados(i.ignorados); setFalhou(false);
    } catch { setFalhou(true); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  async function fazer(acao: () => Promise<unknown>, falha: string) {
    setOcupado(true); setErro(null);
    try { await acao(); onMudou(); } catch (e) { setErro(erroMsg(e, falha)); } finally { await carregar(); setOcupado(false); }
  }
  async function apagarAgora(c: ConversaNaLixeira) {
    if (!await confirmar({ titulo: 'Apagar agora, de vez?', texto: 'Use quando a própria pessoa pedir. As mensagens e os arquivos desta conversa são apagados do Rito e não dá para desfazer. Nas cópias de segurança o dado ainda fica por até 30 dias. O que já foi para um cartão ou para o Google Drive continua lá.', botao: 'Apagar agora', cancelar: 'Cancelar' })) return;
    await fazer(() => lixeiraApi.apagarAgora(c.id), 'Não foi possível apagar.');
  }

  return (
    <Modal titulo="Lixeira do WhatsApp" sub="Conversas excluídas do Rito. No celular nada muda." onFechar={onFechar} largura={720} semAviso>
      <div className="k-form">
        <Abas valor={aba} onChange={setAba} opcoes={[{ id: 'lixeira', rotulo: 'Lixeira', qtd: conversas?.length }, { id: 'ignorados', rotulo: 'Ignorados', qtd: ignorados?.length }]} />
        {erro && <AvisoErro texto={erro} />}
        {falhou && <FalhaAoCarregar oQue="a lixeira" onTentar={() => void carregar()} />}
        {!conversas || !ignorados ? !falhou && <Blocos linhas={3} /> : aba === 'lixeira' ? (
          <>
            <p className="k-campo-dica">Depois de 30 dias a conversa é apagada de vez. Mesmo depois de apagada, ela ainda fica nas cópias de segurança por até 30 dias. Se a pessoa escrever de novo antes do prazo, a conversa volta sozinha.</p>
            {!conversas.length ? <Vazio icone={Trash2} titulo="A lixeira está vazia" /> : (
              <ul className="divide-y divide-linha">
                {conversas.map((c) => (
                  <li key={c.id} className="py-3 flex flex-wrap items-center gap-2 text-[13px]">
                    <div className="min-w-0 flex-1 basis-60">
                      <strong className="block truncate">{c.cliente_nome || c.nome || (c.numero ? `+${c.numero}` : 'Contato')}</strong>
                      <span className="text-apoio">
                        {[c.canal === 'instagram' ? 'Instagram' : c.numero_nome, c.mensagens === 1 ? '1 mensagem' : `${c.mensagens} mensagens`,
                          `excluída em ${dia(c.excluida_em)}${c.excluida_por_nome ? ` por ${c.excluida_por_nome}` : ''}`, `apaga de vez em ${dia(c.apagar_em)}`].filter(Boolean).join(' · ')}
                      </span>
                    </div>
                    <Botao className="k-botao-mini" icone={RotateCcw} disabled={ocupado} onClick={() => void fazer(() => lixeiraApi.restaurar(c.id), 'Não foi possível restaurar.')}>Restaurar</Botao>
                    <Botao className="k-botao-mini" icone={Trash2} disabled={ocupado} onClick={() => void apagarAgora(c)}>Apagar agora</Botao>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <p className="k-campo-dica">O que estes contatos escrevem para o número não entra no Rito: fica só a contagem, sem o texto. Quem vira cliente ou contato do escritório sai desta lista sozinho.</p>
            {!ignorados.length ? <Vazio titulo="Nenhum contato ignorado" /> : (
              <ul className="divide-y divide-linha">
                {ignorados.map((i) => (
                  <li key={i.id} className="py-3 flex flex-wrap items-center gap-2 text-[13px]">
                    <div className="min-w-0 flex-1 basis-60">
                      <strong className="block truncate">{i.nome || (i.numero ? `+${i.numero}` : 'Contato')}</strong>
                      <span className="text-apoio">{[i.numero_nome, i.mensagens === 1 ? '1 mensagem ignorada' : `${i.mensagens} mensagens ignoradas`, i.ultima_em ? `última em ${dia(i.ultima_em)}` : null].filter(Boolean).join(' · ')}</span>
                    </div>
                    <Botao className="k-botao-mini" icone={RotateCcw} disabled={ocupado} onClick={() => void fazer(() => lixeiraApi.desfazerIgnorado(i.id), 'Não foi possível desfazer.')}>Desfazer</Botao>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
    </Modal>
  );
}
