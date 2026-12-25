import { useEffect, useState, type ReactNode } from 'react';
import { contem } from '../lib/busca';
import { createPortal } from 'react-dom';
import { AlertTriangle, Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { auditoriaApi, ErroApi, type RegistroAuditoria } from '../lib/api';

import { Botao, Busca, Paginado } from '../ui/kit';
import { fusoDoEscritorio } from '../lib/format';
const ROTULO_ACAO: Record<string, string> = {
  'auth.cadastro': 'Escritório criado',
  'auth.entrar': 'Login no painel',
  'auth.sair': 'Logout',
  'identidade.salvar': 'Identidade visual alterada',
  'identidade.restaurar': 'Identidade visual voltou ao padrão',
  'cliente.criar': 'Cliente cadastrado',
  'cliente.editar': 'Cliente editado',
  'lead.virar_cliente': 'Contato convertido em cliente',
  'processo.criar': 'Processo cadastrado',
  'processo.editar': 'Processo editado',
  'processo.arquivar': 'Processo arquivado',
  'processo.compartilhar': 'Processo compartilhado',
  'processo.descompartilhar': 'Compartilhamento removido',
  'prazo.criar': 'Prazo criado',
  'prazo.cumprir': 'Prazo cumprido',
  'prazo.adiar': 'Prazo adiado',
  'prazo.reabrir': 'Prazo reaberto',
  'prazo.desfazer-reabertura': 'Reabertura do prazo desfeita',
  'prazo.perdido': 'Prazo marcado como perdido',
  'documento.upload': 'Documento salvo no cofre',
  'documento.adendo': 'Adendo imutável anexado',
  'documento.download': 'Download de documento',
  'honorario.criar': 'Contrato de honorários criado',
  'honorario.editar': 'Honorário editado',
  'honorario.pagamento': 'Pagamento lançado',
  'honorario.estorno': 'Pagamento estornado',
  'lgpd.exportar_cliente': 'Exportação LGPD de cliente',
  'lgpd.anonimizar_cliente': 'Anonimização LGPD de cliente',
  'equipe.criar': 'Integrante adicionado',
  'equipe.alterar_permissao': 'Permissão da equipe alterada',
  'equipe.alterar_faturamento': 'Permissão financeira alterada',
  'equipe.alterar_processos': 'Processos da equipe alterados',
  'ajustes.alterar': 'Ajustes do escritório alterados',
  // equipes do escritório (setores)
  'setor.membros': 'Integrantes da equipe alterados',
  'processo.equipe': 'Processo movido de equipe',
  // faturamento (#58): casos, cobrança, horas, despesas e faturas
  'caso.criar': 'Caso aberto',
  'caso.editar': 'Caso editado',
  'caso.ligar_processo': 'Processo ligado ao caso',
  'caso.soltar_processo': 'Processo desligado do caso',
  'caso.cobranca': 'Regime de cobrança do caso alterado',
  'caso.valores_profissional': 'Valor/hora por profissional no caso alterado',
  'categoria.criar': 'Categoria profissional criada',
  'categoria.editar': 'Categoria profissional editada',
  'tabela_honorarios.criar': 'Tabela de honorários criada',
  'tabela_honorarios.editar': 'Tabela de honorários editada',
  'tabela_honorarios.itens': 'Valores da tabela de honorários alterados',
  'faturamento.config': 'Configuração do faturamento alterada',
  'tipos_atividade.criar': 'Tipo de atividade criado',
  'tipos_atividade.editar': 'Tipo de atividade editado',
  'tipos_despesa.criar': 'Tipo de despesa criado',
  'tipos_despesa.editar': 'Tipo de despesa editado',
  'apontamento.criar': 'Horas lançadas',
  'apontamento.editar': 'Lançamento de horas editado',
  'apontamento.excluir': 'Lançamento de horas excluído',
  'apontamento.aprovar': 'Horas aprovadas',
  'apontamento.glosar': 'Horas glosadas',
  'apontamento.reabrir': 'Lançamento de horas reaberto',
  'despesa.criar': 'Despesa lançada',
  'despesa.editar': 'Despesa editada',
  'despesa.excluir': 'Despesa excluída',
  'despesa.aprovar': 'Despesa aprovada',
  'despesa.glosar': 'Despesa glosada',
  'despesa.reabrir': 'Despesa reaberta',
  'despesa.reembolsar': 'Reembolso de despesa pago',
  'despesa.desfazer_reembolso': 'Reembolso de despesa desfeito',
  'fatura.emitir': 'Fatura emitida',
  'fatura.cancelar': 'Fatura cancelada',
  // WhatsApp e conexões
  'whatsapp.config': 'Configuração do WhatsApp alterada',
  'whatsapp.ia': 'Provedor de IA do WhatsApp alterado',
  'whatsapp.assinatura': 'Assinatura da equipe no WhatsApp alterada',
  'whatsapp.setor_criar': 'Setor do atendimento criado',
  'whatsapp.setor_editar': 'Setor do atendimento editado',
  'whatsapp.conversa_atualizar': 'Conversa do WhatsApp atualizada',
  'whatsapp.conversa_puxar': 'Conversa do WhatsApp assumida',
  'whatsapp.conversa_soltar': 'Conversa do WhatsApp devolvida à fila',
  'whatsapp.nota_interna': 'Nota interna na conversa',
  'whatsapp.midia_enviar': 'Arquivo enviado pelo WhatsApp',
  'whatsapp.avisar_cliente': 'Cliente avisado pelo WhatsApp',
  'whatsapp.aviso_aprovar': 'Aviso ao cliente aprovado',
  'whatsapp.aviso_descartar': 'Aviso ao cliente descartado',
  'conexao.whatsapp_provedor': 'Provedor do WhatsApp alterado',
  'conexao.whatsapp_webhook_configurar': 'Webhook do WhatsApp configurado',
  'conexao.whatsapp_webhook_rotacionar': 'Segredo do webhook do WhatsApp trocado',
  'meta.configurar': 'Integração com a Meta configurada',
  // acervo e coletor do PJe
  'acervo.remover': 'Decisão removida do acervo',
  'coletor.parear': 'Coletor pareado',
  'coletor.remover': 'Coletor removido',
};

function formatarDataHora(iso: string): string {
  try {
    return new Date(iso).toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      timeZone: fusoDoEscritorio(),
    });
  } catch {
    return iso;
  }
}

