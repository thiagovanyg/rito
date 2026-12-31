// Configurações › CRM e contratos (só o dono): onde nasce o lead que chega pelo WhatsApp e pelos anúncios, quem recebe
// primeiro (rodízio) e o ZapSign (chave, modelo do contrato e como as variáveis se preenchem a partir do cartão).
import { useEffect, useState } from 'react';
import { Check, Copy, RefreshCw, Plus, Trash2 } from 'lucide-react';
import { ativacaoApi, crmApi, type ConfigAtivacao, type ConfigCrm, type ConfigZapsign, type NumeroComDestino } from '../lib/api-crm';
import { automacoesApi, type Opcoes } from '../lib/api-automacoes';
import { Botao, Campo, Blocos } from '../ui/kit';
import { mensagem } from '../components/fluxos/Modais';
import { ListasDeDocumentos } from '../components/ListasDeDocumentos';
import { erroNasListas, limpar } from '../lib/listas-documentos';

const CAIXA = 'k-cartao gap-3';
const ROTULO_CAMPOS: Array<[string, string, string]> = [
  ['status', 'Situação do contrato', 'Recebe “Link enviado” e depois “Contrato assinado”.'],
  ['link', 'Link de assinatura', 'O link que o cliente abre para assinar.'],
  ['documento', 'Código do documento no ZapSign', 'Uso do sistema: liga o aviso do ZapSign ao cartão.'],
  ['assinado', 'Link do PDF assinado (opcional)', 'Endereço do PDF assinado guardado no Rito.'],
  ['telefone', 'Telefone do cliente', 'Vai ao ZapSign junto com o contrato.'],
  ['email', 'E-mail do cliente (opcional)', 'Vai ao ZapSign junto com o contrato.'],
];

