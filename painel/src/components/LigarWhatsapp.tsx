// Ligar um número por QR Code (WhatsApp, etapa 6). Passo 1: nome e cor, com os avisos. Passo 2: o QR Code, a contagem e o
// passo a passo. A consulta é uma de cada vez, a cada 2 s, só com a aba à vista, e para ao conectar, dar erro ou fechar.
// A imagem do QR fica só na memória desta janela: não vai para o navegador guardar, para registro nem para a auditoria.
import { useEffect, useRef, useState } from 'react';
import { Check, Lock, QrCode, RefreshCw, TriangleAlert } from 'lucide-react';
import { ErroApi, meuNumeroApi, numerosApi, type RespostaConectar } from '../lib/api';
import { passoDaConsulta, segundosRestantes, telefoneNaTela, type RespostaQr } from '../lib/numeros-whatsapp';
import { Botao, Campo, Modal } from '../ui/kit';

export const CORES_NUMERO = ['#27272a', '#3f3f46', '#52525b', '#71717a', '#3f6212', '#1f3b57'];
const INTERVALO_MS = 2000;
const mensagemDe = (e: unknown, padrao: string) => (e instanceof ErroApi ? e.message : padrao);

/** O QR Code de um número (o próprio, ou um extra da Organização). conectar: pede (ou pede de novo) a ligação. Depois de ligar,
 *  a janela mostra qual número entrou; onConectado só quando a pessoa fecha. */
export function JanelaQr({ numeroId, nome, conectar, inicial, daEquipe, onConectado, onFechar }: {
  numeroId: number; nome: string; conectar: () => Promise<RespostaConectar>; inicial?: RespostaConectar;
  /** número atendido pela equipe (não é o pessoal de ninguém): quem lê precisa saber que a equipe vê o que chegar */
  daEquipe?: boolean;
  onConectado: () => void; onFechar: () => void;
}) {
  const [qr, setQr] = useState<Partial<RespostaQr> | null>(inicial ?? null);
  const [erro, setErro] = useState<string | null>(null);
  const [aviso, setAviso] = useState<string | null>(null);
  const [tentativa, setTentativa] = useState(0);
  const [agora, setAgora] = useState(() => Date.now());
  const [entrou, setEntrou] = useState<{ numero: string | null } | null>(null);
  const [preso, setPreso] = useState<string | null>(null);
  const chamadas = useRef({ conectar, onConectado });
  chamadas.current = { conectar, onConectado };

  useEffect(() => { const t = window.setInterval(() => setAgora(Date.now()), 1000); return () => window.clearInterval(t); }, []);

  useEffect(() => {
    let vivo = true;
    let timer = 0;
    let falhas = 0;
    const consultar = async () => {
      if (!vivo) return;
      if (document.hidden) { timer = window.setTimeout(consultar, INTERVALO_MS); return; }
      let passo;
      let numero: string | null = null;
      try {
        const r = await numerosApi.consultarQr(numeroId);
        if (!vivo) return;
        setQr(r);
        numero = r.numero ?? null;
        passo = passoDaConsulta(falhas, r);
      } catch (e) {
        if (!vivo) return;
        passo = passoDaConsulta(falhas, null, { status: e instanceof ErroApi ? e.status : 0, mensagem: mensagemDe(e, 'Sem resposta do Rito.') });
      }
      falhas = passo.falhas;
      setAviso(passo.aviso);
      if (passo.erro) setErro(passo.erro);
      if (passo.fim === 'conectado') { setEntrou({ numero }); return; }
      if (!passo.parar) timer = window.setTimeout(consultar, INTERVALO_MS);
    };
    const comecar = async () => {
      try {
        const r = tentativa === 0 && inicial ? inicial : await chamadas.current.conectar();
        if (!vivo) return;
        if (r.conectado) { setEntrou({ numero: r.numero ?? null }); return; }
        setQr(r);
        if (r.situacao === 'desconectado') { setErro(r.erro || r.detalhe || 'Não foi possível abrir a ligação. Tente de novo.'); return; }
        timer = window.setTimeout(consultar, INTERVALO_MS);
      } catch (e) {
        if (vivo) setErro(mensagemDe(e, 'Não foi possível pedir o QR Code.'));
      }
    };
    void comecar();
    return () => { vivo = false; window.clearTimeout(timer); };
  }, [numeroId, tentativa]);

  const resta = segundosRestantes(qr?.qr_expira_em, agora);
  async function desfazer() {
    try {
      const r = await numerosApi.sair(numeroId);
      setEntrou(null); setQr(null);
      if (r.preso) setPreso([r.preso, r.aviso].filter(Boolean).join(' '));
      else setErro('Desconectado. Abra o WhatsApp do número certo no celular e gere outro código.');
    } catch (e) {
      setAviso(mensagemDe(e, 'Não foi possível desconectar.'));
    }
  }
  if (preso) {
    return (
      <Modal titulo={`${nome} desconectado`} onFechar={onFechar} largura={520} semAviso rodape={<Botao escuro onClick={onFechar}>Entendi</Botao>}>
        <div className="k-aviso-linha" data-tom="urgente" role="status">{preso}</div>
      </Modal>
    );
  }
  if (entrou) {
    return (
      <Modal titulo={`${nome} conectado`} onFechar={() => chamadas.current.onConectado()} largura={520} semAviso
        rodape={<>
          <Botao className="mr-auto" onClick={() => void desfazer()}>Não é este: desconectar</Botao>
          <Botao escuro icone={Check} onClick={() => chamadas.current.onConectado()}>Concluir</Botao>
        </>}>
        <div className="space-y-2 text-center py-4" role="status">
          {aviso && <div className="k-aviso-linha" data-tom="urgente">{aviso}</div>}
          <p className="text-[14px] text-apoio">Entrou o WhatsApp do número</p>
          <p className="text-[22px] font-semibold">{telefoneNaTela(entrou.numero)}</p>
          <p className="text-[13px] text-apoio">Confira se é o número que você queria ligar aqui.</p>
        </div>
      </Modal>
    );
  }
  return (
    <Modal titulo={`Ligar ${nome}`} sub="Se fechar esta janela, nada é desligado: o código apenas vence sozinho." onFechar={onFechar} largura={520} semAviso
      rodape={<Botao onClick={onFechar}>Fechar</Botao>}>
      <div className="space-y-3">
        {aviso && <div className="k-aviso-linha" data-tom="urgente" role="status">{aviso}</div>}
        {erro ? (
          <div className="space-y-3 text-center py-4">
            <p className="text-[14px] text-vermelho" role="alert">{erro}</p>
            <Botao escuro icone={RefreshCw} onClick={() => { setErro(null); setQr(null); setTentativa((t) => t + 1); }}>Gerar outro</Botao>
          </div>
        ) : qr?.situacao === 'aguardando_qr' && qr.qr_png ? (
          <div className="space-y-3 text-center">
            <img src={qr.qr_png} alt="QR Code para ligar o WhatsApp" width={280} height={280} className="mx-auto rounded-[var(--rito-canto)] bg-white p-2" />
            {resta !== null && <p className="text-[13px] text-apoio">{resta > 0 ? `Este código vale por mais ${resta} s.` : 'Trocando o código…'}</p>}
            <p className="k-aviso-linha text-left" data-tom="urgente">O celular tem mais de um WhatsApp (por exemplo, dois WhatsApp Business)? Antes de ler, confira se abriu o do número certo.{daEquipe && <b> A equipe vê tudo o que chegar neste número: não leia com o seu WhatsApp pessoal.</b>}</p>
            <ol className="text-left text-[14px] space-y-1 list-decimal pl-5">
              <li>No celular, abra o <b>WhatsApp deste número</b>.</li>
              <li>Toque em <b>Aparelhos conectados</b> e depois em <b>Conectar um aparelho</b>.</li>
              <li>Aponte a câmera do celular para este código.</li>
            </ol>
            <p className="text-[13px] text-apoio md:hidden">Está no próprio celular? Abra o Rito num computador para apontar a câmera.</p>
          </div>
        ) : (
          <p className="text-center text-[14px] text-apoio py-8" role="status">Conectando… pode levar alguns segundos.</p>
        )}
      </div>
    </Modal>
  );
}

