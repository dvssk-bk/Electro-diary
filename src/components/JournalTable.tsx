import { useEffect, useMemo, useState } from 'react'
import {
  ArrowDownAZ,
  ArrowUpAZ,
  CalendarDays,
  ChevronDown,
  Clock3,
  FileUp,
  Pencil,
  Plus,
  Trash2,
  Trophy,
  UserRoundPlus,
} from 'lucide-react'
import type { Assignment, JournalData, JournalEntry, Profile } from '../lib/types'
import { formatDate, formatDateShort, formatDateTime } from '../lib/format'
import { gradeLabel, gradeRatio, isOverdue } from '../lib/grades'
import { splitName, primaryName } from '../lib/name'
import { Avatar } from './Avatar'
import { GradeBadge } from './GradeBadge'
import { Modal } from './Modal'
import { AssignmentAttachments } from './AssignmentAttachments'

type SortMode = 'name-asc' | 'name-desc' | 'performance'

interface JournalTableProps {
  data: JournalData
  disciplineName: string
  groupName: string
  teacherName: string
  mode: 'student' | 'admin'
  currentStudentId?: string
  onOpenSubmission?: (submissionId: string) => void
  onSubmitAssignment?: (assignment: Assignment) => void
  onCellClick?: (student: Profile, assignment: Assignment, entry: JournalEntry | null) => void
  onEditAssignment?: (assignment: Assignment) => void
  onDeleteAssignment?: (assignment: Assignment) => void
  onOpenStudentProfile?: (studentId: string) => void
  actions?: React.ReactNode
}

function entryKey(assignmentId: string, studentId: string): string {
  return `${assignmentId}:${studentId}`
}

