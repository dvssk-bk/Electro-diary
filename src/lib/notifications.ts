import { backend } from './api'
import { gradeLabel } from './grades'
import type { Assignment, Discipline, Role } from './types'

const DAY_MS = 86_400_000
const SOON_MS = 3 * DAY_MS
const RECENT_MS = 30 * DAY_MS
const MAX_NOTIFICATIONS = 50

export type NotificationKind =
  | 'grade'
  | 'review'
  | 'appeal'
  | 'annotation'
  | 'deadline'
  | 'overdue'
  | 'extra'

export type NotificationTone = 'info' | 'success' | 'warning' | 'danger'

export interface AppNotification {
  /** Стабильный идентификатор события: по нему хранится отметка «прочитано». */
  id: string
  kind: NotificationKind
  title: string
  message: string
  /** Время события или дедлайна в ISO-формате. */
  at: string | null
  /** Куда перейти по клику. */
  href: string
  tone: NotificationTone
}

function timeValue(value: string | null | undefined): number | null {
  if (!value) return null
  const parsed = new Date(value).getTime()
  return Number.isFinite(parsed) ? parsed : null
}

function pushDeadline(
  items: AppNotification[],
  assignment: Pick<Assignment, 'id' | 'title' | 'due_at'>,
  submitted: boolean,
  href: string,
) {
  if (submitted) return
  const due = timeValue(assignment.due_at)
  if (due == null) return
  const diff = due - Date.now()
  if (diff < 0) {
    items.push({
      id: `overdue:${assignment.id}`,
      kind: 'overdue',
      title: 'Работа просрочена',
      message: assignment.title,
      at: assignment.due_at,
      href,
      tone: 'danger',
    })
    return
  }
  if (diff <= SOON_MS) {
    items.push({
      id: `deadline:${assignment.id}`,
      kind: 'deadline',
      title: 'Скоро дедлайн',
      message: assignment.title,
      at: assignment.due_at,
      href,
      tone: 'warning',
    })
  }
}

async function buildStudentNotifications(
  profileId: string,
  disciplines: Discipline[],
): Promise<AppNotification[]> {
  const items: AppNotification[] = []

  const [submissionsResult, extraAssignmentsResult, extraSubmissionsResult] = await Promise.allSettled([
    backend.submissions.mine(),
    backend.extra.list(),
    backend.extra.mine(),
  ])

  const submissions =
    submissionsResult.status === 'fulfilled' ? submissionsResult.value : []
  const extraAssignments =
    extraAssignmentsResult.status === 'fulfilled' ? extraAssignmentsResult.value : []
  const extraSubmissions =
    extraSubmissionsResult.status === 'fulfilled' ? extraSubmissionsResult.value : []
  const submissionsByAssignment = new Map(
    submissions.map((submission) => [submission.assignment_id, submission]),
  )

  const disciplineData = await Promise.all(
    disciplines.map(async (discipline) => {
      const [assignments, journal] = await Promise.all([
        backend.assignments.list(discipline.id).catch(() => [] as Assignment[]),
        backend.journal(discipline.id).catch(() => null),
      ])
      return { discipline, assignments, journal }
    }),
  )

  for (const { assignments, journal } of disciplineData) {
    const entries = journal?.entries.filter((entry) => entry.student_id === profileId) ?? []
    const entriesByAssignment = new Map(entries.map((entry) => [entry.assignment_id, entry]))

    for (const assignment of assignments) {
      const submission = submissionsByAssignment.get(assignment.id)
      pushDeadline(items, assignment, Boolean(submission), '/assignments')

      if (submission && submission.grade != null) {
        const at = submission.reviewed_at ?? submission.updated_at
        items.push({
          id: `grade:${submission.id}:${at}`,
          kind: 'grade',
          title: `Оценка: ${gradeLabel(assignment.grade_type, submission.grade)}`,
          message: assignment.title,
          at,
          href: '/journal',
          tone: 'success',
        })
      }
    }

    for (const entry of entries) {
      if (entry.annotation_count <= 0 || entry.grade != null) continue
      const assignment = assignments.find((item) => item.id === entry.assignment_id)
      if (!assignment) continue
      const submission = submissionsByAssignment.get(entry.assignment_id)
      items.push({
        id: `annotation:${entry.submission_id ?? entry.assignment_id}:${entry.annotation_count}`,
        kind: 'annotation',
        title: 'Есть замечания к работе',
        message: assignment.title,
        at: submission?.updated_at ?? null,
        href: '/assignments',
        tone: 'warning',
      })
    }
  }

  const extraSubmissionByAssignment = new Map(
    extraSubmissions.map((submission) => [submission.assignment_id, submission]),
  )
  for (const assignment of extraAssignments) {
    const submission = extraSubmissionByAssignment.get(assignment.id)
    pushDeadline(items, assignment, Boolean(submission), '/extra')
    if (submission && submission.grade != null) {
      const at = submission.reviewed_at ?? submission.updated_at
      items.push({
        id: `extra-grade:${submission.id}:${at}`,
        kind: 'extra',
        title: `Оценка за доп. задание: ${submission.grade} / 100`,
        message: assignment.title,
        at,
        href: '/extra',
        tone: 'success',
      })
    }
  }

  return items
}

