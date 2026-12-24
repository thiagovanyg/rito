// Bases (E09): campos personalizados de clientes e processos, importação do Infinitum e busca de processos pela OAB.
import { useCallback, useEffect, useRef, useState } from 'react';
import { basesApi, type AlvoBase, type BuscaOab, type PreviaImportacao } from '../lib/api-bases';
import type { CampoFluxo, TipoCampo } from '../lib/api-fluxos';
import { NOMES_TIPOS, TIPOS_COM_LISTA } from '../lib/fluxos';
import { hojeIso, somarDiasIso } from '../lib/format';
import type { SessaoRito } from '../lib/api';
import { Abas, Botao, Grupo, Pilula, Vazio } from '../ui/kit';

const falhou = (e: unknown) => (e instanceof Error ? e.message : 'Não foi possível.');
type Aba = 'oab' | 'campos' | 'importar';
const TIPOS_BASE: TipoCampo[] = ['texto_curto', 'texto_longo', 'selecao', 'data', 'numero', 'moeda', 'telefone', 'email', 'link', 'cpf_cnpj', 'declaracao'];
const dataBr = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

export function PaginaBases({ sessao }: { sessao: SessaoRito }) {
  const dono = sessao.usuario.papel === 'dono';
  const [aba, setAba] = useState<Aba>('oab');
  const opcoes: Array<{ id: Aba; rotulo: string }> = [{ id: 'oab', rotulo: 'Buscar processos pela OAB' }, { id: 'campos', rotulo: 'Campos de clientes e processos' }];
  if (dono) opcoes.push({ id: 'importar', rotulo: 'Importar do Infinitum' });
  return (
    <div className="space-y-4">
      <h1 className="text-2xl font-semibold">Bases de clientes e processos</h1>
      <Abas opcoes={opcoes} valor={aba} onChange={setAba} />
      {aba === 'oab' && <BuscaPorOab />}
      {aba === 'campos' && <CamposDasBases />}
      {aba === 'importar' && dono && <ImportarInfinitum />}
    </div>
  );
}

// ---------- busca pela OAB ----------
function BuscaPorOab() {
  const hoje = hojeIso();
  const [numero, setNumero] = useState('');
  const [uf, setUf] = useState('AM');
  const [fim, setFim] = useState(hoje);
  const [inicio, setInicio] = useState(somarDiasIso(hoje, -365));
  const [busca, setBusca] = useState<BuscaOab | null>(null);
  // processos juntados de várias buscas (ano a ano), por número
  const [achados, setAchados] = useState<Map<string, NonNullable<BuscaOab['processos']>[number]>>(new Map());
  const [marcados, setMarcados] = useState<Set<string>>(new Set());
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [anos, setAnos] = useState<string[]>([]);
  const guardada = useRef<string | null>(null);

  const absorver = useCallback((b: BuscaOab) => {
    if (b.estado !== 'pronta' || guardada.current === b.id) return;
    guardada.current = b.id;
    setAchados((antes) => {
      const novo = new Map(antes);
      for (const p of b.processos ?? []) {
        const velho = novo.get(p.numero_limpo);
        novo.set(p.numero_limpo, velho ? { ...p, publicacoes: velho.publicacoes + p.publicacoes, ultima: (velho.ultima || '') > (p.ultima || '') ? velho.ultima : p.ultima } : p);
      }
      return novo;
    });
    setAnos((a) => [...a, `${dataBr(b.periodo.inicio)} a ${dataBr(b.periodo.fim)}: ${b.processos?.length ?? 0} processo(s)`]);
  }, []);

  // voltou para a tela com uma busca em andamento ou pronta (fica na memória do servidor por 1 hora)
  useEffect(() => {
    basesApi.busca().then((r) => { if (r.busca) { setBusca(r.busca); setNumero(r.busca.oab.numero); setUf(r.busca.oab.uf); absorver(r.busca); } }).catch(() => {});
  }, [absorver]);

  useEffect(() => {
    if (!busca || busca.estado !== 'buscando') return;
    const t = setInterval(() => {
      basesApi.busca().then((r) => { if (r.busca) { setBusca(r.busca); absorver(r.busca); } }).catch((e) => setErro(falhou(e)));
    }, 2000);
    return () => clearInterval(t);
  }, [busca, absorver]);

  const iniciar = async (i: string, f: string, limpar: boolean) => {
    setErro(''); setAviso('');
    try {
      if (limpar) { setAchados(new Map()); setMarcados(new Set()); setAnos([]); }
      const r = await basesApi.buscarOab({ numero, uf, inicio: i, fim: f });
      setBusca(r.busca);
    } catch (e) { setErro(falhou(e)); }
  };

  const lista = [...achados.values()].sort((a, b) => (b.ultima || '').localeCompare(a.ultima || ''));
  const novos = lista.filter((p) => !p.ja_cadastrado);
  const alternar = (n: string) => setMarcados((m) => { const x = new Set(m); if (x.has(n)) x.delete(n); else x.add(n); return x; });
  const cadastrar = async () => {
    setErro(''); setAviso('');
    try {
      const r = await basesApi.cadastrarDaBusca([...marcados]);
      setAviso(`${r.cadastrados.length} processo(s) cadastrado(s)${r.repetidos.length ? `; ${r.repetidos.length} já existia(m)` : ''}. Eles passam a ser acompanhados pelo DataJud.`);
      setAchados((a) => { const n = new Map(a); for (const x of r.cadastrados) { const p = n.get(x.numero); if (p) n.set(x.numero, { ...p, ja_cadastrado: true }); } return n; });
      setMarcados(new Set());
    } catch (e) { setErro(falhou(e)); }
  };
  const buscando = busca?.estado === 'buscando';

  return (
    <Grupo titulo="Buscar processos pela OAB">
      <div className="k-aviso mb-3" data-tom="alerta">
        Esta busca só encontra processos que <strong>tiveram publicação com esta OAB no período pesquisado</strong>. Processo parado, ou que
        ainda não teve intimação, não aparece. Para ir mais longe no tempo, use “Buscar o ano anterior”: dá para repetir ano a ano, até onde o
        DJEN tiver dados. O que ficar de fora entra pela importação do Infinitum (outra aba). A consulta usa só o DJEN, fonte pública do CNJ, e
        respeita o limite de consultas dele: por isso pode levar alguns minutos.
      </div>
      <div className="flex flex-wrap items-end gap-3 mb-3">
        <label className="text-xs">Número da OAB<input className="k-input block" value={numero} onChange={(e) => setNumero(e.target.value)} inputMode="numeric" placeholder="12345" /></label>
        <label className="text-xs">UF<input className="k-input block w-16" value={uf} maxLength={2} onChange={(e) => setUf(e.target.value.toUpperCase())} /></label>
        <label className="text-xs">De<input type="date" className="k-input block" value={inicio} max={fim} onChange={(e) => setInicio(e.target.value)} /></label>
        <label className="text-xs">Até<input type="date" className="k-input block" value={fim} max={hoje} onChange={(e) => setFim(e.target.value)} /></label>
        <Botao escuro disabled={buscando || !numero} onClick={() => void iniciar(inicio, fim, true)}>{buscando ? 'Buscando…' : 'Buscar'}</Botao>
      </div>
      <p className="text-xs mb-3">No máximo 12 meses por busca.</p>
      {erro && <div className="k-aviso mb-3" data-tom="urgente">{erro}</div>}
      {aviso && <div className="k-aviso mb-3" data-tom="ok">{aviso}</div>}
      {busca?.estado === 'erro' && <div className="k-aviso mb-3" data-tom="urgente">O DJEN não respondeu: {busca.erro} Tente de novo daqui a pouco.</div>}
      {anos.length > 0 && <ul className="text-xs mb-3 list-disc pl-5">{anos.map((a) => <li key={a}>{a}</li>)}</ul>}
      {busca?.estado === 'pronta' && busca.completo === false && (
        <div className="k-aviso mb-3" data-tom="alerta">Havia publicações demais neste período e o DJEN entrega até um limite: pode haver processos que não vieram. Busque em períodos menores.</div>
      )}
      {busca?.estado === 'pronta' && busca.oab_monitorada === false && (
        <p className="text-xs mb-3">Esta OAB ainda não está no Monitoramento. Cadastre-a lá para receber as publicações novas daqui para frente.</p>
      )}
      {lista.length > 0 ? (
        <>
          <div className="flex flex-wrap items-center gap-2 mb-2">
            <Botao onClick={() => setMarcados(new Set(novos.map((p) => p.numero_limpo)))}>Marcar todos os novos ({novos.length})</Botao>
            <Botao escuro disabled={!marcados.size} onClick={() => void cadastrar()}>Cadastrar {marcados.size || ''} marcado(s)</Botao>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead><tr className="text-left"><th className="p-1" /><th className="p-1">Processo</th><th className="p-1">Tribunal e vara</th><th className="p-1">Classe</th><th className="p-1">Publicações</th><th className="p-1">Última</th><th className="p-1" /></tr></thead>
              <tbody>{lista.map((p) => (
                <tr key={p.numero_limpo} className="border-t border-black/5">
                  <td className="p-1"><input type="checkbox" disabled={p.ja_cadastrado} checked={marcados.has(p.numero_limpo)} onChange={() => alternar(p.numero_limpo)} aria-label={`Marcar ${p.numero_cnj}`} /></td>
                  <td className="p-1 font-mono">{p.numero_cnj}</td>
                  <td className="p-1">{[p.tribunal, p.orgao].filter(Boolean).join(' · ')}</td>
                  <td className="p-1">{p.classe}</td>
                  <td className="p-1">{p.publicacoes}</td>
                  <td className="p-1">{p.ultima ? dataBr(p.ultima) : ''}</td>
                  <td className="p-1">{p.ja_cadastrado && <Pilula tom="ok">já cadastrado</Pilula>}</td>
                </tr>))}</tbody>
            </table>
          </div>
        </>
      ) : busca?.estado === 'pronta' ? <Vazio titulo="Nenhum processo com publicação nesse período">Tente o ano anterior ou confira o número e a UF da OAB.</Vazio> : null}
      {busca?.estado === 'pronta' && busca.anterior && (
        <div className="mt-3">
          <Botao onClick={() => { setInicio(busca.anterior!.inicio); setFim(busca.anterior!.fim); void iniciar(busca.anterior!.inicio, busca.anterior!.fim, false); }}>
            Buscar o ano anterior ({dataBr(busca.anterior.inicio)} a {dataBr(busca.anterior.fim)})
          </Botao>
        </div>
      )}
    </Grupo>
  );
}

