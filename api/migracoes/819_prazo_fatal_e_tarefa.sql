-- E14c (passo 3): o cartão tem UM prazo, o fatal. "Prazo da petição" é o próprio prazo fatal: muda o nome e, onde o
-- cartão ainda não tinha prazo, a data digitada nesse campo passa a ser o prazo dele. Nenhuma data é apagada; o prazo de
-- quem faz o trabalho é o vencimento da tarefa.
UPDATE fluxo_campos SET rotulo = 'Prazo fatal' WHERE chave = 'prazo_peticao' AND rotulo = 'Prazo da petição';
UPDATE cards SET prazo = left(valores->>'prazo_peticao', 10)::date
  WHERE prazo IS NULL AND valores->>'prazo_peticao' ~ '^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|1\d|2[0-8])';

-- quando o vencimento da tarefa foi definido pela última vez: se o prazo fatal do cartão mudar depois disso, a tela avisa
-- (nas tarefas que já existiam vale a data desta migração, para não avisar do que já passou)
ALTER TABLE tarefas ADD COLUMN IF NOT EXISTS vencimento_em timestamptz NOT NULL DEFAULT now();