async function buildTeacherNotifications(disciplines: Discipline[]): Promise<AppNotification[]> {
  const items: AppNotification[] = []

  const [journals, extraWorks] = await Promise.all([
    Promise.all(
      disciplines.map((discipline) => backend.journal(discipline.id).catch(() => null)),
    ),
    backend.extra.works().catch(() => []),
  ])

  for (const journal of journals) {
    if (!journal) continue
    const students = new Map(journal.students.map((student) => [student.id, student]))
    const assignments = new Map(journal.assignments.map((assignment) => [assignment.id, assignment]))

    for (const entry of journal.entries) {
      const student = students.get(entry.student_id)
      const assignment = assignments.get(entry.assignment_id)
      if (!student || !assignment) continue

      if (entry.appeal_pending && entry.submission_id) {
        items.push({
          id: `appeal:${entry.submission_id}`,
          kind: 'appeal',
          title: 'Апелляция на оценку',
          message: `${student.full_name} · ${assignment.title}`,
          at: null,
          href: '/admin/journal',
          tone: 'warning',
        })
      }

      if (entry.status === 'submitted' && entry.grade == null && entry.submitted_at) {
        items.push({
          id: `review:${entry.submission_id ?? `${assignment.id}:${entry.student_id}`}:${entry.submitted_at}`,
          kind: 'review',
          title: 'Работа на проверку',
          message: `${student.full_name} · ${assignment.title}`,
          at: entry.submitted_at,
          href: '/admin/journal',
          tone: 'info',
        })
      }
    }
  }

  for (const row of extraWorks) {
    if (row.submission.grade != null) continue
    items.push({
      id: `extra-review:${row.submission.id}:${row.submission.submitted_at}`,
      kind: 'extra',
      title: 'Доп. задание на проверку',
      message: `${row.student.full_name} · ${row.assignment.title}`,
      at: row.submission.submitted_at,
      href: '/admin/extra',
      tone: 'info',
    })
  }

  return items
}

/**
 * Собирает уведомления из уже существующих данных дневника, без отдельной
 * таблицы: оценки, замечания, апелляции, новые работы и дедлайны.
 */
export async function loadNotifications(
  role: Role,
  profileId: string,
  disciplines: Discipline[],
): Promise<AppNotification[]> {
  const items =
    role === 'student'
      ? await buildStudentNotifications(profileId, disciplines)
      : await buildTeacherNotifications(disciplines)

  const unique = new Map<string, AppNotification>()
  for (const item of items) unique.set(item.id, item)

  const recentFrom = Date.now() - RECENT_MS
  return [...unique.values()]
    .filter((item) => {
      // Старые оценки не показываем, а дедлайны, замечания и работы
      // на проверку остаются, пока актуальны.
      if (item.kind !== 'grade') return true
      const timestamp = timeValue(item.at)
      return timestamp == null || timestamp >= recentFrom
    })
    .sort((a, b) => {
      const aTime = timeValue(a.at) ?? Date.now()
      const bTime = timeValue(b.at) ?? Date.now()
      return bTime - aTime
    })
    .slice(0, MAX_NOTIFICATIONS)
}

const shortDate = new Intl.DateTimeFormat('ru-RU', {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
})

export function formatNotificationTime(notification: AppNotification): string {
  const timestamp = timeValue(notification.at)
  if (timestamp == null) return 'ожидает решения'
  const date = new Date(timestamp)
  if (notification.kind === 'deadline') return `до ${shortDate.format(date)}`
  if (notification.kind === 'overdue') return `срок ${shortDate.format(date)}`

  const diff = Date.now() - timestamp
  if (diff < 60_000) return 'только что'
  if (diff < 3_600_000) return `${Math.max(1, Math.round(diff / 60_000))} мин назад`
  if (diff < DAY_MS) return `${Math.round(diff / 3_600_000)} ч назад`
  if (diff < 7 * DAY_MS) return `${Math.round(diff / DAY_MS)} дн назад`
  return new Intl.DateTimeFormat('ru-RU', { day: 'numeric', month: 'short' }).format(date)
}
