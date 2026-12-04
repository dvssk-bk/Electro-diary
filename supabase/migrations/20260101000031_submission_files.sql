-- ============================================================
-- Несколько файлов в одной сдаче.
-- Выполнить после 20260101000030_upload_limit_15mb.sql.
--
-- Таблица хранит все файлы текущей сдачи. Старые колонки submissions
-- (file_path/original_name/mime/size) остаются и указывают на первый файл,
-- поэтому прежние данные и политики Storage продолжают работать.
-- История версий получает по строке на каждый файл.
-- ============================================================

create table if not exists public.submission_files (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.submissions(id) on delete cascade,
  file_path text not null,
  original_name text not null,
  mime text,
  size bigint not null check (size > 0),
  created_at timestamptz not null default now(),
  file_deleted_at timestamptz
);

create index if not exists submission_files_submission_idx
  on public.submission_files (submission_id);

alter table public.submission_files enable row level security;

revoke all on public.submission_files from anon, authenticated;
grant select, insert, update, delete on public.submission_files to authenticated;

-- ---------- Политики ----------
drop policy if exists submission_files_select on public.submission_files;
create policy submission_files_select on public.submission_files
  for select to authenticated
  using (
    public.is_admin()
    or exists (
      select 1 from public.submissions s
      where s.id = submission_id and s.student_id = auth.uid()
    )
  );

drop policy if exists submission_files_insert on public.submission_files;
create policy submission_files_insert on public.submission_files
  for insert to authenticated
  with check (
    public.is_admin()
    or exists (
      select 1
      from public.submissions s
      where s.id = submission_id
        and s.student_id = auth.uid()
        and s.grade is null
        and file_path like auth.uid()::text || '/' || s.assignment_id::text || '/%'
    )
  );

drop policy if exists submission_files_update on public.submission_files;
create policy submission_files_update on public.submission_files
  for update to authenticated
  using (public.is_admin())
  with check (public.is_admin());

drop policy if exists submission_files_delete on public.submission_files;
create policy submission_files_delete on public.submission_files
  for delete to authenticated
  using (
    public.is_admin()
    or exists (
      select 1
      from public.submissions s
      where s.id = submission_id
        and s.student_id = auth.uid()
        and s.grade is null
    )
  );

-- ---------- Версии: разрешаем несколько файлов на одну версию ----------
-- Раньше путь версии должен был совпадать с единственным file_path сдачи.
-- Теперь достаточно, чтобы файл лежал в папке студента по этому заданию.
drop policy if exists versions_insert on public.submission_versions;
create policy versions_insert on public.submission_versions
  for insert to authenticated
  with check (
    public.is_admin()
    or exists (
      select 1
      from public.submissions s
      where s.id = submission_id
        and s.student_id = auth.uid()
        and s.grade is null
        and s.version = version
        and file_path like auth.uid()::text || '/' || s.assignment_id::text || '/%'
    )
  );

comment on table public.submission_files is
  'Все файлы текущей сдачи; submissions.file_path хранит первый из них для совместимости.';
