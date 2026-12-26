// Quem pode usar o certificado A1 e o login do PJe do responsável (E08). Só o responsável vê e muda; ninguém
// autorizado enxerga o arquivo nem a senha.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { confirmar } from '../ui/perguntas';
import { Salvo, useSalvo } from '../ui/kit';

interface Pessoa { id: number; nome: string; papel_rotulo: string; consultar: boolean; protocolar: boolean; pode_receber_protocolar: boolean }

export function AutorizacoesCertificado() {
  const [pessoas, setPessoas] = useState<Pessoa[] | null>(null);
  const [erro, setErro] = useState('');
  const carregar = useCallback(async () => {
    try { setPessoas((await api<{ pessoas: Pessoa[] }>('/api/mni/autorizacoes')).pessoas); } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível carregar.'); }
  }, []);
  useEffect(() => { void carregar(); }, [carregar]);

  const [salvo, marcarSalvo] = useSalvo();

  async function mudar(p: Pessoa, campo: 'consultar' | 'protocolar', valor: boolean) {
    const acao = campo === 'consultar' ? 'consultar processos' : 'protocolar petições';
    if (valor && !await confirmar({ titulo: `Autorizar ${p.nome} a ${acao} com o seu certificado?`, texto: 'O tribunal vai registrar como seu tudo o que for feito assim.', botao: 'Autorizar' })) return;
    setErro('');
    try { await api(`/api/mni/autorizacoes/${p.id}`, { method: 'PUT', body: { [campo]: valor } }); marcarSalvo(`${p.id}`, valor); } catch (e) { setErro(e instanceof Error ? e.message : 'Não foi possível salvar.'); }
    await carregar();
  }

  return (
    <section className="k-cartao p-6 space-y-3">
      <h2 className="text-base font-semibold text-tinta">Quem pode usar o meu certificado</h2>
      <p className="text-[13px] text-apoio">A pessoa autorizada usa o certificado sem ver o arquivo nem a senha. O tribunal registra o ato como seu; o Rito registra quem clicou. Protocolar só sai depois que um advogado aprova a versão final.</p>
      {erro && <p className="k-aviso" data-tom="urgente" role="alert">{erro}</p>}
      {pessoas && !pessoas.length && <p className="text-[13px] text-apoio">Não há ninguém na equipe que possa receber autorização.</p>}
      {pessoas?.map((p) => (
        <div key={p.id} className="flex flex-wrap items-center gap-4 border-t border-linha pt-3 text-[13px]">
          <div className="min-w-40 flex-1"><p className="font-medium text-tinta">{p.nome}</p><p className="text-apoio">{p.papel_rotulo}</p></div>
          <label className="flex items-center gap-2 cursor-pointer"><input type="checkbox" checked={p.consultar} onChange={(e) => void mudar(p, 'consultar', e.target.checked)} /> Pode consultar processos</label>
          <label className="flex items-center gap-2 cursor-pointer" title={p.pode_receber_protocolar ? '' : 'Só advogado ou assistente jurídico'}>
            <input type="checkbox" checked={p.protocolar} disabled={!p.pode_receber_protocolar} onChange={(e) => void mudar(p, 'protocolar', e.target.checked)} /> Pode protocolar
          </label>
          <Salvo estado={salvo(`${p.id}`)} />
        </div>
      ))}
    </section>
  );
}
