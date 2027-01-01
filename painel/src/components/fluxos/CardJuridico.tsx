// A parte jurídica do cartão (E08): peças ligadas e a situação delas, protocolo (pelo Rito ou "por fora") e o
// cadastro do processo a partir do cartão. A API decide quem pode o quê; aqui só se escondem botões inúteis.
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { api, cargoPode, type SessaoRito } from '../../lib/api';
import { Botao, Campo, dataBr, Pilula, Blocos } from '../../ui/kit';
import { corDaPeca, TOM_DA_COR } from '../../lib/semaforo';
import { mensagem } from './Modais';
import { dataDoMomento } from '../../lib/format';

interface PecaDoCard { id: number; titulo: string; situacao: string; aprovada: boolean; aprovada_por: string | null; aprovada_em: string | null; relato_versao: number | null }
interface Resumo {
  pecas: PecaDoCard[];
  protocolos: Array<{ id: number; origem: 'rito' | 'fora'; numero: string; por: string | null; criado_em: string; data_protocolo: string | null; acao_nova: boolean }>;
  anexos: Array<{ id: number; titulo: string }>;
  processo_id: number | null;
}

const SITUACAO: Record<string, string> = { rascunho: 'Rascunho', revisao: 'Em revisão', pronta: 'Aprovada', protocolada: 'Protocolada' };

