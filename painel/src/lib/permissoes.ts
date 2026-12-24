// Quem vê o quê no PAINEL (a API confere tudo de novo). Sem dependências de execução, para os testes usarem.
import type { AcaoCargo, ModuloCargo, SessaoRito } from './api';
import type { PermissaoFaturamento } from './api-faturamento';

/** a sessão pode usar o módulo? (sem cargo = vale o papel, como sempre foi) */
export const cargoPode = (s: SessaoRito, modulo: ModuloCargo, acao: AcaoCargo = 'ver') =>
  !s.cargo || s.usuario.papel === 'dono' || !!s.cargo.permissoes.modulos[modulo]?.includes(acao);

/** o cargo mostra dinheiro? Sem isso a API manda os valores vazios, e a tela não pode desenhar "R$ 0,00" no lugar */
export const veValores = (s: SessaoRito) => !s.cargo || s.usuario.papel === 'dono' || s.cargo.permissoes.especiais.includes('ver_valores');

export function temPermissao(s: SessaoRito, p: PermissaoFaturamento): boolean {
  return s.usuario.papel === 'dono' || (s.permissoes.faturamento ?? []).includes(p);
}
/** Faturas e Honorários: `faturar` e acesso a todos os processos (mesma regra da API). */
export const podeFaturar = (s: SessaoRito) =>
  s.usuario.papel === 'dono' || (temPermissao(s, 'faturar') && s.permissoes.processos === 'todos');
export const podeRevisar = (s: SessaoRito) => temPermissao(s, 'aprovar_horas') || temPermissao(s, 'aprovar_horas_todos');
export const podeGerirCobranca = (s: SessaoRito) => temPermissao(s, 'gerir_cobranca');
export const verFaturamento = (s: SessaoRito) => podeRevisar(s) || podeFaturar(s) || podeGerirCobranca(s);