/** Ligar meu WhatsApp, em 2 passos. onMudou: o número foi criado; onConectado: o celular leu o código. */
export function LigarMeuWhatsapp({ nomeSugerido, onFechar, onMudou, onConectado }: { nomeSugerido: string; onFechar: () => void; onMudou: () => void; onConectado: () => void }) {
  const [nome, setNome] = useState(nomeSugerido);
  const [cor, setCor] = useState(CORES_NUMERO[1]);
  const [criado, setCriado] = useState<{ id: number; nome: string } | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [ocupado, setOcupado] = useState(false);

  async function criar() {
    setOcupado(true);
    setErro(null);
    try {
      const { numero } = await meuNumeroApi.criar({ nome: nome.trim(), cor });
      setCriado({ id: numero.id, nome: numero.nome });
      onMudou();
    } catch (e) {
      setErro(mensagemDe(e, 'Não foi possível criar o número.'));
    } finally {
      setOcupado(false);
    }
  }

  if (criado) return <JanelaQr numeroId={criado.id} nome={criado.nome} conectar={() => meuNumeroApi.conectar(criado.id)} onConectado={onConectado} onFechar={onFechar} />;

  return (
    <Modal titulo="Ligar meu WhatsApp" sub="Passo 1 de 2. O telefone não precisa ser digitado: vem do celular que ler o código." onFechar={onFechar} largura={560} semAviso
      rodape={<>
        <Botao onClick={onFechar}>Cancelar</Botao>
        <Botao escuro icone={QrCode} disabled={ocupado || !nome.trim()} onClick={() => void criar()}>{ocupado ? 'Criando…' : 'Continuar e mostrar o QR Code'}</Botao>
      </>}>
      <div className="space-y-4">
        {erro && <div className="k-aviso-linha" data-tom="urgente" role="alert">{erro}</div>}
        <Campo rotulo="Nome"><input className="k-input" value={nome} maxLength={60} onChange={(e) => setNome(e.target.value)} autoFocus /></Campo>
        <div className="k-campo">
          <span>Cor</span>
          <div className="k-cores">
            {CORES_NUMERO.map((c) => <button key={c} type="button" data-ativo={cor === c} style={{ background: c }} aria-label={`Cor ${c}`} onClick={() => setCor(c)} />)}
          </div>
        </div>
        <ul className="space-y-2 text-[13.5px]">
          <li className="flex gap-2"><Lock className="w-4 h-4 mt-0.5 shrink-0" /><span><b>Só você vê estas conversas no Rito.</b> Nem o responsável pelo escritório vê. Quem administra o servidor e tem as chaves do backup consegue, tecnicamente, chegar aos dados.</span></li>
          <li>Todas as conversas individuais que chegarem a partir de agora aparecem aqui, inclusive de família e amigos. Use <b>Excluir conversa</b> para tirar o que não é do escritório: sai do Rito, não do celular.</li>
          <li className="flex gap-2"><TriangleAlert className="w-4 h-4 mt-0.5 shrink-0" aria-hidden /><span>A ligação por QR Code <b>não é oficial</b> do WhatsApp. O número pode ser bloqueado.</span></li>
        </ul>
      </div>
    </Modal>
  );
}
