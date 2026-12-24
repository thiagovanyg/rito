-- E14c (passo 4): cada pessoa vê as próprias tarefas e as sem responsável. O dono vê todas e autoriza, pessoa por
-- pessoa, quem mais vê (e altera) as tarefas da equipe. Coluna própria: "permissoes_extras" é a lista fechada do
-- faturamento e é regravada pela tela de cobrança.
ALTER TABLE usuarios ADD COLUMN IF NOT EXISTS ver_tarefas_equipe boolean NOT NULL DEFAULT false;
