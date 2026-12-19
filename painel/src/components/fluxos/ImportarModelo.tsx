// Importar um modelo de quadros (só o responsável): escolhe o arquivo, mostra a prévia e só então cria tudo.
import { useState, type ChangeEvent } from 'react';
import { fluxosApi, type ResumoModelo } from '../../lib/api-fluxos';
import { Botao, Campo, Modal } from '../../ui/kit';
import { mensagem } from './Modais';

export function ImportarModelo({ onFechar, onImportado }: { onFechar: () => void; onImportado: () => void }) {
  const [modelo, setModelo] = useState<unknown>(null);
  const [previa, setPrevia] = useState<ResumoModelo | null>(null);
  const [feito, setFeito] = useState(false);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');

  async function escolher(e: ChangeEvent<HTMLInputElement>) {
    const arquivo = e.target.files?.[0];
    setPrevia(null); setModelo(null); setErro('');
    if (!arquivo) return;
    setOcupado(true);
    try {
      let lido: unknown;
      try { lido = JSON.parse(await arquivo.text()); } catch { throw new Error('Este arquivo não é um modelo de quadros do Rito.'); }
      setPrevia(await fluxosApi.importarModelo(lido, true));
      setModelo(lido);
    } catch (x) { setErro(mensagem(x)); } finally { setOcupado(false); }
  }
  async function importar() {
    setOcupado(true); setErro('');
    try { setPrevia(await fluxosApi.importarModelo(modelo, false)); setFeito(true); onImportado(); } catch (x) { setErro(mensagem(x)); } finally { setOcupado(false); }
  }

  return (
    <Modal titulo="Importar modelo de quadros" sub="Cria quadros, fases, campos, formulários e automações a partir de um arquivo." onFechar={onFechar}>
      <div className="k-form">
        {!feito && <Campo rotulo="Arquivo do modelo (.json)"><input type="file" accept=".json,application/json" onChange={escolher} disabled={ocupado} /></Campo>}
        {ocupado && <p role="status">Conferindo…</p>}
        {previa && (
          <div>
            <p><strong>{feito ? 'Importado.' : 'Vai ser criado:'}</strong></p>
            <ul>{previa.quadros.map((q) => <li key={q.nome}>{q.nome}: {q.fases} fases, {q.automacoes} automações</li>)}</ul>
            <p>{previa.campos_novos} campos novos{previa.campos_reaproveitados ? `, ${previa.campos_reaproveitados} já existentes` : ''}.</p>
            {previa.cargos_criados.length > 0 && <p>Cargos criados (sem ninguém neles): {previa.cargos_criados.join(', ')}.</p>}
            <p>As automações nascem desligadas. Ligue cada uma na configuração do quadro.</p>
            {previa.avisos.length > 0 && <ul>{previa.avisos.map((a) => <li key={a}>{a}</li>)}</ul>}
          </div>
        )}
        {erro && <div className="k-modal-erro" role="alert">{erro}</div>}
        <div className="k-modal-rodape">
          <Botao onClick={onFechar}>{feito ? 'Fechar' : 'Cancelar'}</Botao>
          {!feito && <Botao escuro onClick={importar} disabled={!previa || ocupado}>Importar</Botao>}
        </div>
      </div>
    </Modal>
  );
}