export function CardJuridico({ cardId, sessao, numeroProcesso, onMudou }: {
  cardId: number; sessao: SessaoRito; numeroProcesso: string; onMudou: () => void;
}) {
  const [dados, setDados] = useState<Resumo | null>(null);
  const [modelos, setModelos] = useState<Array<{ id: number | string; nome: string }>>([]);
  const [modelo, setModelo] = useState('');
  const [protocolo, setProtocolo] = useState({ numero: '', anexo_id: 0, data_protocolo: '' });
  const [acaoNova, setAcaoNova] = useState<boolean | null>(null); // null = o palpite: sem processo ligado, abre um
  const [numero, setNumero] = useState(numeroProcesso);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const pode = (modulo: Parameters<typeof cargoPode>[1], acao: 'ver' | 'criar') => cargoPode(sessao, modulo, acao);
  const advogado = sessao.permissoes.advogado;

  const carregar = useCallback(async () => {
    try { setDados(await api<Resumo>(`/api/cards/${cardId}/juridico`)); } catch (e) { setErro(mensagem(e)); }
  }, [cardId]);
  useEffect(() => { void carregar(); }, [carregar]);
  useEffect(() => {
    api<{ modelos: Array<{ id: number | string; nome: string }> }>('/api/pecas/modelos').then((r) => setModelos(r.modelos)).catch(() => setModelos([]));
  }, []);

  async function fazer(caminho: string, body: unknown, ok: string) {
    setErro(''); setAviso('');
    try {
      const r = await api<{ aviso?: string | null }>(`/api/cards/${cardId}/${caminho}`, { method: 'POST', body });
      await carregar(); onMudou(); setAviso(r.aviso || ok);
    } catch (e) { setErro(mensagem(e)); }
  }
  const abrirPeca = (id: number) => window.dispatchEvent(new CustomEvent('rito:abrir-peca', { detail: id }));

  if (!dados) return erro ? <div className="k-modal-erro" role="alert">{erro}</div> : <Blocos linhas={3} />;
  return (
    <div className="fx-secao">
      {erro && <div className="k-modal-erro" role="alert">{erro}</div>}
      {aviso && <p className="fx-dica" role="status">{aviso}</p>}

      <h3>Peças</h3>
      {!dados.pecas.length && <p className="fx-dica">Nenhuma peça ligada a este cartão.</p>}
      {dados.pecas.map((p) => (
        <div key={p.id} className="fx-item">
          <div>
            <button type="button" className="underline cursor-pointer" onClick={() => abrirPeca(p.id)}>{p.titulo}</button>
            <small>{p.aprovada ? `aprovada por ${p.aprovada_por || 'advogado'}${p.aprovada_em ? ` em ${dataDoMomento(p.aprovada_em)}` : ''}` : 'sem aprovação'}{p.relato_versao ? ` · escrita pela IA a partir do relato, versão ${p.relato_versao}` : ''}</small>
          </div>
          <Pilula tom={TOM_DA_COR[corDaPeca(p.situacao === 'protocolada' ? 'protocolada' : p.aprovada ? 'pronta' : p.situacao)]}>{SITUACAO[p.situacao] || p.situacao}</Pilula>
        </div>
      ))}
      {pode('pecas', 'criar') && (
        <div className="fx-duas">
          <Campo rotulo="Modelo">
            <select value={modelo} onChange={(e) => setModelo(e.target.value)}>
              <option value="">Peça em branco</option>
              {modelos.map((m) => <option key={m.id} value={m.id}>{m.nome}</option>)}
            </select>
          </Campo>
          <div className="k-campo"><span>&nbsp;</span><Botao escuro onClick={() => void fazer('pecas', { modelo: modelo || null }, 'Peça criada. Clique no título para escrever.')}>Criar peça</Botao></div>
        </div>
      )}

      <h3>Protocolo</h3>
      {dados.protocolos.map((p) => (
        <div key={p.id} className="fx-item">
          <div>{p.numero}<small>{p.origem === 'rito' ? 'protocolado pelo Rito' : 'protocolado por fora'}{p.por ? ` por ${p.por}` : ''} em {p.data_protocolo ? dataBr(p.data_protocolo) : dataDoMomento(p.criado_em)} · {p.acao_nova ? 'ação nova' : 'petição em processo existente'}</small></div>
          <Pilula tom="ok">Protocolado</Pilula>
        </div>
      ))}
      {!dados.protocolos.length && <p className="fx-dica">Para protocolar pelo Rito, abra o processo, use “Peticionar” e escolha ali a peça deste cartão. Se o protocolo foi feito fora, registre aqui.</p>}
      {advogado && pode('pecas', 'criar') && (
        <form className="fx-duas" onSubmit={(e: FormEvent) => { e.preventDefault(); void fazer('protocolo', { ...protocolo, data_protocolo: protocolo.data_protocolo || null, acao_nova: acaoNova ?? !dados.processo_id }, 'Protocolo registrado.'); }}>
          <Campo rotulo="Número do protocolo"><input className="k-input" required maxLength={100} value={protocolo.numero} onChange={(e) => setProtocolo({ ...protocolo, numero: e.target.value })} /></Campo>
          <Campo rotulo="Comprovante (anexado na aba Arquivos)">
            <select required value={protocolo.anexo_id || ''} onChange={(e) => setProtocolo({ ...protocolo, anexo_id: Number(e.target.value) })}>
              <option value="">Escolha o arquivo</option>
              {dados.anexos.map((a) => <option key={a.id} value={a.id}>{a.titulo}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Data do protocolo (vazio = hoje)"><input className="k-input" type="date" value={protocolo.data_protocolo} onChange={(e) => setProtocolo({ ...protocolo, data_protocolo: e.target.value })} /></Campo>
          <Campo rotulo="O que foi protocolado">
            <select value={(acaoNova ?? !dados.processo_id) ? 'nova' : 'outra'} onChange={(e) => setAcaoNova(e.target.value === 'nova')}>
              <option value="nova">Ação nova</option>
              <option value="outra">Petição em processo que já existe</option>
            </select>
          </Campo>
          <Botao type="submit">Registrar protocolo feito por fora</Botao>
        </form>
      )}

      {advogado && pode('processos', 'criar') && (
        <>
          <h3>Cadastro do processo</h3>
          <p className="fx-dica">Leva para o cadastro do processo o número, o órgão, a área, o tipo de ação e o valor da causa preenchidos no cartão.</p>
          <div className="fx-duas">
            {!dados.processo_id && <Campo rotulo="Número do processo"><input className="k-input" value={numero} maxLength={40} onChange={(e) => setNumero(e.target.value)} /></Campo>}
            <div className="k-campo"><span>&nbsp;</span>
              <Botao onClick={() => void fazer('processo', numero ? { numero_cnj: numero } : {}, 'Cadastro do processo atualizado e ligado ao cartão.')}>
                {dados.processo_id ? 'Completar o cadastro' : 'Cadastrar o processo'}
              </Botao>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
