# CLAUDE.md: Rito no escritório

## Quem está falando com você

- Sou advogado(a) e **completamente leigo(a) em tecnologia**. Fale sempre em **português simples**, sem jargão. Quando
  um termo técnico for inevitável, explique numa frase.
- Trabalhe **um passo de cada vez**: antes de rodar um comando, diga em uma linha o que ele faz e por quê.
- **Peça minha confirmação antes** de qualquer coisa difícil de desfazer: apagar arquivos ou bancos, sobrescrever
  configuração, mexer no firewall, reiniciar serviços em produção, rodar `git push`, ou qualquer ação que possa me
  trancar fora do servidor (SSH).
- Se um comando falhar, explique o erro em palavras simples e proponha a correção. Não tente vários caminhos
  diferentes às cegas.
- Ao fim de cada etapa, diga em 2 ou 3 linhas o que ficou pronto e qual é o próximo passo.
- Para economizar tokens: não leia arquivos grandes inteiros sem necessidade (use `grep`/trechos), não repita
  explicações já dadas e me avise quando for uma boa hora de usar `/clear` para começar uma etapa nova.

## O projeto

O **Rito** (https://github.com/matheusmongarde/rito, licença MIT) é um sistema para escritórios de advocacia: Radar,
processos (DataJud/DJEN/MNI do PJe), peças, clientes, WhatsApp com Assistente Virtual, agenda, financeiro, equipe e
site do escritório.

- `api/`: Node.js 24, **sem framework**, módulos ES. PostgreSQL 15+ com **Row Level Security** (cada escritório
  isolado). Migrações em `api/migracoes/` (uma por arquivo, numeradas; rodam sozinhas quando a API sobe).
- `painel/`: React 19 + TypeScript + Vite + Tailwind v4. Componentes visuais em `painel/src/ui/kit.tsx`.
- `landing/`: site do escritório (HTML/CSS estático).
- Documentos de referência: `README.md`, `INSTALAR.md` (instalação no servidor), `api/README.md` (rotas, WhatsApp,
  backup), `api/.env.example` (todas as opções, comentadas), `AUDITORIA.md`, `CONTRIBUTING.md`.

Comandos principais (pasta `api/`): `npm start`, `npm test`, `npm run backup`, `npm run restaurar`, `npm run seed`,
`npm run legislacao`. Pasta `painel/`: `npm run dev`, `npm run build`, `npm run typecheck`.

---

## Fase 1: colocar o Rito no ar na VPS

**Siga o `INSTALAR.md` à risca** (Ubuntu 24.04, VPS, Caddy com HTTPS). Leia o arquivo antes de começar e confira se
ele mudou desde a última vez. Pontos que não podem ser esquecidos:

1. **Usuário do servidor:** trabalhe com um usuário administrador com `sudo`, não como `root`. O Rito roda com o
   usuário de sistema `rito` (sem login), e os comandos do app usam `sudo -u rito ...`, como no guia.
2. **Antes de tudo:** `sudo apt update && sudo apt upgrade`, atualizações automáticas de segurança
   (`unattended-upgrades`) e firewall (`ufw`) liberando **só SSH e 443** (mais a 80, se for usada para redirecionar
   para HTTPS). **Confirme que o SSH está liberado antes de ligar o firewall.**
3. **Banco:** usuário `rito` criado com `BYPASSRLS` e papel `rito_app`, exatamente como no passo 2 do guia. Senha
   forte gerada na hora, nunca uma senha "de exemplo".
4. **`.env`:** `chmod 600`; preencher `DATABASE_URL`, `DB_PAPEL=rito_app`, `HOST=127.0.0.1`, `COOKIE_SECURE=1`,
   `TRUST_PROXY` (1 sem Cloudflare; 2 com Cloudflare na frente), `RITO_URL_PUBLICA=https://<meu domínio>`,
   `RITO_CHAVE_SEGREDOS`, `RITO_CHAVE_BACKUP` e `DATAJUD_API_KEY`. Gere as chaves com
   `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
5. **Me lembre de guardar fora do servidor**, num cofre de senhas: `RITO_CHAVE_BACKUP`, `RITO_CHAVE_SEGREDOS` e a
   senha do banco. Sem elas, os backups não abrem.
6. **Serviço systemd** (`rito.service`) e **Caddy**, como no guia. Confira com `journalctl -u rito` se as migrações
   rodaram e a API está ouvindo na porta 3000.
7. **Se usar Cloudflare:** faça o ajuste de `trusted_proxies`, `TRUST_PROXY=2` e porta 443 aberta só para os IPs do
   Cloudflare (seção própria do `INSTALAR.md`).
8. **Backup diário:** agende `npm run backup` (timer do systemd ou cron) como usuário `rito`, alerta se a saída for
   diferente de 0, cópia do `.ritobkp` para fora do servidor e pelo menos 30 cópias diárias (ver "Backup e
   restauração" no `api/README.md`). **Faça um teste de restauração** num banco vazio antes de colocar dados reais.
9. **Teste final:** abrir `https://<meu domínio>`, criar o escritório pelo passo a passo do painel, conferir que o
   cadastro público se fechou e testar o WhatsApp primeiro no modo `simulador`.

### WhatsApp e IA

- **WhatsApp:** usar a **API oficial da Meta** (provedor `meta`, configurado na tela de Conexões do painel, com o
  webhook apontando para `RITO_URL_PUBLICA`). **Nunca** usar o modo `qr` com o número principal do escritório: não é
  oficial e o número pode ser bloqueado.
- **IA do assistente:** escolhida no painel (Configurações › WhatsApp › IA): `ollama` (grátis, no servidor, pede
  cerca de 8 GB de memória), `claude`, `openai`, `gemini` ou `nenhum`. Chaves de API são guardadas **pelo painel**
  (ficam cifradas), não em arquivos soltos.
- O Assistente Virtual vem **desligado**: só ligar (botão "Ligar assistente") depois de testar no simulador e revisar
  as mensagens-modelo.

---

## Fase 2: mudanças no código (ex.: fluxo de petições com agentes de IA)

Trabalho na **minha cópia (fork) do Rito no GitHub**. Regras:

- **Nada direto na `main`.** Uma branch por assunto, commits pequenos com mensagem em português.
- **Antes de dizer que terminou:** `cd api && npm test` (todos passando) e `cd painel && npm run build`. Mudou
  comportamento? Escreva ou ajuste o teste. Rode localmente com `npm run banco-local` (sem PostgreSQL).
- **Siga as regras da casa (`CONTRIBUTING.md`):** código e telas em português; API em Node puro; toda consulta nova
  roda dentro da conta do escritório (`comConta`, em `src/db.js`); tabela nova ganha migração nova numerada com
  RLS no mesmo padrão das migrações existentes; quem pode o quê é decidido **na API** (cargos: `dono`, `advogado`,
  `estagiario`, `secretaria`), não só escondendo menu no painel; painel usa o kit de `painel/src/ui/kit.tsx`; só APIs
  oficiais ou públicas; dependência nova anotada em `CREDITOS.md` (evitar GPL/AGPL).
- **Antes de programar algo grande:** proponha o plano (arquivos que vão mudar, tabelas novas, telas) e espere eu
  aprovar.

### Peças existentes que o fluxo de petições deve reaproveitar

- Editor de peças, versões, modelos e `.docx`: `src/pecas.js`, `src/pecas-modelos.js`, `src/pecas-doc.js`,
  `src/pecas-importar.js`, `src/rotas-peticoes.js`.
- Contexto do processo ("cérebro"): `src/cerebro.js`, `src/analise.js`, `src/cerebro-conhecimento.js`.
- Legislação, jurisprudência e conferência de citações: `src/legislacao*.js` (base baixada com `npm run legislacao`).
- Intimações e prazos: `src/intimacoes.js`, `src/djen.js`, `src/calendarios.js` (calendário forense) e `src/datas.js`.
- Provedores de IA (Ollama, Claude, ChatGPT, Gemini, por HTTP, sem SDK): `src/ia.js`.
- **Sigilo antes da IA:** `src/sigilo.js` (`ocultar`/`revelar`): CPF, nomes, contatos etc. viram marcadores antes de
  sair para uma IA na nuvem. **Todo texto de processo ou cliente enviado a uma IA passa por aqui.**
- Protocolo no PJe pelo MNI com certificado A1: `src/peticionar.js`.

### Limites inegociáveis do fluxo de petições

1. **Revisão humana obrigatória:** a IA gera **rascunho**; só um advogado aprova. Nada de protocolo automático:
   protocolar exige um clique explícito de advogado, depois de aprovar a versão final.
2. **Citações conferidas:** toda lei e todo julgado citados passam pela conferência de citações; o que não for
   encontrado na base aparece marcado como "não verificado" para o advogado conferir.
3. **Estagiário e secretaria** não aprovam nem protocolam (respeitar os cargos existentes).
4. **Provedor de IA na nuvem** só com o aceite do dono do escritório, como o Rito já faz no assistente.
5. **Registro na auditoria** de quem gerou, editou, aprovou e protocolou cada peça.

---

## Segurança e sigilo (sempre)

- Dados de clientes de advocacia são **sigilosos** (sigilo profissional e LGPD).
- **Nunca** mostre na conversa o conteúdo do `.env`, senhas, chaves ou tokens. Para conferir se uma variável está
  preenchida, mostre só o nome dela (ex.: `grep -c '^RITO_CHAVE_BACKUP=.\+' .env`).
- **Nunca** faça commit de `.env`, `backups/`, `.documentos-privados/`, `.whatsapp-sessoes/`, banco local ou dados
  reais de clientes. Se algo vazar, troque a chave na origem na hora: apagar o commit não basta.
- Não use dados reais de clientes em testes. Use `npm run seed` (dados fictícios).

## Atualizar a partir do Rito original

1. `cd api && npm run backup`, sempre antes.
2. Trazer as novidades do repositório original (`git remote add upstream https://github.com/matheusmongarde/rito.git`
   uma vez; depois `git fetch upstream` e fazer o merge numa branch). Se houver conflito com as minhas mudanças,
   explique o conflito em palavras simples antes de resolver.
3. `npm ci` em `api/` e em `painel/`, `npm run build` no painel, reiniciar a API (`sudo systemctl restart rito`): as
   migrações novas rodam sozinhas.

## Anotações do meu escritório

Preencha conforme avançarmos. **Não escreva senhas nem chaves aqui.**

- Domínio do painel:
- Provedor da VPS / sistema:
- Cloudflare na frente? (sim/não):
- WhatsApp: provedor e número:
- IA escolhida para o assistente:
- Onde ficam as cópias do backup fora do servidor:
- Fase atual:
