-- ============================================================
-- Надёжное удаление своей неоценённой работы студентом.
-- Выполнить после 20260101000032_student_delete_submission.sql.
--
-- Прямой DELETE под RLS иногда не удаляет строку, но и не возвращает ошибку.
-- Функция security definer проверяет владельца и оценку и удаляет сдачу сама.
-- Файлы из Storage клиент удаляет после этого; политика разрешает убрать
-- объекты из папки студента, пока по заданию нет оценённой работы.
-- ============================================================

create or replace function public.delete_own_submission(target uuid)
returns boolean
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  submission_student uuid;
  submission_grade numeric;
begin
  select student_id, grade
    into submission_student, submission_grade
  from public.submissions
  where id = target;

  if submission_student is null then
    return false;
  end if;

  if submission_student <> auth.uid() then
    raise exception 'Это чужая работа';
  end if;

  if submission_grade is not null then
    raise exception 'Оценённую работу удалить нельзя';
  end if;

  delete from public.submissions where id = target;
  return true;
end;
$$;

revoke all on function public.delete_own_submission(uuid) from public;
grant execute on function public.delete_own_submission(uuid) to authenticated;

-- Политика Storage: удалять можно свои объекты, пока по заданию нет оценки.
-- Строка сдачи к этому моменту уже удалена, поэтому проверяем отсутствие
-- оценённой работы, а не наличие строки сдачи.
drop policy if exists diary_submissions_owner_delete on storage.objects;
create policy diary_submissions_owner_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'submissions'
    and (storage.foldername(name))[1] = auth.uid()::text
    and not exists (
      select 1
      from public.submissions s
      where s.student_id = auth.uid()
        and s.assignment_id::text = (storage.foldername(name))[2]
        and s.grade is not null
    )
  );
