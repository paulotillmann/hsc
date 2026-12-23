-- Adiciona coluna subgrupo (A, B, C, D, E) ao vínculo aluno x turma no Internato
-- Permite vincular cada aluno a um grupo dentro da sua especialidade/clínica,
-- preservando o grupo ao rodar a turma entre clínicas.
-- Criada em: 2026-12-23

BEGIN;

ALTER TABLE public.internato_turma_alunos
  ADD COLUMN IF NOT EXISTS subgrupo VARCHAR(10);

ALTER TABLE public.internato_turma_alunos
  DROP CONSTRAINT IF EXISTS internato_turma_alunos_subgrupo_check;

ALTER TABLE public.internato_turma_alunos
  ADD CONSTRAINT internato_turma_alunos_subgrupo_check
  CHECK (subgrupo IS NULL OR subgrupo IN ('A', 'B', 'C', 'D', 'E'));

COMMENT ON COLUMN public.internato_turma_alunos.grupo IS
  'Identifica a clínica/rodízio atual do aluno na turma (A ou B, conforme o período).';

COMMENT ON COLUMN public.internato_turma_alunos.subgrupo IS
  'Grupo do aluno dentro da especialidade (A, B, C, D ou E conforme a clínica/período). Mantido ao rodar a turma.';

CREATE INDEX IF NOT EXISTS internato_turma_alunos_turma_grupo_subgrupo_idx
  ON public.internato_turma_alunos (turma_id, grupo, subgrupo);

COMMIT;
