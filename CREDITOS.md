# Créditos

## Quem fez o Rito

O Rito nasceu de um desafio lançado no X, e o projeto foi construído com essas pessoas. No cadastro do primeiro escritório, o passo "Quem fez o Rito" pede para seguir cada uma (lista em `painel/src/lib/pedagio.ts`).

- [@ulyssesvercosa](https://x.com/ulyssesvercosa)
- [@_Anderson_kl](https://x.com/_Anderson_kl)
- [@FelipeMolenda](https://x.com/FelipeMolenda)
- [@euyuriadriel](https://x.com/euyuriadriel)
- [@lucashfelix47](https://x.com/lucashfelix47)
- [@Rakiidan](https://x.com/Rakiidan)
- [@cavalcareadv](https://x.com/cavalcareadv)
- [@luizhfr9](https://x.com/luizhfr9)
- [@alcymarjunior](https://x.com/alcymarjunior)

## Projetos e APIs

Tudo que o Rito incorpora de outros projetos e APIs. Adicione uma linha ao plugar algo novo.

| projeto / API | link | licença / termos | para que usamos |
| --- | --- | --- | --- |
| Bricolage Grotesque (fonte) | https://github.com/ateliertriay/bricolage | SIL OFL 1.1 | nome na logo |
| Open Bot Avatar | https://github.com/DominikScholz/open-bot-avatar | MIT | mascote |
| Instrument Serif e Inter Tight (fontes) | https://github.com/Instrument/instrument-serif · https://github.com/rsms/inter | SIL OFL 1.1 | textos da landing e título da entrada do painel (`painel/public/fontes/instrument-serif*.woff2`) |
| Fotos da landing (Pexels e geradas por IA) | ver [landing/CREDITOS.md](landing/CREDITOS.md) | Licença Pexels / uso livre | imagens da landing; a colunata (Pexels 21263262) também é o fundo da entrada do painel (`painel/public/entrada-colunas.webp`) |
| API Pública do DataJud (CNJ) | https://datajud-wiki.cnj.jus.br/api-publica/ | Termo de uso v1.2 do CNJ: uso legal e não comercial; sem garantia de precisão | monitoramento de processos (`api/`) |
| API de Comunicações Processuais do DJEN (CNJ) | https://comunica.pje.jus.br | pública (Resolução CNJ 455/2022); limite de 20 consultas por janela | intimações por OAB e por processo (`api/`) |
| node-postgres (`pg`) | https://github.com/brianc/node-postgres | MIT | acesso ao PostgreSQL (`api/`) |
| Baileys | https://github.com/WhiskeySockets/Baileys | MIT (cliente **não oficial** do WhatsApp: os termos do WhatsApp não permitem; só para teste) | login por QR e mensagens do WhatsApp (`api/`, opcional) |
| node-qrcode | https://github.com/soldair/node-qrcode | MIT | imagem do QR code de login (`api/`, opcional) |
| Ollama | https://github.com/ollama/ollama | MIT | IA local e gratuita do assistente (roda à parte, no servidor) |
| Qwen3 4B (modelo) | https://huggingface.co/Qwen/Qwen3-4B | Apache-2.0 | modelo padrão do assistente (via Ollama) |
| MNI 2.2.2 (CNJ) | https://www.cnj.jus.br/ | padrão público do CNJ; acesso com a credencial do próprio advogado | consulta de processo e documentos no PJe (`api/src/mni.js`) |
| Koharu | https://github.com/mayocream/koharu | Apache-2.0 | referência do login "entrar com o ChatGPT" por código de dispositivo (protocolo portado para `api/src/chatgpt-conta.js`) |
| PGlite e pglite-socket | https://github.com/electric-sql/pglite | Apache-2.0 | banco local de desenvolvimento e testes (`api/`, só em desenvolvimento) |
| React, Vite, Tailwind CSS e Lucide | https://react.dev · https://vite.dev · https://tailwindcss.com · https://lucide.dev | MIT | esqueleto leve do painel (`painel/`) |
| Jurídico Open | https://github.com/criptogus/juridico-open | MIT | índice de legislação com fonte verificável e formato da busca por artigo (`api/src/legislacao.js`, `npm run legislacao`) |
| Leis (acervo de legislação brasileira) | https://github.com/ctresb/leis | MIT (sem garantia de vigência; conversão e OCR podem ter erro) | textos da Constituição, leis federais e jurisprudência indexados pelo Jurídico Open |
| Source Serif Pro 3.001 (fonte) | https://github.com/adobe-fonts/source-serif | SIL OFL 1.1 | fonte opcional das peças e do timbrado do escritório; sem alteração, embutida no .docx e usada na tela e no PDF (`painel/public/fontes/SourceSerifPro-*.woff2`, `api/fontes/SourceSerifPro-*.ttf`, licença junto) |
| Chromium sem tela (chrome-headless-shell, via Playwright) | https://github.com/microsoft/playwright · https://www.chromium.org | BSD-3 (Chromium) · Apache-2.0 (instalador do Playwright) | só no servidor, programa externo que imprime o PDF das peças (`api/src/pecas-pdf.js`); não é dependência do `package.json` |
| Plus Jakarta Sans (fonte) | https://github.com/tokotype/PlusJakartaSans | SIL OFL 1.1 | reserva; o texto do painel passou a ser Inter Tight (`painel/public/fontes/plus-jakarta-sans*.woff2`) |
| Josefin Sans (fonte) | https://github.com/googlefonts/josefinsans | SIL OFL 1.1 | título de cada tela do painel (`painel/public/fontes/josefin-sans.woff2`) |
| Fundo de fumaça (imagem própria) | — | gerada por programa nosso (ruído matemático), sem imagem de terceiros | fundo das telas do painel (`painel/public/fundo/`) |
| shadcn/ui (peças copiadas) | https://github.com/shadcn-ui/ui | MIT | botões, janelas, menus e campos da tela Publicações (`painel/src/ui/novo/`) |
| Radix UI (`radix-ui`) | https://github.com/radix-ui/primitives | MIT | base acessível dessas peças |
| Sonner | https://github.com/emilkowalski/sonner | MIT | avisos com "Desfazer" na tela Publicações |
| clsx · tailwind-merge · tw-animate-css | https://github.com/lukeed/clsx · https://github.com/dcastil/tailwind-merge · https://github.com/Wombosvideo/tw-animate-css | MIT | classes de estilo e animações curtas das peças |
| class-variance-authority | https://github.com/joe-bell/cva | Apache-2.0 | variações de estilo das peças |
| Instrument Sans (fonte) | https://github.com/Instrument/instrument-sans | SIL OFL 1.1 | letra da tela Publicações, servida pelo Rito (`painel/src/pages/publicacoes/fonte/`, licença junto) |