// ---------- campos ----------
function CamposDasBases() {
  const [alvo, setAlvo] = useState<AlvoBase>('cliente');
  const [campos, setCampos] = useState<CampoFluxo[]>([]);
  const [rotulo, setRotulo] = useState('');
  const [tipo, setTipo] = useState<TipoCampo>('texto_curto');
  const [lista, setLista] = useState('');
  const [erro, setErro] = useState('');
  const carregar = useCallback(() => { basesApi.camposDoCatalogo(alvo).then((r) => setCampos(r.campos)).catch((e) => setErro(falhou(e))); }, [alvo]);
  useEffect(() => { carregar(); }, [carregar]);
  const criar = async () => {
    setErro('');
    try {
      await basesApi.criarCampo({ rotulo, tipo, alvo, opcoes: TIPOS_COM_LISTA.includes(tipo) ? { lista: lista.split('\n').map((x) => x.trim()).filter(Boolean) } : undefined });
      setRotulo(''); setLista(''); carregar();
    } catch (e) { setErro(falhou(e)); }
  };
  return (
    <Grupo titulo="Campos que o escritório guarda em cada cliente e em cada processo">
      <Abas opcoes={[{ id: 'cliente' as AlvoBase, rotulo: 'Clientes' }, { id: 'processo' as AlvoBase, rotulo: 'Processos' }]} valor={alvo} onChange={setAlvo} />
      {erro && <div className="k-aviso my-3" data-tom="urgente">{erro}</div>}
      <ul className="my-3 space-y-1 text-sm">
        {campos.map((c) => (
          <li key={c.id} className="flex items-center gap-2">
            <span className={c.ativo ? '' : 'line-through opacity-60'}>{c.rotulo}</span>
            <span className="text-xs opacity-70">{NOMES_TIPOS[c.tipo]}{c.opcoes.lista ? ` (${c.opcoes.lista.length} opções)` : ''}</span>
            <Botao onClick={() => void basesApi.atualizarCampo(c.id, { ativo: !c.ativo }).then(carregar).catch((e) => setErro(falhou(e)))}>{c.ativo ? 'Desativar' : 'Reativar'}</Botao>
          </li>
        ))}
        {!campos.length && <li className="text-xs">Nenhum campo criado ainda.</li>}
      </ul>
      <div className="flex flex-wrap items-end gap-3">
        <label className="text-xs">Nome do campo<input className="k-input block" value={rotulo} onChange={(e) => setRotulo(e.target.value)} /></label>
        <label className="text-xs">Tipo
          <select className="k-input block" value={tipo} onChange={(e) => setTipo(e.target.value as TipoCampo)}>{TIPOS_BASE.concat(['opcoes']).filter((t, i, a) => a.indexOf(t) === i).map((t) => <option key={t} value={t}>{NOMES_TIPOS[t]}</option>)}</select>
        </label>
        {TIPOS_COM_LISTA.includes(tipo) && <label className="text-xs">Opções (uma por linha)<textarea className="k-textarea block" rows={3} value={lista} onChange={(e) => setLista(e.target.value)} /></label>}
        <Botao escuro disabled={!rotulo.trim()} onClick={() => void criar()}>Criar campo</Botao>
      </div>
      <p className="text-xs mt-3">Para trazer de uma vez os campos do escritório (com as listas de opções), use “Importar modelo” na tela de quadros: o arquivo do modelo pode ter campos de cliente e de processo.</p>
    </Grupo>
  );
}