export function AbaCrmContratos() {
  const [base, setBase] = useState<Opcoes | null>(null);
  const [crm, setCrm] = useState<ConfigCrm | null>(null);
  const [zap, setZap] = useState<ConfigZapsign | null>(null);
  const [ativ, setAtiv] = useState<ConfigAtivacao | null>(null);
  const [token, setToken] = useState('');
  const [proprios, setProprios] = useState<NumeroComDestino[]>([]);
  const [modelos, setModelos] = useState<Array<{ token: string; nome: string }>>([]);
  const [msg, setMsg] = useState<{ tom: 'ok' | 'erro'; texto: string } | null>(null);
  const [copiado, setCopiado] = useState(false);

  useEffect(() => {
    automacoesApi.opcoes().then(setBase).catch(() => undefined);
    crmApi.config().then((r) => { setCrm(r.config); setProprios(r.numeros ?? []); }).catch((e) => setMsg({ tom: 'erro', texto: mensagem(e) }));
    ativacaoApi.config().then((r) => setAtiv(r.config)).catch((e) => setMsg({ tom: 'erro', texto: mensagem(e) }));
    crmApi.zapsign().then((r) => setZap(r.config)).catch((e) => setMsg({ tom: 'erro', texto: mensagem(e) }));
  }, []);

  async function salvarCrm() {
    if (!crm) return;
    setMsg(null);
    try {
      setCrm((await crmApi.salvarConfig(crm)).config);
      setProprios((await crmApi.config()).numeros ?? []); // quem usa o geral pode ter mudado de lugar
      setMsg({ tom: 'ok', texto: 'CRM salvo.' });
    } catch (e) { setMsg({ tom: 'erro', texto: mensagem(e) }); }
  }
  async function salvarZap(extra: Record<string, unknown> = {}) {
    if (!zap) return;
    setMsg(null);
    try {
      const r = await crmApi.salvarZapsign({ modo: zap.modo, modelo_id: zap.modelo_id || '', variaveis: zap.variaveis, campos: zap.campos, ...(token ? { token } : {}), ...extra });
      setZap(r.config); setToken(''); setMsg({ tom: 'ok', texto: 'ZapSign salvo.' });
    } catch (e) { setMsg({ tom: 'erro', texto: mensagem(e) }); }
  }
  async function buscarModelos() {
    setMsg(null);
    try { setModelos((await crmApi.modelos()).modelos); } catch (e) { setMsg({ tom: 'erro', texto: mensagem(e) }); }
  }
  async function salvarAtivacao() {
    if (!ativ) return;
    const erro = erroNasListas(ativ.listas);
    if (erro) { setMsg({ tom: 'erro', texto: erro }); return; }
    setMsg(null);
    try { setAtiv((await ativacaoApi.salvar({ ...ativ, listas: limpar(ativ.listas) })).config); setMsg({ tom: 'ok', texto: 'Ativação salva.' }); } catch (e) { setMsg({ tom: 'erro', texto: mensagem(e) }); }
  }
  if (!crm || !zap || !base || !ativ) return msg?.texto ? <p className="fx-dica">{msg.texto}</p> : <Blocos linhas={4} />;
  const fluxos = base.fluxos.filter((f) => f.ativo);
  const campos = base.campos;
  const pessoas = base.membros;
  const fluxo = fluxos.find((f) => f.id === crm.fluxo_id);
  const seletorCampo = (valor: string, aoMudar: (v: string) => void, tipos?: string[]) => (
    <select value={valor} onChange={(e) => aoMudar(e.target.value)}>
      <option value="">— nenhum —</option>
      {campos.filter((c) => !tipos || tipos.includes(c.tipo)).map((c) => <option key={c.chave} value={c.chave}>{c.rotulo}</option>)}
    </select>
  );

  return (
    <div className="space-y-4">
      {msg && <div className={msg.tom === 'ok' ? 'k-texto-ok' : 'k-modal-erro'} role={msg.tom === 'ok' ? 'status' : 'alert'}>{msg.texto}</div>}

      <section className={CAIXA}>
        <h3 className="font-medium">Leads do WhatsApp e dos anúncios</h3>
        <p className="k-campo-dica">Quando alguém que ainda não é cliente escreve para um dos números (ou chega um lead dos anúncios), o Rito cria um cartão na fase escolhida e entrega para a próxima pessoa do rodízio. O número pessoal nunca cria cartão sozinho.</p>
        <p className="k-campo-dica">Este é o <b>destino geral</b>. Cada número pode ter o próprio, em Atendimento › Números do escritório{proprios.length ? ':' : '; hoje nenhum tem.'}</p>
        {proprios.length > 0 && (
          <ul className="k-campo-dica list-disc pl-5">
            {proprios.map((n) => <li key={n.id}><b>{n.nome}</b>: {n.aviso || (n.cria && n.onde ? `entra em ${n.onde}` : 'não cria cartão sozinho')}</li>)}
          </ul>
        )}
        <label className="flex items-center gap-2 text-[14px]"><input type="checkbox" checked={crm.ativo} onChange={(e) => setCrm({ ...crm, ativo: e.target.checked })} />Criar cartão sozinho para cada lead novo</label>
        <div className="grid grid-cols-2 gap-3">
          <Campo rotulo="Quadro do CRM">
            <select value={crm.fluxo_id ?? ''} onChange={(e) => setCrm({ ...crm, fluxo_id: Number(e.target.value) || null, fase_id: null })}>
              <option value="">— escolha —</option>{fluxos.map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Fase onde o lead nasce">
            <select value={crm.fase_id ?? ''} onChange={(e) => setCrm({ ...crm, fase_id: Number(e.target.value) || null })} disabled={!fluxo}>
              <option value="">a primeira fase</option>{fluxo?.fases.filter((f) => f.ativo).map((f) => <option key={f.id} value={f.id}>{f.nome}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Campo do telefone no cartão">{seletorCampo(crm.campo_telefone, (v) => setCrm({ ...crm, campo_telefone: v || 'whatsapp' }), ['telefone'])}</Campo>
          <Campo rotulo="Campo da origem do lead (opcional)">{seletorCampo(crm.campo_origem || '', (v) => setCrm({ ...crm, campo_origem: v || null }))}</Campo>
        </div>
        <div className="k-campo">
          <span>Rodízio: quem recebe os leads, na ordem</span>
          <div className="k-especiais k-especiais-linha">
            {pessoas.map((p) => {
              const on = crm.rodizio_ids.includes(p.id);
              return (
                <button key={p.id} type="button" data-ativo={on} onClick={() => setCrm({ ...crm, rodizio_ids: on ? crm.rodizio_ids.filter((x) => x !== p.id) : [...crm.rodizio_ids, p.id] })}>
                  <span className="k-marca" data-ativo={on}>{on && <Check className="w-3.5 h-3.5" strokeWidth={2.4} />}</span><span><b>{p.nome}</b></span>
                </button>
              );
            })}
          </div>
          <small className="k-campo-dica">Sem ninguém marcado, o cartão nasce sem responsável.</small>
        </div>
        <div><Botao escuro onClick={() => void salvarCrm()}>Salvar CRM</Botao></div>
      </section>

      <section className={CAIXA}>
        <h3 className="font-medium">Ativação do cliente</h3>
        <p className="k-campo-dica">Quando o contrato é assinado, as automações do quadro do CRM levam o cartão para a Ativação, cadastram o cliente e o caso (sem repetir o CPF) e pedem os documentos certos. Aqui você diz de onde ler os dados no cartão e quais documentos pedir para cada tipo de ação.</p>
        <div className="grid grid-cols-2 gap-3">
          <Campo rotulo="Campo do nome (vazio: título do cartão)">{seletorCampo(ativ.campo_nome || '', (v) => setAtiv({ ...ativ, campo_nome: v || null }), ['texto_curto'])}</Campo>
          <Campo rotulo="Campo que diz se é pessoa física ou jurídica (opcional)">{seletorCampo(ativ.campo_tipo_cliente || '', (v) => setAtiv({ ...ativ, campo_tipo_cliente: v || null }), ['opcoes', 'selecao'])}</Campo>
          <Campo rotulo="Campo do CPF">{seletorCampo(ativ.campo_cpf, (v) => setAtiv({ ...ativ, campo_cpf: v || 'cpf' }))}</Campo>
          <Campo rotulo="Campo do CNPJ (se for separado)">{seletorCampo(ativ.campo_cnpj || '', (v) => setAtiv({ ...ativ, campo_cnpj: v || null }), ['cnpj', 'cpf_cnpj', 'texto_curto'])}</Campo>
          <Campo rotulo="Campo do telefone">{seletorCampo(ativ.campo_telefone, (v) => setAtiv({ ...ativ, campo_telefone: v || 'whatsapp' }))}</Campo>
          <Campo rotulo="Campo do e-mail (opcional)">{seletorCampo(ativ.campo_email || '', (v) => setAtiv({ ...ativ, campo_email: v || null }))}</Campo>
          <Campo rotulo="Campo do tipo de ação (ex.: Trabalhista)">{seletorCampo(ativ.campo_tipo_acao || '', (v) => setAtiv({ ...ativ, campo_tipo_acao: v || null }))}</Campo>
          <Campo rotulo="Campo que recebe a lista do que falta (opcional)">{seletorCampo(ativ.campo_documentos || '', (v) => setAtiv({ ...ativ, campo_documentos: v || null }), ['texto_longo', 'texto_curto'])}</Campo>
        </div>
        <ListasDeDocumentos listas={ativ.listas} tiposDeAcao={campos.find((c) => c.chave === ativ.campo_tipo_acao)?.opcoes?.lista || []} onMudar={(listas) => setAtiv({ ...ativ, listas })} />
        <div><Botao escuro onClick={() => void salvarAtivacao()}>Salvar Ativação</Botao></div>
      </section>

      <section className={CAIXA}>
        <h3 className="font-medium">ZapSign (contratos)</h3>
        <p className="k-campo-dica">O Rito gera o contrato direto no ZapSign, a partir de um modelo seu. Quem manda o link ao cliente é o Rito (por uma automação de WhatsApp). Comece no modo simulado: nada sai do servidor.</p>
        <div className="k-campo">
          <span>Modo</span>
          <div className="k-abas">
            {([['simulado', 'Simulado (teste)'], ['sandbox', 'Sandbox do ZapSign'], ['producao', 'Produção']] as const).map(([id, nome]) => (
              <button key={id} type="button" data-ativo={zap.modo === id} onClick={() => setZap({ ...zap, modo: id })}>{nome}</button>
            ))}
          </div>
          <small className="k-campo-dica">{zap.modo === 'producao' ? 'Contratos com validade jurídica (exige plano com API no ZapSign).' : zap.modo === 'sandbox' ? 'Ambiente de testes do ZapSign: contratos sem validade jurídica. Use a chave do sandbox.' : 'Nada é enviado ao ZapSign. Dá para testar o caminho inteiro e “assinar” de mentira no cartão.'}</small>
        </div>
        {zap.modo !== 'simulado' && (
          <Campo rotulo={zap.token.definido ? `Chave da API (guardada ••••${zap.token.fim || ''}; digite só para trocar)` : 'Chave da API do ZapSign'}>
            <input className="k-input" type="password" autoComplete="off" value={token} onChange={(e) => setToken(e.target.value)} />
          </Campo>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Campo rotulo="Código do modelo do contrato (DOCX)">
            <input className="k-input" value={zap.modelo_id || ''} onChange={(e) => setZap({ ...zap, modelo_id: e.target.value })} placeholder={zap.modo === 'simulado' ? 'qualquer texto, ex.: modelo-1' : 'código do modelo no ZapSign'} />
          </Campo>
          <div className="self-end"><Botao icone={RefreshCw} onClick={() => void buscarModelos()}>Ver meus modelos</Botao></div>
        </div>
        {modelos.length > 0 && (
          <div className="k-especiais">
            {modelos.map((m) => <button key={m.token} type="button" onClick={() => setZap({ ...zap, modelo_id: m.token })}><span><b>{m.nome || 'Modelo'}</b> <small>{m.token}</small></span></button>)}
          </div>
        )}
        <div className="k-campo">
          <span>Variáveis do modelo</span>
          <small className="k-campo-dica">À esquerda, o nome como está no modelo do ZapSign (ex.: {'{{NOME COMPLETO}}'}). À direita, o que entra: use {'{{card.titulo}}'} ou {'{{campo.cpf}}'} (a chave do campo do cartão).</small>
          {zap.variaveis.map((v, i) => (
            <div key={i} className="fx-linha">
              <input className="k-input" aria-label="Variável do modelo" value={v.de} placeholder="{{NOME COMPLETO}}" onChange={(e) => setZap({ ...zap, variaveis: zap.variaveis.map((x, n) => (n === i ? { ...x, de: e.target.value } : x)) })} />
              <input className="k-input" aria-label="Valor" value={v.valor} placeholder="{{card.titulo}}" onChange={(e) => setZap({ ...zap, variaveis: zap.variaveis.map((x, n) => (n === i ? { ...x, valor: e.target.value } : x)) })} />
              <button type="button" className="sl-icone-btn" aria-label="Tirar variável" onClick={() => setZap({ ...zap, variaveis: zap.variaveis.filter((_, n) => n !== i) })}><Trash2 className="w-4 h-4" /></button>
            </div>
          ))}
          <div><Botao icone={Plus} onClick={() => setZap({ ...zap, variaveis: [...zap.variaveis, { de: '', valor: '' }] })}>Variável</Botao></div>
        </div>
        <div className="k-campo">
          <span>Campos do cartão que o ZapSign preenche e lê</span>
          <div className="grid grid-cols-2 gap-3">
            {ROTULO_CAMPOS.map(([chave, rotulo, dica]) => (
              <Campo key={chave} rotulo={rotulo}>
                {seletorCampo(zap.campos[chave] || '', (v) => setZap({ ...zap, campos: { ...zap.campos, [chave]: v } }))}
                <small className="k-campo-dica">{dica}</small>
              </Campo>
            ))}
            <Campo rotulo="Texto da situação ao gerar"><input className="k-input" value={zap.campos.status_enviado || ''} onChange={(e) => setZap({ ...zap, campos: { ...zap.campos, status_enviado: e.target.value } })} /></Campo>
            <Campo rotulo="Texto da situação ao assinar"><input className="k-input" value={zap.campos.status_assinado || ''} onChange={(e) => setZap({ ...zap, campos: { ...zap.campos, status_assinado: e.target.value } })} /></Campo>
          </div>
        </div>
        <div><Botao escuro onClick={() => void salvarZap()}>Salvar ZapSign</Botao></div>
        {zap.webhook && (
          <div className="k-campo">
            <span>Endereço que o ZapSign deve chamar quando o contrato for assinado, recusado ou vencer</span>
            <div className="fx-linha">
              <input className="k-input" readOnly value={zap.webhook} onFocus={(e) => e.target.select()} />
              <Botao icone={copiado ? Check : Copy} onClick={() => { void navigator.clipboard.writeText(zap.webhook as string); setCopiado(true); }}>{copiado ? 'Copiado' : 'Copiar'}</Botao>
              <Botao icone={RefreshCw} onClick={() => { void crmApi.trocarEndereco().then((r) => { setZap(r.config); setMsg({ tom: 'ok', texto: 'Endereço trocado: cadastre o novo no ZapSign.' }); }).catch((e) => setMsg({ tom: 'erro', texto: mensagem(e) })); }}>Trocar</Botao>
            </div>
            <small className="k-campo-dica">No ZapSign: Configurações › Integrações › Webhooks, tipo “Assinado” (e “Recusado”, se quiser). O endereço é secreto: quem o souber consegue avisar o Rito.</small>
          </div>
        )}
      </section>
    </div>
  );
}
