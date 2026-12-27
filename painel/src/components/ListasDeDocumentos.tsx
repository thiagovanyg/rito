// Documentos pedidos ao cliente por tipo de ação: escolhe o tipo e escreve um documento por linha, ou vê todas num texto só.
import { useState } from 'react';
import { deTexto, GERAL, MAX_LETRAS, paraTexto, tiposParaEscolher, type Listas } from '../lib/listas-documentos';
import { Campo } from '../ui/kit';

export function ListasDeDocumentos({ listas, tiposDeAcao, onMudar }: { listas: Listas; tiposDeAcao: string[]; onMudar: (l: Listas) => void }) {
  const [tipo, setTipo] = useState(GERAL);
  const [texto, setTexto] = useState<string | null>(null); // o texto digitado no modo "todas juntas"
  const tipos = tiposParaEscolher(listas, tiposDeAcao);
  const atual = tipos.find((t) => t.tipo.toLowerCase() === tipo.toLowerCase()) ?? tipos[0];

  return (
    <div className="k-form">
      <div className="k-campo">
        <span>Documentos que o cliente precisa entregar</span>
        <div className="k-abas">
          <button type="button" data-ativo={texto === null} aria-pressed={texto === null} onClick={() => setTexto(null)}>Por tipo de ação</button>
          <button type="button" data-ativo={texto !== null} aria-pressed={texto !== null} onClick={() => setTexto((t) => t ?? paraTexto(Object.fromEntries(tipos.map((x) => [x.tipo, listas[x.tipo] || []]))))}>Todas juntas</button>
        </div>
      </div>
      {texto === null ? (
        <>
          <Campo rotulo="Tipo de ação">
            <select value={atual.tipo} onChange={(e) => setTipo(e.target.value)}>
              {tipos.map((t) => <option key={t.tipo} value={t.tipo}>{t.rotulo} ({t.total}){t.fora ? ', não está nas opções do campo' : ''}</option>)}
            </select>
          </Campo>
          <Campo rotulo="Um documento por linha">
            <textarea className="k-textarea" rows={8} value={(listas[atual.tipo] || []).join('\n')}
              onChange={(e) => onMudar({ ...listas, [atual.tipo]: e.target.value.split('\n') })} placeholder={'RG e CPF\nComprovante de residência'} />
          </Campo>
          <small className="k-campo-dica">{atual.tipo === GERAL ? 'Estes são pedidos em todos os casos, além dos documentos do tipo de ação.'
            : atual.fora ? 'O campo do tipo de ação não tem esta opção, então esta lista não é usada.' : 'Estes são somados aos de “Todos os casos”.'} Até {MAX_LETRAS} letras por documento.</small>
          {tiposDeAcao.length === 0 && <small className="k-campo-dica">Para ver os tipos de ação aqui, escolha acima o campo do tipo de ação.</small>}
        </>
      ) : (
        <Campo rotulo="O tipo de ação numa linha e, embaixo, cada documento começando com “- ”">
          <textarea className="k-textarea" rows={16} value={texto} onChange={(e) => { setTexto(e.target.value); onMudar(deTexto(e.target.value)); }}
            placeholder={'Todos os casos\n- RG e CPF\n- Comprovante de residência\n\nTrabalhista\n- Carteira de trabalho'} />
        </Campo>
      )}
    </div>
  );
}
