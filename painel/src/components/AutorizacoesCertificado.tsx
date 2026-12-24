// Quem pode usar o certificado A1 e o login do PJe do responsável (E08). Só o responsável vê e muda; ninguém
// autorizado enxerga o arquivo nem a senha.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { confirmar } from '../ui/perguntas';

interface Pessoa { id: number; nome: string; papel_rotulo: string; consultar: boolean; protocolar: boolean; pode_receber_protocolar: boolean }

export function AutorizacoesCertificado() {
  const [pessoas, setPessoas] = useState<Pessoa[] | null>(null);
  const [erro, setErro] = useState('');
  const carregar = useCallback(async () => {
    try { setPessoas((await api<{ pessoas: Pessoa[] }>('/api/mni/autorizacoes')).pessoas); } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível carregar.'); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  async function mudar(p: Pessoa, campo: 'consultar' | 'protocolar', valor: boolean) {
    const acao = campo === 'consultar' ? 'consultar processos' : 'protocolar petições';
    if (valor && !await confirmar({ titulo: `Autorizar ${p.nome} a ${acao} com o seu certificado?`, texto: 'O tribunal vai registrar como seu tudo o que for feito assim.', botao: 'Autorizar' })) return;
    setErro('');
    try { await api(`/api/mni/autorizacoes/${p.id}`, { method: 'PUT', body: { [campo]: valor } }); } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível salvar.'); }
    await carregar();
  }

  return (
    <section className="rounded-[26px] card-superficie p-6 space-y-3">
      <h2 className="text-base font-semibold text-[#1c2026]">Quem pode usar o meu certificado</h2>
      <p className="text-xs text-neutral-500">A pessoa autorizada usa o certificado sem ver o arquivo nem a senha. O tribunal registra o ato como seu; o Rito registra quem clicou. Protocolar só sai depois que um advogado aprova a versão final.</p>
      {erro && <p className="rounded-xl bg-[#f3f1ec] px-3 py-2 text-xs text-[var(--r-acento)]">{erro}</p>}
      {pessoas && !pessoas.length && <p className="text-xs text-neutral-500">Não há ninguém na equipe que possa receber autorização.</p>}
      {pessoas?.map((p) => (
        <div key={p.id} className="flex flex-wrap items-center gap-4 border-t border-black/[0.05] pt-3 text-xs">
          <div className="min-w-40 flex-1"><p className="font-medium text-[#1c2026]">{p.nome}</p><p className="text-neutral-500">{p.papel_rotulo}</p></div>
          <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={p.consultar} onChange={(e) => void mudar(p, 'consultar', e.target.checked)} /> Pode consultar processos</label>
          <label className="flex items-center gap-2 cursor-pointer" title={p.pode_receber_protocolar ? '' : 'Só advogado ou assistente jurídico'}>
            <input type="checkbox" checked={p.protocolar} disabled={!p.pode_receber_protocolar} onChange={(e) => void mudar(p, 'protocolar', e.target.checked)} /> Pode protocolar
          </label>
        </div>
      ))}
    </section>
  );
}
