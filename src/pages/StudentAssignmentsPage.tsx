import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import {
  ArrowLeft,
  BookOpenCheck,
  CalendarDays,
  CheckCircle2,
  Clock3,
  Download,
  FileUp,
  FileX,
  FolderOpen,
  Loader2,
  MessageSquare,
  MessageSquareWarning,
  RefreshCw,
  Replace,
  Star,
  Trash2,
} from 'lucide-react'
import { AppShell } from '../components/AppShell'
import { AssignmentAttachments } from '../components/AssignmentAttachments'
import { DisciplinePicker } from '../components/DisciplinePicker'
import { SubmitDialog } from '../components/SubmitDialog'
import { ReviewDrawer } from '../components/ReviewDrawer'
import { Modal } from '../components/Modal'
import { EmptyState, ErrorBox, Spinner } from '../components/Feedback'
import { GradeBadge } from '../components/GradeBadge'
import { LinkedText } from '../components/LinkedText'
import { useAuth } from '../context/AuthContext'
import { useDisciplines } from '../context/DisciplineContext'
import { useToast } from '../context/ToastContext'
import { backend } from '../lib/api'
import { downloadFilesAsZip } from '../lib/downloadFiles'
import { formatDate, formatDateTime, formatSize, plural } from '../lib/format'
import { gradeLabel, isOverdue } from '../lib/grades'
import { submissionFilesOf } from '../lib/submissionFiles'
import type { Assignment, JournalEntry, Submission } from '../lib/types'

type Filter = 'all' | 'todo' | 'sent' | 'revise' | 'graded'