// ---------- importação ----------
function ImportarInfinitum() {
  const [arquivo, setArquivo] = useState<unknown>(null);
  const [nome, setNome] = useState('');
  const [previa, setPrevia] = useState<PreviaImportacao | null>(null);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const escolher = async (f: File | undefined) => {
    setErro(''); setAviso(''); setPrevia(null); setArquivo(null);
    if (!f) return;
    try {
      const json = JSON.parse(await f.text());
      setArquivo(json); setNome(f.name);
      setOcupado(true);
      setPrevia((await basesApi.previaImportacao(json)).previa);
    } catch (e) { setErro(e instanceof SyntaxError ? 'O arquivo não é um JSON válido.' : falhou(e)); } finally { setOcupado(false); }
  };
  const gravar = async () => {
    setOcupado(true); setErro('');
    try {
      const r = await basesApi.importar(arquivo);
      setAviso(`Importação feita: ${r.importado.clientes} cliente(s) e ${r.importado.processos} processo(s) novos. Os processos entram no acompanhamento do DataJud.`);
      setPrevia((await basesApi.previaImportacao(arquivo)).previa);
    } catch (e) { setErro(falhou(e)); } finally { setOcupado(false); }
  };
  return (
    <Grupo titulo="Importar do Infinitum (só o responsável pelo escritório)">
      <p className="text-xs mb-3">
        Escolha o arquivo gerado pelo script de exportação do plano. Primeiro o Rito mostra uma <strong>prévia, sem gravar nada</strong>. Só grava
        depois do seu clique em “Importar”. Registros que já existem (mesmo código de origem, CPF/CNPJ ou número do processo) não são alterados nem
        duplicados: rodar duas vezes é seguro. <strong>Faça o backup antes</strong> de importar dados de verdade.
      </p>
      <input type="file" accept="application/json,.json" onChange={(e) => void escolher(e.target.files?.[0])} />
      {erro && <div className="k-aviso my-3" data-tom="urgente">{erro}</div>}
      {aviso && <div className="k-aviso my-3" data-tom="ok">{aviso}</div>}
      {previa && (
        <div className="mt-4 space-y-3 text-sm">
          <div className="text-xs opacity-70">Arquivo: {nome}</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div><strong>Clientes</strong><ul className="text-xs list-disc pl-5">
              <li>no arquivo: {previa.clientes.no_arquivo}</li><li>novos: {previa.clientes.novos}</li><li>já existem: {previa.clientes.ja_existem}</li>
              <li>com documento inválido (entram sem ele): {previa.clientes.com_aviso}</li><li>não importáveis: {previa.clientes.com_problema}</li></ul></div>
            <div><strong>Processos</strong><ul className="text-xs list-disc pl-5">
              <li>no arquivo: {previa.processos.no_arquivo}</li><li>novos: {previa.processos.novos}</li><li>já existem: {previa.processos.ja_existem}</li>
              <li>sem cliente ligado: {previa.processos.sem_cliente_ligado}</li><li>advogado responsável não achado na equipe: {previa.processos.responsavel_nao_achado}</li>
              <li>número com zeros recompostos: {previa.processos.numero_recomposto}</li><li>não importáveis (sem número CNJ válido): {previa.processos.com_problema}</li></ul></div>
          </div>
          {(previa.campos_faltando.cliente.length > 0 || previa.campos_faltando.processo.length > 0) && (
            <div className="k-aviso" data-tom="alerta">Faltam campos personalizados: {[...previa.campos_faltando.cliente, ...previa.campos_faltando.processo].join(', ')}. Crie ou importe os campos antes.</div>
          )}
          {[...previa.problemas.clientes, ...previa.problemas.processos].length > 0 && (
            <details className="text-xs"><summary>Ver o que não será importado (só códigos, sem nomes)</summary>
              <ul className="list-disc pl-5">{previa.problemas.clientes.map((p) => <li key={`c${p.ref}`}>cliente {p.ref}: {p.motivo}</li>)}
                {previa.problemas.processos.map((p) => <li key={`p${p.ref}`}>processo {p.ref}: {p.motivo}</li>)}</ul></details>
          )}
          {previa.motivo_bloqueio && <p className="text-xs">{previa.motivo_bloqueio}</p>}
          <Botao escuro disabled={!previa.pode_gravar || ocupado} onClick={() => void gravar()}>Importar {previa.clientes.novos} cliente(s) e {previa.processos.novos} processo(s)</Botao>
        </div>
      )}
    </Grupo>
  );
}