export function PaginaAuditoria({ alvoAcoes, alvoMeio }: { alvoAcoes?: HTMLElement | null; alvoMeio?: HTMLElement | null } = {}) {
  const [busca, setBusca] = useState('');
  const campoBusca = <Busca valor={busca} onChange={setBusca} placeholder="Pessoa, evento ou detalhe" />;
  const acoes = (n: ReactNode) => (alvoAcoes ? createPortal(n, alvoAcoes) : <div className="flex justify-end gap-2">{n}</div>);
  const [registros, setRegistros] = useState<RegistroAuditoria[]>([]);
  const [entidade, setEntidade] = useState('');
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState<string | null>(null);

  async function carregar() {
    setCarregando(true);
    setErro(null);
    try {
      const r = await auditoriaApi.listar(entidade);
      setRegistros(r.registros);
    } catch (err) {
      setErro(err instanceof ErroApi ? err.message : 'Erro ao carregar trilha de auditoria.');
    } finally {
      setCarregando(false);
    }
  }

  useEffect(() => {
    void carregar();
  }, [entidade]);

  return (
    <div className="space-y-5">
      {alvoMeio ? createPortal(campoBusca, alvoMeio) : <div className="k-barra">{campoBusca}</div>}
      {acoes(
        <>
          <span className="k-pilula" data-tom="ok"><Lock className="w-3.5 h-3.5" /> Somente inclusão</span>
          <Botao icone={RefreshCw} onClick={() => void carregar()} disabled={carregando} className={carregando ? '[&_svg]:animate-spin' : ''}>Atualizar</Botao>
        </>,
      )}

      {/* Filtros por módulo */}
      <div className="k-chips">
        {[
          ['', 'Tudo'],
          ['cliente', 'Clientes'],
          ['processo', 'Processos'],
          ['prazo', 'Prazos'],
          ['documento', 'Documentos'],
          ['honorario', 'Honorários'],
          ['equipe', 'Equipe'],
          ['ajustes', 'Ajustes'],
          ['sessao', 'Acessos'],
        ].map(([val, label]) => (
          <button
            key={val || 'tudo'}
            type="button"
            onClick={() => setEntidade(val)}
            className="k-chip"
            data-ativo={entidade === val}
          >
            {label}
          </button>
        ))}
      </div>

      {erro && (
        <div className="flex items-start gap-2.5 rounded-[var(--rito-canto)] bg-vermelho/10 border border-vermelho/30 p-3.5 text-sm text-vermelho">
          <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
          <span>{erro}</span>
        </div>
      )}

      <section className="k-cartao">
        {!carregando && registros.length === 0 ? (
          <div className="py-12 text-center">
            <ShieldCheck className="w-8 h-8 mx-auto text-apoio mb-2" />
            <p className="text-sm font-semibold text-tinta">Nenhum evento neste filtro</p>
          </div>
        ) : (
          <div className="k-tabela-caixa">
            <table className="k-tabela">
              <thead>
                <tr>
                  <th>Quando</th>
                  <th>Quem</th>
                  <th>Evento</th>
                  <th>Módulo</th>
                  <th>Resumo</th>
                </tr>
              </thead>
              <tbody>
                <Paginado itens={registros.filter((r) => { return contem(busca, `${r.usuario_nome ?? 'sistema'} ${ROTULO_ACAO[r.acao] || r.acao} ${r.entidade} ${r.depois ? JSON.stringify(r.depois) : ''}`); })} rotulo="registros" tabela porPagina={20} reiniciarCom={busca}>{(visRegistros) => visRegistros.map((r) => (
                  <tr key={r.id}>
                    <td className="whitespace-nowrap text-apoio tabular-nums">
                      {formatarDataHora(r.criado_em)}
                    </td>
                    <td className="whitespace-nowrap font-medium">
                      {r.usuario_nome || 'Sistema'}
                    </td>
                    <td className="whitespace-nowrap font-semibold">
                      {ROTULO_ACAO[r.acao] || r.acao}
                    </td>
                    <td className="whitespace-nowrap">
                      <span className="k-pilula" data-tom="suave" data-sem-ponto="true">
                        {r.entidade}
                      </span>
                    </td>
                    <td className="text-apoio max-w-[320px] truncate">
                      {r.depois ? JSON.stringify(r.depois) : '—'}
                    </td>
                  </tr>
                ))}</Paginado>
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