export function JournalTable({
  data,
  disciplineName,
  groupName,
  teacherName,
  mode,
  currentStudentId,
  onOpenSubmission,
  onSubmitAssignment,
  onCellClick,
  onEditAssignment,
  onDeleteAssignment,
  onOpenStudentProfile,
  actions,
}: JournalTableProps) {
  const [sortMode, setSortMode] = useState<SortMode>('name-asc')
  const [expandedStudentId, setExpandedStudentId] = useState<string | null>(
    currentStudentId ?? null,
  )
  const [detailsAssignment, setDetailsAssignment] = useState<Assignment | null>(null)

  useEffect(() => {
    if (currentStudentId) setExpandedStudentId(currentStudentId)
  }, [currentStudentId])

  const entryMap = useMemo(() => {
    const map = new Map<string, JournalEntry>()
    for (const entry of data.entries) {
      map.set(entryKey(entry.assignment_id, entry.student_id), entry)
    }
    return map
  }, [data.entries])

  const assignmentMap = useMemo(() => {
    const map = new Map<string, Assignment>()
    for (const assignment of data.assignments) map.set(assignment.id, assignment)
    return map
  }, [data.assignments])

  const statsByStudent = useMemo(() => {
    const map = new Map<string, { submitted: number; graded: number; sum: number }>()
    for (const student of data.students) {
      map.set(student.id, { submitted: 0, graded: 0, sum: 0 })
    }
    for (const entry of data.entries) {
      const stat = map.get(entry.student_id)
      if (!stat) continue
      stat.submitted += 1
      if (entry.grade != null) {
        const assignment = assignmentMap.get(entry.assignment_id)
        stat.graded += 1
        stat.sum += gradeRatio(assignment?.grade_type, entry.grade)
      }
    }
    return map
  }, [data.entries, data.students, assignmentMap])

  const students = useMemo(() => {
    const list = [...data.students]
    if (sortMode === 'name-asc') {
      list.sort((a, b) => a.full_name.localeCompare(b.full_name, 'ru'))
    } else if (sortMode === 'name-desc') {
      list.sort((a, b) => b.full_name.localeCompare(a.full_name, 'ru'))
    } else {
      list.sort((a, b) => {
        const sa = statsByStudent.get(a.id) ?? { submitted: 0, graded: 0, sum: 0 }
        const sb = statsByStudent.get(b.id) ?? { submitted: 0, graded: 0, sum: 0 }
        const avgA = sa.graded ? sa.sum / sa.graded : 0
        const avgB = sb.graded ? sb.sum / sb.graded : 0
        if (avgA !== avgB) return avgB - avgA
        if (sa.submitted !== sb.submitted) return sb.submitted - sa.submitted
        return a.full_name.localeCompare(b.full_name, 'ru')
      })
    }
    return list
  }, [data.students, sortMode, statsByStudent])

  const totalCells = students.length * data.assignments.length
  const totalSubmitted = data.entries.length

  const detailsEntries = detailsAssignment
    ? data.entries.filter((entry) => entry.assignment_id === detailsAssignment.id)
    : []
  const detailsReviewedEntry = detailsEntries.find((entry) => entry.grade != null) ?? null

  const handleCell = (
    student: Profile,
    assignment: Assignment,
    entry: JournalEntry | null,
  ) => {
    if (mode === 'admin') {
      onCellClick?.(student, assignment, entry)
      return
    }
    if (student.id !== currentStudentId) return
    if (entry?.submission_id) {
      onOpenSubmission?.(entry.submission_id)
    } else {
      onSubmitAssignment?.(assignment)
    }
  }

  return (
    <section className="journal-card">
      <header className="journal-card__head">
        <div className="journal-card__title">
          <div>
            <span className="eyebrow">Рапортичка</span>
            <h2>{disciplineName}</h2>
            <p>
              Группа <strong>{groupName || '—'}</strong> · преподаватель{' '}
              <strong>{teacherName || '—'}</strong>
            </p>
          </div>
        </div>
        <div className="journal-card__stats">
          <span>
            <b>{students.length}</b> студ.
          </span>
          <span>
            <b>{data.assignments.length}</b> заданий
          </span>
          <span>
            <b>{totalSubmitted}</b> из <b>{totalCells}</b> сдано
          </span>
        </div>
      </header>

      <div className="journal-toolbar">
        <div className="sort-control" role="group" aria-label="Сортировка студентов">
          <button
            type="button"
            className={sortMode === 'name-asc' ? 'is-active' : ''}
            onClick={() => setSortMode('name-asc')}
            title="По фамилии А→Я"
          >
            <ArrowDownAZ size={16} /> А→Я
          </button>
          <button
            type="button"
            className={sortMode === 'name-desc' ? 'is-active' : ''}
            onClick={() => setSortMode('name-desc')}
            title="По фамилии Я→А"
          >
            <ArrowUpAZ size={16} /> Я→А
          </button>
          <button
            type="button"
            className={sortMode === 'performance' ? 'is-active' : ''}
            onClick={() => setSortMode('performance')}
            title="Отличники первыми"
          >
            <Trophy size={16} /> По успеваемости
          </button>
        </div>
        {actions ? <div className="journal-toolbar__actions">{actions}</div> : null}
      </div>

      {!students.length ? (
        <div className="journal-notice" data-testid="journal-empty-students">
          <span className="journal-notice__icon">
            <UserRoundPlus size={20} />
          </span>
          <div>
            <strong>В группе пока нет студентов</strong>
            <p>
              Рапортичка заполнится автоматически: студенты появятся здесь после регистрации с
              выбором этой группы.
            </p>
          </div>
        </div>
      ) : null}

      <div className="journal-scroll">
        <table className="journal-table journal-table--students">
          <thead>
            <tr>
              <th className="student-col">Студент</th>
              {data.assignments.map((assignment, index) => (
                <th key={assignment.id} className="assignment-col" scope="col">
                  <div className="assignment-head">
                    <span className="assignment-head__top">
                      <span className="task-cell__index">
                        {String(index + 1).padStart(2, '0')}
                      </span>
                      {mode === 'admin' ? (
                        <span className="assignment-head__actions">
                          <button
                            type="button"
                            className="mini-icon-btn"
                            title="Редактировать задание"
                            aria-label="Редактировать задание"
                            onClick={() => onEditAssignment?.(assignment)}
                          >
                            <Pencil size={13} />
                          </button>
                          <button
                            type="button"
                            className="mini-icon-btn mini-icon-btn--danger"
                            title="Удалить задание"
                            aria-label="Удалить задание"
                            onClick={() => onDeleteAssignment?.(assignment)}
                          >
                            <Trash2 size={13} />
                          </button>
                        </span>
                      ) : null}
                    </span>
                    <span className="assignment-head__title" title={assignment.title}>
                      {assignment.title}
                    </span>
                    {assignment.description ? (
                      <span className="assignment-head__desc">{assignment.description}</span>
                    ) : null}
                    {assignment.description ? (
                      <button
                        type="button"
                        className="btn btn--ghost btn--sm assignment-head__more"
                        onClick={() => setDetailsAssignment(assignment)}
                        data-testid={`assignment-more-${assignment.id}`}
                      >
                        Подробнее
                      </button>
                    ) : null}
                    <span className="assignment-head__meta">
                      <span title={formatDate(assignment.assigned_date)}>
                        <CalendarDays size={11} /> {formatDateShort(assignment.assigned_date)}
                      </span>
                      <span className="lesson-chip" title={`${assignment.lesson_number} пара`}>
                        {assignment.lesson_number} пара
                      </span>
                    </span>
                    {assignment.due_at ? (
                      <span
                        className={`assignment-head__due ${
                          isOverdue(assignment.due_at) ? 'is-overdue' : ''
                        }`}
                        title={`Дедлайн: ${formatDateTime(assignment.due_at)}`}
                      >
                        <Clock3 size={11} /> до {formatDateTime(assignment.due_at)}
                      </span>
                    ) : null}
                  </div>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.assignments.length === 0 ? (
              <tr>
                <td className="journal-placeholder" colSpan={1}>
                  Заданий пока нет.{' '}
                  {mode === 'admin' ? 'Добавьте первое задание.' : 'Скоро появятся.'}
                </td>
              </tr>
            ) : null}
            {students.map((student) => {
              const stat = statsByStudent.get(student.id)
              const isOwn = student.id === currentStudentId
              const { patronymic } = splitName(student.full_name)
              const displayName = primaryName(student.full_name)
              return (
                <tr key={student.id} className={isOwn ? 'is-own' : ''}>
                  <th className="student-col" scope="row" title={student.full_name}>
                    <span className="student-col__profile">
                      <button
                        type="button"
                        className="student-col__avatar-btn"
                        onClick={() => onOpenStudentProfile?.(student.id)}
                        title={`Открыть профиль ${student.full_name}`}
                        aria-label={`Открыть профиль ${student.full_name}`}
                        data-testid={`open-student-${student.id}`}
                      >
                        <Avatar profile={student} size="sm" />
                      </button>
                      <span className="student-col__names">
                        <span className="student-col__name">{displayName}</span>
                        {patronymic ? (
                          <span className="student-col__rest">{patronymic}</span>
                        ) : null}
                      </span>
                    </span>
                    <span className="student-col__count">
                      {stat?.submitted ?? 0} из {data.assignments.length} сдано
                    </span>
                    {isOwn ? <span className="student-col__you">вы</span> : null}
                  </th>
                  {data.assignments.map((assignment) => {
                    const entry = entryMap.get(entryKey(assignment.id, student.id)) ?? null
                    const isAdmin = mode === 'admin'
                    const canSubmit = !isAdmin && isOwn && !entry
                    const overdue = isOverdue(assignment.due_at)
                    const showUrgent = overdue && !entry && (isAdmin || isOwn)
                    const hasRemarks = Boolean(
                      entry &&
                        entry.grade == null &&
                        entry.annotation_count > 0 &&
                        (isAdmin || isOwn),
                    )
                    return (
                      <td
                        key={assignment.id}
                        className={`journal-cell ${isOwn ? 'is-own' : ''} ${
                          isAdmin || (isOwn && (entry || canSubmit)) ? 'is-clickable' : ''
                        }`}
                        onClick={() => handleCell(student, assignment, entry)}
                        title={
                          showUrgent
                            ? `Дедлайн прошёл: ${formatDateTime(assignment.due_at)}`
                            : hasRemarks
                              ? `Замечаний: ${entry?.annotation_count ?? 0} — нужно исправить`
                              : entry?.appeal_pending
                                ? 'Апелляция на рассмотрении'
                              : isAdmin
                                ? 'Изменить отметку'
                                : canSubmit
                                  ? 'Сдать работу'
                                  : entry?.grade != null
                                    ? `Оценка: ${gradeLabel(
                                        assignment.grade_type,
                                        entry.grade,
                                      )}`
                                    : entry
                                      ? 'Работа сдана'
                                      : ''
                        }
                      >
                        {entry ? (
                          hasRemarks ? (
                            <span className="journal-cell__status">
                              <span
                                className="revise-cell"
                                data-testid={`revise-cell-${assignment.id}-${student.id}`}
                              >
                                Исправить
                              </span>
                            </span>
                          ) : entry.grade != null ? (
                            <span className="journal-cell__grade">
                              <GradeBadge
                                grade={entry.grade}
                                type={assignment.grade_type}
                                variant="cell"
                              />
                              {entry.appeal_pending ? (
                                <span
                                  className="appeal-dot"
                                  title="Апелляция на рассмотрении"
                                  aria-label="Апелляция на рассмотрении"
                                  data-testid={`appeal-dot-${assignment.id}-${student.id}`}
                                />
                              ) : null}
                            </span>
                          ) : (
                            <span className="mark-plus">+</span>
                          )
                        ) : showUrgent ? (
                          <span
                            className="urgent-cell"
                            data-testid={`urgent-cell-${assignment.id}-${student.id}`}
                          >
                            Срочно сдать!
                          </span>
                        ) : canSubmit ? (
                          <button
                            type="button"
                            className="submit-cell-btn"
                            onClick={(event) => {
                              event.stopPropagation()
                              onSubmitAssignment?.(assignment)
                            }}
                            data-testid={`submit-cell-${assignment.id}`}
                          >
                            <Plus size={13} /> Сдать
                          </button>
                        ) : (
                          <span className="cell-empty" aria-label="Не сдано" />
                        )}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>

      {students.length ? (
        <div className="journal-mobile" data-testid="journal-mobile">
          <p className="journal-mobile__hint">
            {mode === 'admin'
              ? 'Нажмите на студента, чтобы раскрыть задания. Нажмите на строку задания, чтобы изменить отметку.'
              : 'Ваша строка раскрыта. Нажмите на задание, чтобы сдать работу или открыть её.'}
          </p>
          {students.map((student) => {
            const stat = statsByStudent.get(student.id)
            const isOwn = student.id === currentStudentId
            const expanded = expandedStudentId === student.id
            const { patronymic } = splitName(student.full_name)
            return (
              <article
                key={student.id}
                className={`journal-mobile__student ${isOwn ? 'is-own' : ''} ${
                  expanded ? 'is-open' : ''
                }`}
                data-testid={`mobile-student-${student.id}`}
              >
                <div className="journal-mobile__student-head">
                  <button
                    type="button"
                    className="journal-mobile__avatar-btn"
                    onClick={() => onOpenStudentProfile?.(student.id)}
                    title={`Открыть профиль ${student.full_name}`}
                    aria-label={`Открыть профиль ${student.full_name}`}
                    data-testid={`mobile-open-student-${student.id}`}
                  >
                    <Avatar
                      profile={student}
                      size="md"
                      className="journal-mobile__avatar"
                    />
                  </button>
                  <button
                    type="button"
                    className="journal-mobile__expand"
                    onClick={() => setExpandedStudentId(expanded ? null : student.id)}
                    aria-expanded={expanded}
                  >
                    <span className="journal-mobile__who">
                      <strong>{primaryName(student.full_name)}</strong>
                      <span>
                        {patronymic ? `${patronymic} · ` : 'студент · '}
                        {stat?.submitted ?? 0} из {data.assignments.length} сдано
                      </span>
                    </span>
                    {isOwn ? <span className="journal-mobile__you">вы</span> : null}
                    <ChevronDown className="journal-mobile__chevron" size={18} />
                  </button>
                </div>

                {expanded ? (
                  <div className="journal-mobile__assignments">
                    {data.assignments.length ? (
                      data.assignments.map((assignment, index) => {
                        const entry = entryMap.get(entryKey(assignment.id, student.id)) ?? null
                        const isAdmin = mode === 'admin'
                        const canSubmit = !isAdmin && isOwn && !entry
                        const overdue = isOverdue(assignment.due_at)
                        const showUrgent = overdue && !entry && (isAdmin || isOwn)
                        const hasRemarks = Boolean(
                          entry &&
                            entry.grade == null &&
                            entry.annotation_count > 0 &&
                            (isAdmin || isOwn),
                        )
                        const actionable =
                          isAdmin || (isOwn && Boolean(entry || canSubmit))
                        return (
                          <div
                            key={assignment.id}
                            className={`journal-mobile__assignment ${isOwn ? 'is-own' : ''}`}
                          >
                            <button
                              type="button"
                              className="journal-mobile__assignment-main"
                              onClick={() => handleCell(student, assignment, entry)}
                              disabled={!actionable}
                              data-testid={`mobile-cell-${assignment.id}-${student.id}`}
                              title={
                                showUrgent
                                  ? `Дедлайн прошёл: ${formatDateTime(assignment.due_at)}`
                                  : hasRemarks
                                    ? `Замечаний: ${entry?.annotation_count ?? 0} — нужно исправить`
                                    : isAdmin
                                      ? 'Изменить отметку'
                                      : canSubmit
                                        ? 'Сдать работу'
                                        : entry?.grade != null
                                          ? `Оценка: ${gradeLabel(
                                              assignment.grade_type,
                                              entry.grade,
                                            )}`
                                          : entry
                                            ? 'Работа сдана'
                                            : ''
                              }
                            >
                              <span className="journal-mobile__index">
                                {String(index + 1).padStart(2, '0')}
                              </span>
                              <span className="journal-mobile__task">
                                <strong title={assignment.title}>{assignment.title}</strong>
                                <span>
                                  {formatDateShort(assignment.assigned_date)} ·{' '}
                                  {assignment.lesson_number} пара
                                </span>
                                {assignment.due_at ? (
                                  <span
                                    className={`journal-mobile__due ${
                                      overdue ? 'is-overdue' : ''
                                    }`}
                                  >
                                    до {formatDateTime(assignment.due_at)}
                                  </span>
                                ) : null}
                              </span>
                              <span className="journal-mobile__status">
                                {entry ? (
                                  hasRemarks ? (
                                    <span className="revise-cell">Исправить</span>
                                  ) : entry.grade != null ? (
                                    <span className="journal-cell__grade">
                                      <GradeBadge
                                        grade={entry.grade}
                                        type={assignment.grade_type}
                                        variant="cell"
                                      />
                                      {entry.appeal_pending ? (
                                        <span
                                          className="appeal-dot"
                                          title="Апелляция на рассмотрении"
                                          aria-label="Апелляция на рассмотрении"
                                        />
                                      ) : null}
                                    </span>
                                  ) : (
                                    <span className="mark-plus">+</span>
                                  )
                                ) : showUrgent ? (
                                  <span className="urgent-cell">Срочно сдать!</span>
                                ) : canSubmit ? (
                                  <span className="submit-cell-btn">
                                    <Plus size={12} /> Сдать
                                  </span>
                                ) : (
                                  <span className="cell-empty" aria-label="Не сдано" />
                                )}
                              </span>
                            </button>
                            {isAdmin ? (
                              <span className="journal-mobile__assignment-actions">
                                <button
                                  type="button"
                                  className="mini-icon-btn"
                                  title="Редактировать задание"
                                  aria-label="Редактировать задание"
                                  onClick={() => onEditAssignment?.(assignment)}
                                >
                                  <Pencil size={13} />
                                </button>
                                <button
                                  type="button"
                                  className="mini-icon-btn mini-icon-btn--danger"
                                  title="Удалить задание"
                                  aria-label="Удалить задание"
                                  onClick={() => onDeleteAssignment?.(assignment)}
                                >
                                  <Trash2 size={13} />
                                </button>
                              </span>
                            ) : null}
                          </div>
                        )
                      })
                    ) : (
                      <div className="journal-mobile__empty">Заданий пока нет.</div>
                    )}
                  </div>
                ) : null}
              </article>
            )
          })}
        </div>
      ) : null}

      <footer className="journal-legend">
        <span>
          <b className="mark-plus">+</b> сдано
        </span>
        <span>
          <span className="revise-cell">Исправить</span> есть замечания
        </span>
        <span>
          <GradeBadge grade={5} type="stars" size={13} variant="cell" /> оценки 1–5
        </span>
        <span>
          <GradeBadge grade={1} type="pass_fail" variant="cell" /> зачёт
        </span>
        <span>
          <GradeBadge grade={87} type="points" variant="cell" /> баллы 0–100
        </span>
        <span className="cell-empty" /> не сдано
        {mode === 'admin' ? (
          <span className="muted">Клик по ячейке — редактирование</span>
        ) : (
          <span className="muted">Ваша строка подсвечена · журнал можно прокручивать</span>
        )}
      </footer>

      <Modal
        open={Boolean(detailsAssignment)}
        onClose={() => setDetailsAssignment(null)}
        title={detailsAssignment?.title ?? 'Задание'}
        subtitle={
          detailsAssignment
            ? `${disciplineName} · группа ${groupName || '—'} · ${teacherName || '—'}`
            : undefined
        }
        size="full"
        className="extra-details-modal"
      >
        {detailsAssignment ? (
          <div className="extra-details">
            <div className="extra-details__meta">
              <span>
                <CalendarDays size={14} /> {formatDate(detailsAssignment.assigned_date)} ·{' '}
                {detailsAssignment.lesson_number} пара
              </span>
              {detailsAssignment.due_at ? (
                <span className={isOverdue(detailsAssignment.due_at) ? 'deadline-red' : ''}>
                  <Clock3 size={14} /> до {formatDateTime(detailsAssignment.due_at)}
                </span>
              ) : null}
              <span>{data.entries.filter((entry) => entry.assignment_id === detailsAssignment.id).length} работ сдано</span>
            </div>

            <section className="extra-details__section">
              <h3 className="extra-details__heading">Условие задания</h3>
              <p className="extra-details__desc">
                {detailsAssignment.description?.trim() || 'Описание не добавлено.'}
              </p>
            </section>

            {detailsAssignment.attachments?.length ? (
              <section className="extra-details__section">
                <h3 className="extra-details__heading">Файлы задания</h3>
                <AssignmentAttachments attachments={detailsAssignment.attachments} />
              </section>
            ) : null}

            <section className="extra-details__section">
              <h3 className="extra-details__heading">Статус</h3>
              <div className="extra-details__empty">
                <FileUp size={18} />
                {detailsReviewedEntry ? (
                  <span>
                    Работа проверена: {gradeLabel(detailsAssignment.grade_type, detailsReviewedEntry.grade)}.
                  </span>
                ) : detailsEntries.length ? (
                  <span>Работа сдана и ожидает проверки.</span>
                ) : (
                  <span>Работа ещё не сдана. Студенты получат задание через этот журнал.</span>
                )}
              </div>
            </section>
          </div>
        ) : null}
      </Modal>
    </section>
  )
}
