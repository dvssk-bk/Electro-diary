-- ============================================================
-- Студент может удалить свою ещё не оценённую работу.
-- Выполнить после 20260101000031_submission_files.sql.
--
-- Удаление доступно только владельцу и только пока оценка не выставлена.
-- Файлы из Storage удаляются клиентом до удаления строки сдачи, поэтому
-- политика Storage проверяет папку студента и отсутствие оценки.
-- ============================================================

drop policy if exists submissions_student_delete on public.submissions;
create policy submissions_student_delete on public.submissions
  for delete to authenticated
  using (
    student_id = auth.uid()
    and grade is null
  );

drop policy if exists diary_submissions_owner_delete on storage.objects;
create policy diary_submissions_owner_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'submissions'
    and (storage.foldername(name))[1] = auth.uid()::text
    and exists (
      select 1
      from public.submissions s
      where s.student_id = auth.uid()
        and s.assignment_id::text = (storage.foldername(name))[2]
        and s.grade is null
    )
  );
