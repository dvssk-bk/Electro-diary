-- ============================================================
-- Текстовый ответ к доп. заданию (до 150 символов).
-- Выполнить после 20260101000033_delete_own_submission_rpc.sql.
--
-- Доп. задание можно сдать файлом, текстом или всем сразу.
-- RLS разрешает сдачу без файла только при непустом answer_text.
-- ============================================================

alter table public.extra_submissions
  add column if not exists answer_text text;

alter table public.extra_submissions
  drop constraint if exists extra_submissions_answer_text_check;
alter table public.extra_submissions
  add constraint extra_submissions_answer_text_check
  check (answer_text is null or char_length(btrim(answer_text)) between 1 and 150);

drop policy if exists extra_submissions_insert_own on public.extra_submissions;
create policy extra_submissions_insert_own on public.extra_submissions
  for insert to authenticated
  with check (
    student_id = auth.uid()
    and grade is null
    and status = 'submitted'
    and (
      (
        file_path is not null
        and original_name is not null
        and size is not null
        and file_path like auth.uid()::text || '/' || assignment_id::text || '/%'
      )
      or (
        file_path is null
        and original_name is null
        and size is null
        and answer_text is not null
      )
    )
    and exists (
      select 1 from public.extra_assignments a
      where a.id = assignment_id
    )
  );

drop policy if exists extra_submissions_update_own on public.extra_submissions;
create policy extra_submissions_update_own on public.extra_submissions
  for update to authenticated
  using (student_id = auth.uid() and grade is null)
  with check (
    student_id = auth.uid()
    and grade is null
    and status = 'submitted'
    and (
      (
        file_path is not null
        and original_name is not null
        and size is not null
        and file_path like auth.uid()::text || '/' || assignment_id::text || '/%'
      )
      or (
        file_path is null
        and original_name is null
        and size is null
        and answer_text is not null
      )
    )
    and exists (
      select 1 from public.extra_assignments a
      where a.id = assignment_id
    )
  );

comment on column public.extra_submissions.answer_text is
  'Короткий текстовый ответ студента (до 150 символов); может дополнять файл или заменять его.';
