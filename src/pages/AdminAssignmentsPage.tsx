import { useCallback, useEffect, useMemo, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  BookOpenCheck,
  ChevronRight,
  Clock3,
  FileX,
  Filter,
  FolderOpen,
  MessageSquare,
  MessageSquareWarning,
  RefreshCw,
  Search,
} from 'lucide-react'
import { AppShell } from '../components/AppShell'
import { DisciplinePicker } from '../components/DisciplinePicker'
import { ReviewDrawer } from '../components/ReviewDrawer'
import { EmptyState, ErrorBox, Spinner } from '../components/Feedback'
import { GradeBadge } from '../components/GradeBadge'
import { LinkedText } from '../components/LinkedText'
import { useAuth } from '../context/AuthContext'
import { useDisciplines } from '../context/DisciplineContext'
import { useToast } from '../context/ToastContext'
import { backend } from '../lib/api'
import { formatDateTime, formatSize, plural } from '../lib/format'
import { isOverdue } from '../lib/grades'
import { submissionFilesOf } from '../lib/submissionFiles'
import type { Assignment, Profile, WorkRow } from '../lib/types'

type WorkStatusFilter = 'all' | 'sent' | 'revise' | 'graded'

export function AdminAssignmentsPage() {
  const toast = useToast()
  const { profile } = useAuth()
  const { active, loading: disciplinesLoading } = useDisciplines()
  const [assignments, setAssignments] = useState<Assignment[]>([])
  const [students, setStudents] = useState<Profile[]>([])
  const [rows, setRows] = useState<WorkRow[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [assignmentFilter, setAssignmentFilter] = useState('')
  const [studentFilter, setStudentFilter] = useState('')
  const [statusFilter, setStatusFilter] = useState<WorkStatusFilter>('all')
  const [reviseSubmissionIds, setReviseSubmissionIds] = useState<Set<string>>(new Set())
  const [search, setSearch] = useState('')
  const [refreshKey, setRefreshKey] = useState(0)
  const [review, setReview] = useState<WorkRow | null>(null)

  const load = useCallback(async () => {
    if (!active) {
      setRows([])
      setAssignments([])
      setStudents([])
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      // Файлы оценённых работ удаляются сразу после подтверждения проверки.
      // Повторная уборка при открытии раздела удаляет остатки старых версий.
      await backend.submissions.cleanupReviewedFiles().catch(() => undefined)
      const [assignmentList, studentList, workRows, journal] = await Promise.all([
        backend.assignments.list(active.id),
        backend.students(active.group_name),
        backend.submissions.list(active.id),
        backend.journal(active.id),
      ])
      setAssignments(assignmentList)
      setStudents(studentList)
      setRows(workRows)
      setReviseSubmissionIds(
        new Set(
          journal.entries
            .filter(
              (entry) =>
                entry.submission_id &&
                entry.grade == null &&
                entry.annotation_count > 0,
            )
            .map((entry) => entry.submission_id as string),
        ),
      )
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }, [active])

  useEffect(() => {
    if (!disciplinesLoading) void load()
  }, [load, refreshKey, disciplinesLoading])

  useEffect(() => {
    setAssignmentFilter('')
    setStudentFilter('')
    setStatusFilter('all')
    setSearch('')
  }, [active?.id])

  const filtered = useMemo(() => {
    const query = search.trim().toLowerCase()
    return rows.filter((row) => {
      if (assignmentFilter && row.assignment.id !== assignmentFilter) return false
      if (studentFilter && row.student.id !== studentFilter) return false
      const hasRemarks = reviseSubmissionIds.has(row.submission.id)
      if (statusFilter === 'sent' && (row.submission.grade != null || hasRemarks)) return false
      if (statusFilter === 'revise' && !hasRemarks) return false
      if (statusFilter === 'graded' && row.submission.grade == null) return false
      if (query) {
        const haystack = `${row.student.full_name} ${row.assignment.title} ${
          row.submission.original_name ?? ''
        }`.toLowerCase()
        if (!haystack.includes(query)) return false
      }
      return true
    })
  }, [rows, assignmentFilter, studentFilter, statusFilter, reviseSubmissionIds, search])

  const sentCount = rows.filter(
    (row) => row.submission.grade == null && !reviseSubmissionIds.has(row.submission.id),
  ).length
  const gradedCount = rows.filter((row) => row.submission.grade != null).length
  const reviseCount = rows.filter((row) => reviseSubmissionIds.has(row.submission.id)).length

  const reviewMeta =
    review && active
      ? {
          studentName: review.student.full_name,
          assignmentTitle: review.assignment.title,
          groupName: active.group_name,
          gradeType: review.assignment.grade_type,
        }
      : undefined

  return (
    <AppShell role="admin">
      {disciplinesLoading ? (
        <Spinner label="Загружаем дисциплины…" />
      ) : !active ? (
        <DisciplinePicker role="admin" />
      ) : (
        <>
          <div className="page-head">
            <div>
              <span className="eyebrow">Проверка работ</span>
              <h1>Задания · {active.name}</h1>
              <p>
                {profile?.full_name || active.teacher_name} · группа {active.group_name} ·
                последние отправленные работы сверху
              </p>
            </div>
            <div className="page-head__actions">
              <button
                type="button"
                className="btn btn--ghost btn--sm"
                onClick={() => setRefreshKey((value) => value + 1)}
                disabled={loading}
              >
                <RefreshCw className={loading ? 'spin' : ''} size={16} /> Обновить
              </button>
              <Link to="/admin/journal" className="btn btn--primary btn--sm">
                <BookOpenCheck size={16} /> К журналу
              </Link>
            </div>
          </div>

          <div className="works-stats">
            <div>
              <strong>{rows.length}</strong>
              <span>{plural(rows.length, ['работа', 'работы', 'работ'])}</span>
            </div>
            <div>
              <strong>{gradedCount}</strong>
              <span>оценено</span>
            </div>
            <div>
              <strong>{assignments.length}</strong>
              <span>{plural(assignments.length, ['задание', 'задания', 'заданий'])}</span>
            </div>
            <div>
              <strong>{students.length}</strong>
              <span>{plural(students.length, ['студент', 'студента', 'студентов'])}</span>
            </div>
          </div>

          <div className="filter-tabs" role="tablist" aria-label="Статус работ">
            <button
              type="button"
              className={statusFilter === 'all' ? 'is-active' : ''}
              onClick={() => setStatusFilter('all')}
            >
              Все <span>{rows.length}</span>
            </button>
            <button
              type="button"
              className={statusFilter === 'sent' ? 'is-active' : ''}
              onClick={() => setStatusFilter('sent')}
            >
              На проверке <span>{sentCount}</span>
            </button>
            <button
              type="button"
              className={
                statusFilter === 'revise' ? 'is-active filter-tab--revise' : 'filter-tab--revise'
              }
              onClick={() => setStatusFilter('revise')}
            >
              <MessageSquareWarning size={14} /> Переделать <span>{reviseCount}</span>
            </button>
            <button
              type="button"
              className={statusFilter === 'graded' ? 'is-active' : ''}
              onClick={() => setStatusFilter('graded')}
            >
              Оценено <span>{gradedCount}</span>
            </button>
          </div>

          <div className="works-filter">
            <span className="works-filter__label">
              <Filter size={15} /> Фильтры
            </span>
            <label className="filter-field">
              <span>Задание</span>
              <select
                value={assignmentFilter}
                onChange={(event) => setAssignmentFilter(event.target.value)}
                data-testid="filter-assignment"
              >
                <option value="">Все задания</option>
                {assignments.map((assignment) => (
                  <option key={assignment.id} value={assignment.id}>
                    {assignment.title}
                  </option>
                ))}
              </select>
            </label>
            <label className="filter-field">
              <span>Студент</span>
              <select
                value={studentFilter}
                onChange={(event) => setStudentFilter(event.target.value)}
                data-testid="filter-student"
              >
                <option value="">Все студенты</option>
                {students.map((student) => (
                  <option key={student.id} value={student.id}>
                    {student.full_name}
                  </option>
                ))}
              </select>
            </label>
            <label className="filter-field filter-field--search">
              <span>Поиск</span>
              <div className="input-with-icon">
                <Search size={15} />
                <input
                  value={search}
                  onChange={(event) => setSearch(event.target.value)}
                  placeholder="ФИО или файл"
                />
              </div>
            </label>
          </div>

          {error ? <ErrorBox>{error}</ErrorBox> : null}

          {loading && !rows.length ? (
            <Spinner label="Загружаем сданные работы…" />
          ) : filtered.length ? (
            <div className="works-table-wrap">
              <table className="works-table">
                <thead>
                  <tr>
                    <th>Студент</th>
                    <th>Задание</th>
                    <th>Файл</th>
                    <th>Отправлено</th>
                    <th>Оценка</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {filtered.map((row) => (
                    <tr
                      key={row.submission.id}
                      onClick={() => setReview(row)}
                      className="is-clickable"
                      tabIndex={0}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter') setReview(row)
                      }}
                    >
                      <td>
                        <strong>{row.student.full_name}</strong>
                        <span className="muted">группа {row.student.group_name}</span>
                      </td>
                      <td>
                        <span>{row.assignment.title}</span>
                        <span className="muted">
                          выдано {row.assignment.assigned_date} · {row.assignment.lesson_number} пара
                        </span>
                        {row.assignment.due_at ? (
                          <span
                            className={`works-due ${
                              isOverdue(row.assignment.due_at) ? 'is-overdue' : ''
                            }`}
                          >
                            до {formatDateTime(row.assignment.due_at)}
                          </span>
                        ) : null}
                      </td>
                      <td>
                        {(() => {
                          const files = submissionFilesOf(row.submission)
                          const allDeleted =
                            files.length > 0 && files.every((file) => file.deleted)
                          return (
                            <>
                              {files.length ? (
                                <>
                                  <span
                                    className={`works-file ${
                                      allDeleted ? 'works-file--deleted' : ''
                                    }`}
                                    title={files.map((file) => file.name).join(', ')}
                                  >
                                    {allDeleted ? (
                                      <FileX size={15} />
                                    ) : (
                                      <FolderOpen size={15} />
                                    )}
                                    {files.length > 1
                                      ? `${files.length} файла`
                                      : files[0].name || 'без файла'}
                                  </span>
                                  <span className="muted">
                                    {allDeleted
                                      ? 'удалены после проверки'
                                      : files.length > 1
                                        ? `${formatSize(
                                            files.reduce(
                                              (sum, file) => sum + (file.size ?? 0),
                                              0,
                                            ),
                                          )} всего`
                                        : formatSize(files[0].size)}
                                  </span>
                                </>
                              ) : null}
                              {row.submission.answer_text ? (
                                <span
                                  className="works-answer"
                                  title={row.submission.answer_text}
                                >
                                  <MessageSquare size={14} />{' '}
                                  <LinkedText text={row.submission.answer_text} />
                                </span>
                              ) : !files.length ? (
                                <span className="works-file">
                                  <FolderOpen size={15} /> без файла
                                </span>
                              ) : null}
                            </>
                          )
                        })()}
                      </td>
                      <td>
                        <span>{formatDateTime(row.submission.submitted_at)}</span>
                        <span className="muted">версия {row.submission.version}</span>
                      </td>
                      <td>
                        {row.submission.grade != null ? (
                          <GradeBadge
                            grade={row.submission.grade}
                            type={row.assignment.grade_type}
                            size={14}
                          />
                        ) : reviseSubmissionIds.has(row.submission.id) ? (
                          <span className="status-pill status-pill--revise">
                            <MessageSquareWarning size={13} /> Переделать
                          </span>
                        ) : (
                          <span className="status-pill status-pill--sent">
                            <Clock3 size={13} /> На проверке
                          </span>
                        )}
                      </td>
                      <td>
                        <button
                          type="button"
                          className="btn btn--secondary btn--sm"
                          onClick={(event) => {
                            event.stopPropagation()
                            setReview(row)
                          }}
                        >
                          Проверить <ChevronRight size={15} />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <EmptyState
              icon={
                statusFilter === 'revise' ? (
                  <MessageSquareWarning size={30} />
                ) : (
                  <BookOpenCheck size={30} />
                )
              }
              title={
                statusFilter === 'revise'
                  ? 'Нет работ на доработку'
                  : rows.length
                    ? 'Ничего не найдено'
                    : 'Работ пока нет'
              }
              text={
                statusFilter === 'revise'
                  ? 'Активных замечаний нет. Работа появится здесь, когда вы оставите замечание.'
                  : rows.length
                    ? 'Измените фильтр или поисковый запрос.'
                    : students.length
                      ? 'Студенты группы ещё не загрузили работы. Как только сдадут — они появятся здесь.'
                      : 'В группе пока нет студентов. Они появятся после регистрации с выбором этой группы.'
              }
              action={
                rows.length ? (
                  <button
                    type="button"
                    className="btn btn--ghost btn--sm"
                    onClick={() => {
                      setAssignmentFilter('')
                      setStudentFilter('')
                      setStatusFilter('all')
                      setSearch('')
                    }}
                  >
                    Сбросить фильтры
                  </button>
                ) : undefined
              }
            />
          )}

          <ReviewDrawer
            open={Boolean(review)}
            submissionId={review?.submission.id ?? null}
            mode="admin"
            meta={reviewMeta}
            onClose={() => setReview(null)}
            onChanged={() => {
              setRefreshKey((value) => value + 1)
              toast.notify('Данные работы обновлены')
            }}
          />
        </>
      )}
    </AppShell>
  )
}
