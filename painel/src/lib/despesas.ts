// O que cada pessoa pode fazer com uma despesa no PAINEL (a API confere tudo de novo).
import type { SessaoRito } from './api';
import type { Despesa } from './api-faturamento';
import { cargoPode, podeFaturar, podeRevisar, temPermissao } from './permissoes.ts';

/** aprovada, paga do bolso da pessoa e ainda não devolvida a ela */
export const aReembolsar = (d: Pick<Despesa, 'pago_por' | 'reembolso_situacao' | 'situacao'>) =>
  d.pago_por === 'profissional' && d.reembolso_situacao === 'pendente' && (d.situacao === 'aprovado' || d.situacao === 'faturado');

export function podeNaDespesa(s: SessaoRito, d: Despesa) {
  const dono = s.usuario.papel === 'dono';
  const minha = d.usuario_id === s.usuario.id;
  const mexe = minha || temPermissao(s, 'aprovar_horas_todos');
  const aberta = d.situacao === 'aberto';
  return {
    corrigir: aberta && mexe && cargoPode(s, 'financeiro', 'editar'),
    excluir: aberta && mexe && cargoPode(s, 'financeiro', 'apagar'),
    // o comprovante não muda valores: vale em qualquer situação
    anexar: mexe && cargoPode(s, 'financeiro', 'editar') && cargoPode(s, 'documentos', 'criar'),
    abrirComprovante: cargoPode(s, 'documentos'),
    // ninguém revisa a própria despesa, menos o dono; reembolso já pago é desfeito antes
    reabrir: (d.situacao === 'aprovado' || d.situacao === 'glosado') && !d.fatura_id && d.reembolso_situacao !== 'pago'
      && podeRevisar(s) && (!minha || dono) && cargoPode(s, 'financeiro', 'editar'),
    reembolsar: d.pago_por === 'profissional' && (d.situacao === 'aprovado' || d.situacao === 'faturado')
      && podeFaturar(s) && cargoPode(s, 'financeiro', 'criar'),
  };
}