export function StudentAssignmentsPage() {
  const { profile } = useAuth()
  const { active, loading: disciplinesLoading } = useDisciplines()
  const toast = useToast()
  const [assignments, setAssignments] = useState<Assignment[]>([])
  const [submissions, setSubmissions] = useState<Submission[]>([])
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState<Filter>('all')
  const [submitAssignment, setSubmitAssignment] = useState<Assignment | null>(null)
  const [editingSubmission, setEditingSubmission] = useState<Submission | null>(null)
  const [reviewId, setReviewId] = useState<string | null>(null)
  const [detailsTarget, setDetailsTarget] = useState<Assignment | null>(null)
  const [refreshKey, setRefreshKey] = useState(0)
  const [removingSubmissionId, setRemovingSubmissionId] = useState<string | null>(null)
  const [downloadingSubmissionId, setDownloadingSubmissionId] = useState<string | null>(null)
  const loadSeq = useRef(0)

  const load = useCallback(async () => {
    const seq = ++loadSeq.current
    if (!active) {
      setAssignments([])
      setSubmissions([])
      setJournalEntries([])
      setLoading(false)
      return
    }
    setLoading(true)
    setError('')
    try {
      const [assignmentList, allSubmissions, journal] = await Promise.all([
        backend.assignments.list(active.id),
        backend.submissions.mine(),
        backend.journal(active.id),
      ])
      // Пока запрос выполнялся, могло прийти удаление или новый запрос.
      // Устаревший ответ не должен возвращать уже удалённую сдачу в список.
      if (seq !== loadSeq.current) return
      const assignmentIds = new Set(assignmentList.map((assignment) => assignment.id))
      setAssignments(assignmentList)
      setSubmissions(allSubmissions.filter((submission) => assignmentIds.has(submission.assignment_id)))
      setJournalEntries(
        journal.entries.filter((entry) => entry.student_id === profile?.id),
      )
    } catch (err) {
      if (seq !== loadSeq.current) return
      setError((err as Error).message)
    } finally {
      if (seq === loadSeq.current) setLoading(false)
    }
  }, [active, profile?.id])

  useEffect(() => {
    if (!disciplinesLoading) void load()
  }, [load, refreshKey, disciplinesLoading])

  useEffect(() => {
    setFilter('all')
  }, [active?.id])

  const byAssignment = useMemo(() => {
    const map = new Map<string, Submission>()
    for (const submission of submissions) map.set(submission.assignment_id, submission)
    return map
  }, [submissions])

  const reviseIds = useMemo(
    () =>
      new Set(
        journalEntries
          .filter((entry) => entry.grade == null && entry.annotation_count > 0)
          .map((entry) => entry.assignment_id),
      ),
    [journalEntries],
  )

  const submittedCount = assignments.filter((assignment) => byAssignment.has(assignment.id)).length
  const gradedCount = assignments.filter(
    (assignment) => byAssignment.get(assignment.id)?.grade != null,
  ).length
  const reviseCount = assignments.filter((assignment) => reviseIds.has(assignment.id)).length
  const sentCount = Math.max(0, submittedCount - gradedCount - reviseCount)
  const progress = assignments.length ? Math.round((submittedCount / assignments.length) * 100) : 0

  const filtered = useMemo(() => {
    return assignments.filter((assignment) => {
      const submission = byAssignment.get(assignment.id)
      if (filter === 'todo') return !submission
      if (filter === 'revise') return reviseIds.has(assignment.id)
      if (filter === 'sent') {
        return Boolean(submission && submission.grade == null && !reviseIds.has(assignment.id))
      }
      if (filter === 'graded') return submission?.grade != null
      return true
    })
  }, [assignments, byAssignment, filter, reviseIds])

  const reviewMeta = useMemo(() => {
    if (!reviewId) return undefined
    const submission = submissions.find((item) => item.id === reviewId)
    const assignment = assignments.find((item) => item.id === submission?.assignment_id)
    return {
      studentName: profile?.full_name,
      assignmentTitle: assignment?.title,
      groupName: active?.group_name,
      gradeType: assignment?.grade_type,
    }
  }, [reviewId, submissions, assignments, profile, active])

  // Студент может быть granted-доступ к чужой группе: тогда задания группы
  // показываются для просмотра, но сдачу и замену выполнить нельзя.
  const isViewingOtherGroup = Boolean(
    active && profile?.group_name && active.group_name !== profile.group_name,
  )

  const detailsSubmission = detailsTarget
    ? byAssignment.get(detailsTarget.id) ?? null
    : null
  const detailsFiles = submissionFilesOf(detailsSubmission)
  const detailsGraded = detailsSubmission?.grade != null
  const detailsHasRemarks = detailsTarget ? reviseIds.has(detailsTarget.id) : false
  const detailsOverdue =
    detailsTarget != null && !detailsSubmission && isOverdue(detailsTarget.due_at)
  const detailsStatus = detailsGraded
    ? 'graded'
    : detailsHasRemarks
      ? 'revise'
      : detailsSubmission
        ? 'sent'
        : detailsOverdue
          ? 'revise'
          : 'todo'

  const removeSubmission = async (submission: Submission) => {
    if (
      !window.confirm(
        'Удалить работу? Все файлы будут удалены из хранилища, а задание снова появится в списке несданных.',
      )
    ) {
      return
    }
    setRemovingSubmissionId(submission.id)
    try {
      await backend.submissions.remove(submission.id)
      toast.success('Работа удалена')
      // Отменяем ответы запросов, начатых до удаления.
      loadSeq.current += 1
      setSubmissions((current) => current.filter((item) => item.id !== submission.id))
      setDetailsTarget(null)
      setRefreshKey((value) => value + 1)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setRemovingSubmissionId(null)
    }
  }

  const downloadAll = async (
    submission: Submission,
    files: ReturnType<typeof submissionFilesOf>,
    title: string,
  ) => {
    setDownloadingSubmissionId(submission.id)
    try {
      const count = await downloadFilesAsZip(
        files,
        title || 'работа',
        (path) => backend.files.blob(path),
      )
      toast.success(`Скачиваем архив с файлами: ${count}`)
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setDownloadingSubmissionId(null)
    }
  }

  if (!profile?.group_name) {
    return (
      <AppShell role="student">
        <ErrorBox>У профиля не указана группа. Обратитесь к преподавателю.</ErrorBox>
      </AppShell>
    )
  }

  return (
    <AppShell role="student">
      {disciplinesLoading ? (
        <Spinner label="Загружаем дисциплины…" />
      ) : !active ? (
        <DisciplinePicker role="student" />
      ) : (
        <>
      <div className="page-head">
        <div>
          <span className="eyebrow">Учебные работы</span>
          <h1>{active.name} · мои задания</h1>
          <p>
            Группа {active.group_name} ·{' '}
            <Link className="teacher-link" to={`/teacher/${active.teacher_id}`}>
              {active.teacher_name}
            </Link>{' '}
            · сдано {submittedCount} из {assignments.length}{' '}
            {plural(assignments.length, ['задания', 'заданий', 'заданий'])}
          </p>
        </div>
        <div className="page-head__actions">
          <Link to="/journal" className="btn btn--ghost btn--sm">
            <ArrowLeft size={16} /> К журналу
          </Link>
          <button
            type="button"
            className="btn btn--ghost btn--sm"
            onClick={() => setRefreshKey((value) => value + 1)}
            disabled={loading}
          >
            <RefreshCw className={loading ? 'spin' : ''} size={16} /> Обновить
          </button>
        </div>
      </div>

      <section className="progress-card">
        <div className="progress-card__top">
          <div>
            <span className="eyebrow">Прогресс по дисциплине</span>
            <h2>{progress}% работ сдано</h2>
            <p>
              {gradedCount > 0
                ? `Оценено ${gradedCount} ${plural(gradedCount, ['работа', 'работы', 'работ'])}`
                : 'Оценки появятся после проверки преподавателем'}
            </p>
          </div>
          <div className="progress-ring" style={{ ['--progress' as string]: `${progress}%` }}>
            <span>{progress}%</span>
          </div>
        </div>
        <div className="progress-track progress-track--large">
          <div className="progress-bar" style={{ width: `${progress}%` }} />
        </div>
      </section>

      <div className="filter-tabs" role="tablist" aria-label="Фильтр заданий">
        <button
          type="button"
          className={filter === 'all' ? 'is-active' : ''}
          onClick={() => setFilter('all')}
        >
          Все <span>{assignments.length}</span>
        </button>
        <button
          type="button"
          className={filter === 'todo' ? 'is-active' : ''}
          onClick={() => setFilter('todo')}
        >
          К сдаче <span>{assignments.length - submittedCount}</span>
        </button>
        <button
          type="button"
          className={filter === 'sent' ? 'is-active' : ''}
          onClick={() => setFilter('sent')}
        >
          На проверке <span>{sentCount}</span>
        </button>
        <button
          type="button"
          className={filter === 'revise' ? 'is-active filter-tab--revise' : 'filter-tab--revise'}
          onClick={() => setFilter('revise')}
        >
          <MessageSquareWarning size={14} /> Переделать <span>{reviseCount}</span>
        </button>
        <button
          type="button"
          className={filter === 'graded' ? 'is-active' : ''}
          onClick={() => setFilter('graded')}
        >
          Оценено <span>{gradedCount}</span>
        </button>
      </div>

      {error ? <ErrorBox>{error}</ErrorBox> : null}

      {loading && !assignments.length ? (
        <Spinner label="Загружаем задания…" />
      ) : filtered.length ? (
        <div className="assignment-grid">
          {filtered.map((assignment) => {
            const submission = byAssignment.get(assignment.id)
            const files = submissionFilesOf(submission)
            const graded = submission?.grade != null
            const hasRemarks = reviseIds.has(assignment.id)
            const overdue = !submission && isOverdue(assignment.due_at)
            const status = graded
              ? 'graded'
              : hasRemarks
                ? 'revise'
                : submission
                  ? 'sent'
                  : overdue
                    ? 'overdue'
                    : 'todo'
            return (
              <article
                className={`assignment-card assignment-card--${status} assignment-card--clickable`}
                key={assignment.id}
                role="button"
                tabIndex={0}
                aria-label={`Открыть задание «${assignment.title}»`}
                onClick={() => setDetailsTarget(assignment)}
                onKeyDown={(event) => {
                  if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault()
                    setDetailsTarget(assignment)
                  }
                }}
              >
                <header className="assignment-card__head">
                  <span className={`status-pill status-pill--${status}`}>
                    {graded ? (
                      <>
                        <Star size={13} /> Оценено
                      </>
                    ) : hasRemarks ? (
                      <>
                        <MessageSquareWarning size={13} /> Переделать
                      </>
                    ) : submission ? (
                      <>
                        <Clock3 size={13} /> На проверке
                      </>
                    ) : overdue ? (
                      <>
                        <Clock3 size={13} /> Срочно сдать!
                      </>
                    ) : (
                      <>
                        <FileUp size={13} /> Не сдано
                      </>
                    )}
                  </span>
                  <span className="assignment-card__date">
                    <CalendarDays size={14} /> {formatDate(assignment.assigned_date)} ·{' '}
                    {assignment.lesson_number} пара
                  </span>
                  {assignment.due_at ? (
                    <span
                      className={`assignment-card__date assignment-card__date--due ${
                        overdue ? 'is-overdue' : ''
                      }`}
                    >
                      <Clock3 size={14} /> до {formatDateTime(assignment.due_at)}
                    </span>
                  ) : null}
                </header>
                <h3>{assignment.title}</h3>
                {assignment.description ? <p>{assignment.description}</p> : null}
                {assignment.attachments?.length ? (
                  <div onClick={(event) => event.stopPropagation()}>
                    <AssignmentAttachments attachments={assignment.attachments} />
                  </div>
                ) : null}

                {submission ? (
                  <>
                    {files.length ? (
                      <div
                        className={`assignment-card__file ${
                          files.every((file) => file.deleted)
                            ? 'assignment-card__file--deleted'
                            : ''
                        }`}
                      >
                        {files.every((file) => file.deleted) ? (
                          <FileX size={15} />
                        ) : (
                          <FileUp size={15} />
                        )}
                        <div>
                          <strong>
                            {files.length > 1
                              ? `Файлы (${files.length})`
                              : files[0].name || 'Файл не прикреплён'}
                          </strong>
                          {files.map((file) => (
                            <span key={file.id}>
                              {files.length > 1 ? `${file.name} · ` : ''}
                              {file.deleted
                                ? 'удалён после проверки'
                                : formatSize(file.size)}
                            </span>
                          ))}
                          <span className="muted">
                            сдано {formatDateTime(submission.submitted_at)}
                          </span>
                        </div>
                      </div>
                    ) : null}
                    {submission.answer_text ? (
                      <div className="assignment-card__answer">
                        <MessageSquare size={15} />
                        <div>
                          <strong>Ответ текстом</strong>
                          <span>
                            <LinkedText text={submission.answer_text} />
                          </span>
                        </div>
                      </div>
                    ) : null}
                  </>
                ) : null}

                {graded ? (
                  <div className="assignment-card__grade">
                    <GradeBadge
                      grade={submission.grade}
                      type={assignment.grade_type}
                      size={18}
                    />
                    <span>
                      Оценка: <strong>{gradeLabel(assignment.grade_type, submission.grade)}</strong>
                    </span>
                  </div>
                ) : null}

                <footer
                  className="assignment-card__actions"
                  onClick={(event) => event.stopPropagation()}
                >
                  {isViewingOtherGroup ? (
                    <span className="assignment-card__marks">
                      Просмотр группы — сдача недоступна
                    </span>
                  ) : submission ? (
                    <>
                      <button
                        type="button"
                        className="btn btn--secondary btn--sm"
                        onClick={() => setReviewId(submission.id)}
                      >
                        <FolderOpen size={15} /> Открыть работу
                      </button>
                      {submission.grade == null ? (
                        <button
                          type="button"
                          className={`btn ${hasRemarks ? 'btn--revise' : 'btn--ghost'} btn--sm`}
                          onClick={() => {
                            setEditingSubmission(submission)
                            setSubmitAssignment(assignment)
                          }}
                          data-testid={`replace-${assignment.id}`}
                        >
                          <Replace size={15} />{' '}
                          {hasRemarks
                            ? 'Переделать'
                            : files.length
                              ? 'Заменить файлы'
                              : 'Изменить ответ'}
                        </button>
                      ) : null}
                      {files.filter((file) => file.path && !file.deleted).length > 1 ? (
                        <button
                          type="button"
                          className="btn btn--ghost btn--sm"
                          onClick={() => void downloadAll(submission, files, assignment.title)}
                          disabled={downloadingSubmissionId === submission.id}
                        >
                          {downloadingSubmissionId === submission.id ? (
                            <Loader2 className="spin" size={15} />
                          ) : (
                            <Download size={15} />
                          )}{' '}
                          Скачать все
                        </button>
                      ) : null}
                      {submission.grade == null ? (
                        <button
                          type="button"
                          className="btn btn--danger-ghost btn--sm"
                          onClick={() => void removeSubmission(submission)}
                          disabled={removingSubmissionId === submission.id}
                          data-testid={`remove-${assignment.id}`}
                        >
                          {removingSubmissionId === submission.id ? (
                            <Loader2 className="spin" size={15} />
                          ) : (
                            <Trash2 size={15} />
                          )}{' '}
                          Удалить
                        </button>
                      ) : null}
                    </>
                  ) : (
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      onClick={() => {
                        setEditingSubmission(null)
                        setSubmitAssignment(assignment)
                      }}
                      data-testid={`submit-assignment-${assignment.id}`}
                    >
                      <FileUp size={15} /> {overdue ? 'Срочно сдать!' : 'Сдать работу'}
                    </button>
                  )}
                  {hasRemarks ? (
                    <span className="assignment-card__marks assignment-card__marks--revise">
                      <MessageSquareWarning size={14} /> есть замечания — загрузите новую версию
                    </span>
                  ) : null}
                </footer>
              </article>
            )
          })}
        </div>
      ) : (
        <EmptyState
          icon={
            filter === 'graded' ? (
              <CheckCircle2 size={30} />
            ) : filter === 'revise' ? (
              <MessageSquareWarning size={30} />
            ) : (
              <BookOpenCheck size={30} />
            )
          }
          title={
            filter === 'graded'
              ? 'Оценок пока нет'
              : filter === 'todo'
                ? 'Всё сдано!'
                : filter === 'sent'
                  ? 'Нет работ на проверке'
                  : filter === 'revise'
                    ? 'Нет работ на доработку'
                    : 'Заданий пока нет'
          }
          text={
            filter === 'todo'
              ? 'У вас не осталось несданных работ. Преподаватель увидит все загрузки в журнале.'
              : filter === 'revise'
                ? 'Активных замечаний нет. Если преподаватель оставит замечание, задание появится здесь.'
                : 'Новые задания появятся здесь, как только преподаватель их добавит.'
          }
          action={
            <Link to="/journal" className="btn btn--secondary btn--sm">
              Перейти в журнал
            </Link>
          }
        />
      )}

      <Modal
        open={Boolean(detailsTarget)}
        onClose={() => setDetailsTarget(null)}
        title={detailsTarget?.title ?? 'Задание'}
        subtitle={
          detailsTarget
            ? `${active?.name ?? ''} · ${formatDate(detailsTarget.assigned_date)} · ${
                detailsTarget.lesson_number
              } пара`
            : undefined
        }
        size="full"
        className="extra-details-modal"
      >
        {detailsTarget ? (
          <div className="extra-details">
            <div className={`extra-details__banner extra-details__banner--${detailsStatus}`}>
              <div className="extra-details__banner-icon">
                {detailsGraded ? (
                  <Star size={20} />
                ) : detailsHasRemarks ? (
                  <MessageSquareWarning size={20} />
                ) : detailsSubmission ? (
                  <Clock3 size={20} />
                ) : detailsOverdue ? (
                  <Clock3 size={20} />
                ) : (
                  <FileUp size={20} />
                )}
              </div>
              <div className="extra-details__banner-text">
                <strong>
                  {detailsGraded
                    ? 'Работа проверена'
                    : detailsHasRemarks
                      ? 'Нужно переделать'
                      : detailsSubmission
                        ? 'Работа на проверке'
                        : detailsOverdue
                          ? 'Срок сдачи прошёл'
                          : 'Работа ещё не сдана'}
                </strong>
                <span>
                  {detailsGraded
                    ? `Оценка: ${gradeLabel(detailsTarget.grade_type, detailsSubmission?.grade)}.`
                    : detailsHasRemarks
                      ? 'Преподаватель оставил замечания — загрузите новую версию.'
                      : detailsSubmission
                        ? 'Преподаватель проверит работу и выставит оценку.'
                        : detailsOverdue
                          ? 'Работа не сдана. Отправьте файл, если преподаватель ещё принимает работы.'
                          : 'Прикрепите файл или напишите ответ, пока не истёк срок.'}
                </span>
              </div>
              {detailsGraded ? (
                <div className="extra-details__banner-side">
                  <GradeBadge
                    grade={detailsSubmission?.grade}
                    type={detailsTarget.grade_type}
                    size={18}
                  />
                </div>
              ) : null}
            </div>

            <div className="extra-details__meta">
              <span>
                <CalendarDays size={14} /> {formatDate(detailsTarget.assigned_date)} ·{' '}
                {detailsTarget.lesson_number} пара
              </span>
              {detailsTarget.due_at ? (
                <span className={detailsOverdue ? 'deadline-red' : ''}>
                  <Clock3 size={14} /> до {formatDateTime(detailsTarget.due_at)}
                </span>
              ) : null}
            </div>

            <section className="extra-details__section">
              <h3 className="extra-details__heading">Условие задания</h3>
              <p className="extra-details__desc">
                {detailsTarget.description?.trim() || 'Описание не добавлено.'}
              </p>
            </section>

            {detailsTarget.attachments?.length ? (
              <section className="extra-details__section">
                <h3 className="extra-details__heading">Файлы задания</h3>
                <AssignmentAttachments attachments={detailsTarget.attachments} />
              </section>
            ) : null}

            <section className="extra-details__section">
              <h3 className="extra-details__heading">Ваша работа</h3>
              {detailsSubmission ? (
                <div className="extra-details__work">
                  {detailsFiles.length ? (
                    <div
                      className={`assignment-card__file ${
                        detailsFiles.every((file) => file.deleted)
                          ? 'assignment-card__file--deleted'
                          : ''
                      }`}
                    >
                      {detailsFiles.every((file) => file.deleted) ? (
                        <FileX size={18} />
                      ) : (
                        <FileUp size={18} />
                      )}
                      <div>
                        <strong>
                          {detailsFiles.length > 1
                            ? `Файлы (${detailsFiles.length})`
                            : detailsFiles[0].name || 'Файл не прикреплён'}
                        </strong>
                        {detailsFiles.map((file) => (
                          <span key={file.id}>
                            {detailsFiles.length > 1 ? `${file.name} · ` : ''}
                            {file.deleted
                              ? 'удалён после проверки'
                              : formatSize(file.size)}
                          </span>
                        ))}
                        <span className="muted">
                          сдано {formatDateTime(detailsSubmission.submitted_at)}
                        </span>
                      </div>
                    </div>
                  ) : null}
                  {detailsSubmission.answer_text ? (
                    <div className="assignment-card__answer">
                      <MessageSquare size={16} />
                      <div>
                        <strong>Ответ текстом</strong>
                        <span>
                          <LinkedText text={detailsSubmission.answer_text} />
                        </span>
                      </div>
                    </div>
                  ) : null}
                </div>
              ) : (
                <div className="extra-details__empty">
                  <FileUp size={18} /> Работа ещё не сдана.
                </div>
              )}
            </section>

            <div className="extra-details__actions">
              {isViewingOtherGroup ? (
                <span className="assignment-card__marks">
                  Просмотр группы — сдача недоступна
                </span>
              ) : detailsSubmission ? (
                <>
                  <button
                    type="button"
                    className="btn btn--secondary btn--sm"
                    onClick={() => {
                      setDetailsTarget(null)
                      setReviewId(detailsSubmission.id)
                    }}
                  >
                    <FolderOpen size={15} /> Открыть работу
                  </button>
                  {detailsSubmission.grade == null ? (
                    <button
                      type="button"
                      className="btn btn--primary btn--sm"
                      onClick={() => {
                        setDetailsTarget(null)
                        setEditingSubmission(detailsSubmission)
                        setSubmitAssignment(detailsTarget)
                      }}
                    >
                      <Replace size={15} />{' '}
                      {detailsHasRemarks
                        ? 'Переделать'
                        : detailsFiles.length
                          ? 'Заменить файлы'
                          : 'Изменить ответ'}
                    </button>
                  ) : null}
                  {detailsFiles.filter((file) => file.path && !file.deleted).length > 1 ? (
                    <button
                      type="button"
                      className="btn btn--ghost btn--sm"
                      onClick={() =>
                        void downloadAll(
                          detailsSubmission,
                          detailsFiles,
                          detailsTarget?.title || 'работа',
                        )
                      }
                      disabled={downloadingSubmissionId === detailsSubmission.id}
                    >
                      {downloadingSubmissionId === detailsSubmission.id ? (
                        <Loader2 className="spin" size={15} />
                      ) : (
                        <Download size={15} />
                      )}{' '}
                      Скачать все
                    </button>
                  ) : null}
                  {detailsSubmission.grade == null ? (
                    <button
                      type="button"
                      className="btn btn--danger-ghost btn--sm"
                      onClick={() => void removeSubmission(detailsSubmission)}
                      disabled={removingSubmissionId === detailsSubmission.id}
                    >
                      {removingSubmissionId === detailsSubmission.id ? (
                        <Loader2 className="spin" size={15} />
                      ) : (
                        <Trash2 size={15} />
                      )}{' '}
                      Удалить
                    </button>
                  ) : null}
                </>
              ) : (
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={() => {
                    setDetailsTarget(null)
                    setEditingSubmission(null)
                    setSubmitAssignment(detailsTarget)
                  }}
                >
                  <FileUp size={15} /> {detailsOverdue ? 'Срочно сдать!' : 'Сдать работу'}
                </button>
              )}
            </div>
          </div>
        ) : null}
      </Modal>

      <SubmitDialog
        open={Boolean(submitAssignment)}
        onClose={() => {
          setSubmitAssignment(null)
          setEditingSubmission(null)
        }}
        assignment={submitAssignment}
        submission={editingSubmission}
        onUploaded={() => {
          setRefreshKey((value) => value + 1)
          setEditingSubmission(null)
        }}
      />

      <ReviewDrawer
        open={Boolean(reviewId)}
        submissionId={reviewId}
        mode="student"
        meta={reviewMeta}
        onClose={() => setReviewId(null)}
        onChanged={() => setRefreshKey((value) => value + 1)}
      />
        </>
      )}
    </AppShell>
  )
}
