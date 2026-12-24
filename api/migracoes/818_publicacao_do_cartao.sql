-- E14c passo 3 (revisão): achar as publicações de um cartão sem ler a tabela inteira. A ordem e a contagem dos quadros
-- olham as publicações de TODOS os cartões da fase (src/prazo-cartao.js); sem este índice, o quadro fica mais lento a
-- cada publicação recebida.
CREATE INDEX IF NOT EXISTS intimacoes_por_card ON intimacoes (conta_id, card_id) WHERE card_id IS NOT NULL;
