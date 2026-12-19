-- Ajustes da E07: data que a outra fonte não disse com clareza fica marcada até uma pessoa conferir, e envio que
-- falha várias vezes sai da fila da rotina (fica na lista dos que não deram para ler).
ALTER TABLE intimacoes ADD COLUMN IF NOT EXISTS data_a_conferir boolean NOT NULL DEFAULT false;
ALTER TABLE publicacoes_recebidas ADD COLUMN IF NOT EXISTS tentativas integer NOT NULL DEFAULT 0;
