// Resumo do caso: o que o cartão já sabe e a fase atual não pergunta, para ler sem procurar. Vale para qualquer quadro:
// cada linha só aparece se o campo existe, está preenchido e não está no formulário da fase.
import type { CampoFluxo, Card, Valores } from './api-fluxos.ts';
import { mostrarValor } from './fluxos.ts';

export interface LinhaResumo { rotulo: string; texto: string; largo?: boolean }
export interface ResumoCaso { linhas: LinhaResumo[]; pasta: string | null }

/** Só endereço da internet vira botão: o campo é texto digitado. */
const endereco = (v: unknown) => (typeof v === 'string' && /^https?:\/\//i.test(v.trim()) ? v.trim() : null);

export function resumoDoCaso(card: Pick<Card, 'cliente_nome'> & { valores: Valores }, campos: CampoFluxo[], naFase: Set<number>): ResumoCaso {
  const porChave = new Map(campos.map((c) => [c.chave, c]));
  const ler = (chave: string): string => {
    const c = porChave.get(chave);
    const v = card.valores[chave];
    if (!c || naFase.has(c.id) || v === undefined || v === null || v === '' || (Array.isArray(v) && !v.length)) return '';
    return mostrarValor(c, v).trim();
  };
  const percentual = ler('honorarios_percentual').replace(/\s*\(.*$/, ''); // "30% (trinta por cento)" → "30%"
  const estimado = ler('honorarios_estimados');
  const linhas: LinhaResumo[] = [
    { rotulo: 'Cliente', texto: card.cliente_nome || ler('nome_completo') },
    { rotulo: 'CPF', texto: ler('cpf') },
    { rotulo: 'CNPJ', texto: ler('cnpj_do_lead_se_pj') },
    { rotulo: 'WhatsApp', texto: ler('whatsapp') },
    { rotulo: 'Parte contrária', texto: ler('parte_contraria') },
    { rotulo: 'Tipo de ação', texto: ler('tipo_acao') },
    { rotulo: 'Honorários', texto: [percentual, estimado && `${percentual ? 'cerca de ' : ''}${estimado}`].filter(Boolean).join(', ') },
    { rotulo: 'Valor da causa', texto: ler('valor_causa') },
    { rotulo: 'Processo', texto: ler('numero_processo') },
    { rotulo: 'Relato', texto: ler('relato_fatos'), largo: true },
  ].filter((l) => l.texto);
  const pasta = porChave.get('pasta_drive');
  return { linhas, pasta: pasta && !naFase.has(pasta.id) ? endereco(card.valores.pasta_drive) : null };
}
