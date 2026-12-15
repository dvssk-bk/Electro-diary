import type {
  Annotation,
  Assignment,
  AssignmentAttachment,
  Discipline,
  ExtraAssignment,
  ExtraLeaderboardEntry,
  ExtraSubmission,
  ExtraWorkRow,
  GradeAppeal,
  Group,
  JournalData,
  NewAssignment,
  NewDiscipline,
  NewExtraAssignment,
  PasswordResetResult,
  Profile,
  ProfileInput,
  StudentCredentials,
  Submission,
  SubmissionFile,
  SubmissionVersion,
  TeacherRegistration,
  TestDataResult,
  UploadProgress,
  WorkRow,
} from '../types'
import type { AnnotationInput, Backend, SubmissionFilters } from '../backend'
import {
  clearDemoFiles,
  coerceProfile,
  deleteDemoFile,
  demoId,
  getDemoFile,
  getSessionProfile,
  loadDb,
  patchDb,
  putDemoFile,
  resetDb,
  saveDb,
} from './demoDb'
import {
  ASSIGNMENT_FILES_LIMIT,
  extensionOf,
  fileKind,
  safeMime,
  sanitizeFileName,
  validateFile,
  validateFiles,
} from '../fileTypes'
import { validateGrade } from '../grades'
import { normalizeProfile, validatePassword, validateProfile } from '../profile'
import { normalizeFullName, validateFullName } from '../name'
import { normalizeAnswerText, validateAnswerText } from '../answerText'
import { buildTestAssignments, TEST_STUDENTS } from '../testData'
import { readFileAsDataUrl } from '../avatar'
import { uploadLimitBytes } from '../supabase'
import { downloadBlob } from '../download'

const listeners = new Set<(profile: Profile | null) => void>()

const TEACHER_ALLOWLIST = [
  'Потапова Ксения Андреевна',
  'Пискунов Тимофей Александрович',
  'Ерошенко Екатерина Александровна',
]

function emit(): void {
  const profile = getSessionProfile()
  for (const listener of listeners) listener(profile)
}

function requireSession(): Profile {
  const profile = getSessionProfile()
  if (!profile) throw new Error('Нужно войти в дневник')
  return profile
}

function requireAdmin(): Profile {
  const profile = requireSession()
  if (profile.role !== 'admin') throw new Error('Действие доступно только преподавателю')
  return profile
}

function requireStudent(): Profile {
  const profile = requireSession()
  if (profile.role !== 'student') throw new Error('Действие доступно только студенту')
  return profile
}

function normalizeName(value: string): string {
  return value.trim().replace(/\s+/g, ' ')
}

function sameName(a: string, b: string): boolean {
  return a.trim().toLocaleLowerCase('ru-RU') === b.trim().toLocaleLowerCase('ru-RU')
}

function randomPassword(length = 10): string {
  const alphabet = 'abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  const bytes = new Uint8Array(length)
  crypto.getRandomValues(bytes)
  return Array.from(bytes, (b) => alphabet[b % alphabet.length]).join('')
}

const TRANSLIT: Record<string, string> = {
  а: 'a', б: 'b', в: 'v', г: 'g', д: 'd', е: 'e', ё: 'e', ж: 'zh', з: 'z',
  и: 'i', й: 'y', к: 'k', л: 'l', м: 'm', н: 'n', о: 'o', п: 'p', р: 'r',
  с: 's', т: 't', у: 'u', ф: 'f', х: 'h', ц: 'ts', ч: 'ch', ш: 'sh', щ: 'sch',
  ъ: '', ы: 'y', ь: '', э: 'e', ю: 'yu', я: 'ya',
}

function translit(value: string): string {
  return value
    .toLowerCase()
    .split('')
    .map((ch) => TRANSLIT[ch] ?? (/[a-z0-9]/.test(ch) ? ch : ''))
    .join('')
    .replace(/[^a-z0-9]/g, '')
}

function makeLogin(fullName: string, existing: string[], fallback = 'student'): string {
  const base = translit(fullName.split(' ')[0]).slice(0, 12) || fallback
  const used = new Set(existing.map((login) => login.toLowerCase()))
  for (let attempt = 0; attempt < 40; attempt++) {
    const candidate = `${base}${Math.floor(1000 + Math.random() * 9000)}`
    if (!used.has(candidate.toLowerCase())) return candidate
  }
  return `${fallback}${Date.now().toString().slice(-8)}`
}

function findDiscipline(db: ReturnType<typeof loadDb>, id: string): Discipline | null {
  return db.disciplines.find((discipline) => discipline.id === id) ?? null
}

function canOpenDiscipline(
  db: ReturnType<typeof loadDb>,
  profile: Profile,
  discipline: Discipline,
): boolean {
  if (profile.role === 'admin') return discipline.teacher_id === profile.id
  const hasViewerAccess = db.groupViewers.some(
    (viewer) =>
      viewer.group_name === discipline.group_name && viewer.user_id === profile.id,
  )
  return discipline.group_name === profile.group_name || hasViewerAccess
}

function requireVisibleDiscipline(
  db: ReturnType<typeof loadDb>,
  profile: Profile,
  disciplineId: string,
): Discipline {
  const discipline = findDiscipline(db, disciplineId)
  if (!discipline) throw new Error('Дисциплина не найдена')
  if (!canOpenDiscipline(db, profile, discipline)) throw new Error('Нет доступа к этой дисциплине')
  return discipline
}

function canManageSubmission(
  db: ReturnType<typeof loadDb>,
  profile: Profile,
  submission: Submission,
): boolean {
  if (profile.role === 'student') return submission.student_id === profile.id
  const assignment = db.assignments.find((item) => item.id === submission.assignment_id)
  if (!assignment?.discipline_id) return false
  const discipline = findDiscipline(db, assignment.discipline_id)
  return Boolean(discipline && discipline.teacher_id === profile.id)
}

/** Дополняет сдачу полным списком файлов, синтезируя старый одиночный файл. */
function attachDemoFiles(
  db: ReturnType<typeof loadDb>,
  submission: Submission,
): Submission {
  const files = db.submissionFiles.filter((file) => file.submission_id === submission.id)
  if (files.length || !submission.file_path) return { ...submission, files }
  return {
    ...submission,
    files: [
      {
        id: `legacy-${submission.id}`,
        submission_id: submission.id,
        file_path: submission.file_path,
        original_name: submission.original_name ?? 'Файл',
        mime: submission.mime,
        size: submission.size,
        created_at: submission.submitted_at,
        file_deleted_at: submission.file_deleted_at,
      },
    ],
  }
}

async function deleteFilesForSubmission(
  db: ReturnType<typeof loadDb>,
  submissionId: string,
): Promise<boolean> {
  const submission = db.submissions.find((item) => item.id === submissionId)
  if (!submission) return false
  const versions = db.versions.filter((item) => item.submission_id === submissionId)
  const files = db.submissionFiles.filter((item) => item.submission_id === submissionId)
  const paths = new Set<string>()
  if (submission.file_path) paths.add(submission.file_path)
  for (const version of versions) {
    if (version.file_path) paths.add(version.file_path)
  }
  for (const file of files) {
    if (file.file_path) paths.add(file.file_path)
  }
  if (!paths.size) return false
  for (const path of paths) await deleteDemoFile(path)
  const deletedAt = new Date().toISOString()
  submission.file_path = null
  submission.file_deleted_at = deletedAt
  for (const version of versions) {
    version.file_path = null
    version.file_deleted_at = deletedAt
  }
  for (const file of files) file.file_deleted_at = deletedAt
  return true
}

async function removeDisciplineData(
  db: ReturnType<typeof loadDb>,
  disciplineId: string,
): Promise<void> {
  const assignmentIds = new Set(
    db.assignments
      .filter((assignment) => assignment.discipline_id === disciplineId)
      .map((assignment) => assignment.id),
  )
  const submissions = db.submissions.filter((submission) =>
    assignmentIds.has(submission.assignment_id),
  )
  for (const submission of submissions) {
    if (submission.file_path) await deleteDemoFile(submission.file_path)
  }
  const submissionIds = new Set(submissions.map((submission) => submission.id))
  for (const version of db.versions.filter((item) => submissionIds.has(item.submission_id))) {
    if (version.file_path) await deleteDemoFile(version.file_path)
  }
  for (const file of db.submissionFiles.filter((item) => submissionIds.has(item.submission_id))) {
    if (file.file_path) await deleteDemoFile(file.file_path)
  }

  const attachments = db.assignmentAttachments.filter((attachment) =>
    assignmentIds.has(attachment.assignment_id),
  )
  for (const attachment of attachments) await deleteDemoFile(attachment.file_path)
  db.assignmentAttachments = db.assignmentAttachments.filter(
    (attachment) => !assignmentIds.has(attachment.assignment_id),
  )
  db.submissions = db.submissions.filter((submission) => !submissionIds.has(submission.id))
  db.versions = db.versions.filter((version) => !submissionIds.has(version.submission_id))
  db.submissionFiles = db.submissionFiles.filter(
    (file) => !submissionIds.has(file.submission_id),
  )
  db.annotations = db.annotations.filter(
    (annotation) => !submissionIds.has(annotation.submission_id),
  )
  db.assignments = db.assignments.filter((assignment) => !assignmentIds.has(assignment.id))
  db.disciplines = db.disciplines.filter((discipline) => discipline.id !== disciplineId)
}

async function simulateProgress(onProgress?: UploadProgress): Promise<void> {
  if (!onProgress) return
  const steps = [12, 28, 47, 66, 82, 94]
  for (const value of steps) {
    await new Promise((resolve) => setTimeout(resolve, 55))
    onProgress(value)
  }
}

function ensureAssignmentForStudent(db: ReturnType<typeof loadDb>, assignmentId: string, student: Profile): Assignment {
  const assignment = db.assignments.find((a) => a.id === assignmentId)
  if (!assignment) throw new Error('Задание не найдено')
  if (assignment.group_name !== student.group_name) {
    throw new Error('Это задание другой группы')
  }
  return assignment
}

function latestVersionTime(db: ReturnType<typeof loadDb>, submissionId: string): number {
  let latest = 0
  for (const version of db.versions) {
    if (version.submission_id !== submissionId) continue
    const time = new Date(version.created_at).getTime()
    if (!Number.isNaN(time) && time > latest) latest = time
  }
  return latest
}

function activeAnnotationCount(db: ReturnType<typeof loadDb>, submissionId: string): number {
  const latestVersion = latestVersionTime(db, submissionId)
  let count = 0
  for (const annotation of db.annotations) {
    if (annotation.submission_id !== submissionId) continue
    const time = new Date(annotation.created_at).getTime()
    if (Number.isNaN(time) || time > latestVersion) count += 1
  }
  return count
}

function rowFor(submission: Submission, db: ReturnType<typeof loadDb>): WorkRow | null {
  const assignment = db.assignments.find((a) => a.id === submission.assignment_id)
  const student = db.users.find((u) => u.profile.id === submission.student_id)?.profile
  if (!assignment || !student) return null
  return {
    submission,
    assignment,
    student: { id: student.id, full_name: student.full_name, group_name: student.group_name },
  }
}

function findExtraAssignment(
  db: ReturnType<typeof loadDb>,
  id: string,
): ExtraAssignment | null {
  return db.extraAssignments.find((assignment) => assignment.id === id) ?? null
}

function withExtraTeacher(
  assignment: ExtraAssignment,
  db: ReturnType<typeof loadDb>,
): ExtraAssignment {
  const teacher = assignment.created_by
    ? db.users.find((user) => user.profile.id === assignment.created_by)?.profile
    : null
  return { ...assignment, teacher_name: teacher?.full_name ?? null }
}

function extraRowFor(
  submission: ExtraSubmission,
  db: ReturnType<typeof loadDb>,
): ExtraWorkRow | null {
  const assignment = findExtraAssignment(db, submission.assignment_id)
  const student = db.users.find((u) => u.profile.id === submission.student_id)?.profile
  if (!assignment || !student) return null
  return {
    submission,
    assignment: withExtraTeacher(assignment, db),
    student: { id: student.id, full_name: student.full_name, group_name: student.group_name },
  }
}

function canManageExtraSubmission(profile: Profile, submission: ExtraSubmission): boolean {
  return profile.role === 'admin' || submission.student_id === profile.id
}

async function removeExtraAssignmentData(
  db: ReturnType<typeof loadDb>,
  assignmentId: string,
): Promise<void> {
  const submissions = db.extraSubmissions.filter(
    (submission) => submission.assignment_id === assignmentId,
  )
  for (const submission of submissions) {
    if (submission.file_path) await deleteDemoFile(submission.file_path)
  }
  db.extraSubmissions = db.extraSubmissions.filter(
    (submission) => submission.assignment_id !== assignmentId,
  )
  db.extraAssignments = db.extraAssignments.filter(
    (assignment) => assignment.id !== assignmentId,
  )
}

async function removeStudentData(
  db: ReturnType<typeof loadDb>,
  studentId: string,
): Promise<void> {
  const submissions = db.submissions.filter((submission) => submission.student_id === studentId)
  for (const submission of submissions) {
    if (submission.file_path) await deleteDemoFile(submission.file_path)
  }
  const submissionIds = new Set(submissions.map((submission) => submission.id))
  for (const version of db.versions.filter((item) => submissionIds.has(item.submission_id))) {
    if (version.file_path) await deleteDemoFile(version.file_path)
  }
  for (const file of db.submissionFiles.filter((item) => submissionIds.has(item.submission_id))) {
    if (file.file_path) await deleteDemoFile(file.file_path)
  }

  const extraSubmissions = db.extraSubmissions.filter(
    (submission) => submission.student_id === studentId,
  )
  for (const submission of extraSubmissions) {
    if (submission.file_path) await deleteDemoFile(submission.file_path)
  }

  db.submissions = db.submissions.filter((submission) => submission.student_id !== studentId)
  db.versions = db.versions.filter((version) => !submissionIds.has(version.submission_id))
  db.submissionFiles = db.submissionFiles.filter(
    (file) => !submissionIds.has(file.submission_id),
  )
  db.annotations = db.annotations.filter(
    (annotation) => !submissionIds.has(annotation.submission_id),
  )
  db.extraSubmissions = db.extraSubmissions.filter(
    (submission) => submission.student_id !== studentId,
  )
  const target = db.users.find((user) => user.profile.id === studentId)
  db.users = db.users.filter((user) => user.profile.id !== studentId)
  if (target && db.sessionLogin === target.login) db.sessionLogin = null
}

function buildExtraLeaderboard(db: ReturnType<typeof loadDb>): ExtraLeaderboardEntry[] {
  const byStudent = new Map<string, ExtraLeaderboardEntry>()
  for (const submission of db.extraSubmissions) {
    if (submission.grade == null) continue
    const student = db.users.find((user) => user.profile.id === submission.student_id)?.profile
    if (!student || student.role !== 'student' || !student.group_name) continue
    const current = byStudent.get(student.id) ?? {
      student_id: student.id,
      full_name: student.full_name,
      group_name: student.group_name,
      avatar_url: student.avatar_url ?? null,
      avatar_frame: student.avatar_frame ?? null,
      avatar_emoji: student.avatar_emoji ?? null,
      total_points: 0,
      graded_count: 0,
    }
    current.total_points += submission.grade
    current.graded_count += 1
    byStudent.set(student.id, current)
  }
  return [...byStudent.values()]
    .sort(
      (a, b) =>
        b.total_points - a.total_points ||
        b.graded_count - a.graded_count ||
        a.full_name.localeCompare(b.full_name, 'ru'),
    )
    .slice(0, 10)
}

export const demoBackend: Backend = {
  mode: 'demo',

  auth: {
    async getProfile() {
      return getSessionProfile()
    },
    onAuthChange(callback) {
      listeners.add(callback)
      return () => listeners.delete(callback)
    },
    async signIn(login, password) {
      const db = loadDb()
      const normalized = login.trim().toLowerCase()
      const user = db.users.find(
        (u) => u.login.toLowerCase() === normalized && u.password === password,
      )
      if (!user) throw new Error('Неверный логин или пароль')
      db.sessionLogin = user.login
      saveDb()
      emit()
      return { ...coerceProfile(user.profile), login: user.login }
    },
    async signOut() {
      const db = loadDb()
      db.sessionLogin = null
      saveDb()
      emit()
    },
    async changePassword(currentPassword, newPassword) {
      const profile = requireSession()
      const passwordError = validatePassword(newPassword)
      if (passwordError) throw new Error(passwordError)
      if (currentPassword === newPassword) {
        throw new Error('Новый пароль должен отличаться от текущего')
      }
      const db = loadDb()
      const user = db.users.find((item) => item.profile.id === profile.id)
      if (!user) throw new Error('Аккаунт не найден')
      if (user.password !== currentPassword) {
        throw new Error('Текущий пароль указан неверно')
      }
      user.password = newPassword
      saveDb()
    },
    async register(fullName, groupName): Promise<StudentCredentials> {
      const db = loadDb()
      const name = normalizeName(fullName)
      const group = groupName.trim()
      if (name.length < 5 || !/^[А-Яа-яЁёA-Za-z\s-]+$/.test(name) || name.split(' ').length < 2) {
        throw new Error('Укажите ФИО полностью (только буквы, пробелы и дефис)')
      }
      if (!db.groups.some((g) => g.name === group)) {
        throw new Error('Такой группы не существует')
      }
      const duplicate = db.users.some(
        (u) =>
          u.profile.role === 'student' &&
          u.profile.group_name === group &&
          sameName(u.profile.full_name, name),
      )
      if (duplicate) {
        throw new Error(
          'Студент с таким ФИО уже зарегистрирован в этой группе. Войдите со своими логином и паролем.',
        )
      }
      const login = makeLogin(name, db.users.map((u) => u.login))
      const password = randomPassword()
      const profile: Profile = {
        id: demoId(),
        role: 'student',
        full_name: name,
        group_name: group,
        created_at: new Date().toISOString(),
      }
      db.users.push({ login, password, profile })
      saveDb()
      return { login, password, fullName: name, groupName: group }
    },
    async registerTeacher(fullName, password): Promise<TeacherRegistration> {
      const db = loadDb()
      const enteredName = normalizeName(fullName)
      const name = TEACHER_ALLOWLIST.find((allowed) => sameName(allowed, enteredName))
      if (!name) {
        throw new Error(
          'Этого преподавателя нет в списке. Обратитесь к администратору дневника.',
        )
      }
      if (password.length < 8) {
        throw new Error('Пароль должен содержать минимум 8 символов')
      }
      if (password.length > 72) {
        throw new Error('Пароль должен быть не длиннее 72 символов')
      }
      if (
        db.users.some(
          (user) =>
            user.profile.role === 'admin' && sameName(user.profile.full_name, name),
        )
      ) {
        throw new Error('Преподаватель с таким ФИО уже зарегистрирован. Войдите в кабинет.')
      }
      const login = makeLogin(
        name,
        db.users.map((user) => user.login),
        'teacher',
      )
      const profile: Profile = {
        id: demoId(),
        role: 'admin',
        full_name: name,
        group_name: null,
        created_at: new Date().toISOString(),
      }
      db.users.push({ login, password, profile })
      db.sessionLogin = login
      saveDb()
      return { profile: { ...coerceProfile(profile), login }, login }
    },
    async resetStudentPassword(student, newPassword): Promise<PasswordResetResult> {
      requireAdmin()
      const identifier = student.trim()
      if (!identifier) throw new Error('Введите логин студента')
      const normalized = identifier.toLowerCase()
      const db = loadDb()
      const user = db.users.find(
        (item) =>
          item.profile.id === identifier || item.login.toLowerCase() === normalized,
      )
      if (!user || user.profile.role !== 'student') {
        throw new Error('Студент с таким логином не найден')
      }
      if (newPassword) {
        const passwordError = validatePassword(newPassword)
        if (passwordError) throw new Error(passwordError)
      }
      const password = newPassword || randomPassword()
      user.password = password
      saveDb()
      return { login: user.login, password, fullName: user.profile.full_name }
    },
  },

  disciplines: {
    async list() {
      const profile = requireSession()
      const db = loadDb()
      const visible = db.disciplines.filter((discipline) =>
        canOpenDiscipline(db, profile, discipline),
      )
      const stats = new Map<string, { graded: number; new: number }>()
      for (const discipline of visible) stats.set(discipline.id, { graded: 0, new: 0 })

      if (profile.role === 'student') {
        const submittedIds = new Set(
          db.submissions
            .filter((submission) => submission.student_id === profile.id)
            .map((submission) => submission.assignment_id),
        )
        for (const assignment of db.assignments) {
          if (!assignment.discipline_id) continue
          const item = stats.get(assignment.discipline_id)
          if (!item) continue
          if (!submittedIds.has(assignment.id)) item.new += 1
        }
        for (const submission of db.submissions) {
          if (submission.student_id !== profile.id || submission.grade == null) continue
          const assignment = db.assignments.find((item) => item.id === submission.assignment_id)
          const item = assignment?.discipline_id ? stats.get(assignment.discipline_id) : null
          if (item) item.graded += 1
        }
      } else {
        const submissionsByAssignment = new Map<string, Submission[]>()
        for (const submission of db.submissions) {
          const bucket = submissionsByAssignment.get(submission.assignment_id) ?? []
          bucket.push(submission)
          submissionsByAssignment.set(submission.assignment_id, bucket)
        }
        for (const assignment of db.assignments) {
          if (!assignment.discipline_id) continue
          const item = stats.get(assignment.discipline_id)
          if (!item) continue
          const submissions = submissionsByAssignment.get(assignment.id) ?? []
          if (submissions.length > 0 && submissions.every((submission) => submission.grade != null)) {
            item.graded += 1
          } else {
            item.new += 1
          }
        }
      }

      return visible
        .map((discipline) => ({
          ...discipline,
          stats: stats.get(discipline.id),
        }))
        .sort((a, b) => {
          if (a.group_name !== b.group_name) {
            return a.group_name.localeCompare(b.group_name, 'ru')
          }
          return a.name.localeCompare(b.name, 'ru')
        })
    },
    async create(input: NewDiscipline) {
      const admin = requireAdmin()
      const db = loadDb()
      const name = normalizeName(input.name)
      const groupName = input.groupName.trim()
      if (!name || name.length > 150) {
        throw new Error('Название дисциплины должно быть длиной от 1 до 150 символов')
      }
      if (!db.groups.some((group) => group.name === groupName)) {
        throw new Error('Группа не найдена')
      }
      if (
        db.disciplines.some(
          (discipline) =>
            discipline.group_name === groupName && sameName(discipline.name, name),
        )
      ) {
        throw new Error('Такая дисциплина уже есть у этой группы')
      }
      const discipline: Discipline = {
        id: demoId(),
        name,
        group_name: groupName,
        teacher_id: admin.id,
        teacher_name: admin.full_name,
        created_at: new Date().toISOString(),
      }
      db.disciplines.push(discipline)
      saveDb()
      return { ...discipline }
    },
    async remove(id: string) {
      const admin = requireAdmin()
      const db = loadDb()
      const discipline = findDiscipline(db, id)
      if (!discipline) throw new Error('Дисциплина не найдена')
      if (discipline.teacher_id !== admin.id) {
        throw new Error('Можно удалять только свои дисциплины')
      }
      await removeDisciplineData(db, id)
      saveDb()
    },
  },

  profiles: {
    async getTeacher(id: string) {
      const db = loadDb()
      const user = db.users.find(
        (item) => item.profile.id === id && item.profile.role === 'admin',
      )
      return user ? coerceProfile(user.profile) : null
    },
    async getStudent(id: string) {
      requireSession()
      const db = loadDb()
      const user = db.users.find(
        (item) => item.profile.id === id && item.profile.role === 'student',
      )
      if (!user) return null
      // Профиль доступен всем авторизованным: из рейтинга «Топ 10»
      // можно открыть студента из любой группы.
      return coerceProfile(user.profile)
    },
    async updateFullName(fullName: string) {
      const session = requireSession()
      const value = normalizeFullName(fullName)
      const message = validateFullName(value)
      if (message) throw new Error(message)
      const db = loadDb()
      const user = db.users.find((item) => item.profile.id === session.id)
      if (!user) throw new Error('Профиль не найден')
      const duplicate = db.users.some(
        (item) =>
          item.profile.id !== user.profile.id &&
          item.profile.role === 'student' &&
          item.profile.group_name === user.profile.group_name &&
          sameName(item.profile.full_name, value),
      )
      if (duplicate) throw new Error('Студент с таким ФИО уже есть в этой группе')
      user.profile.full_name = value
      saveDb()
      emit()
      return { ...coerceProfile(user.profile), login: user.login }
    },
    async updateMine(input: ProfileInput) {
      const profile = requireSession()
      const value = normalizeProfile(input)
      const message = validateProfile(value)
      if (message) throw new Error(message)
      const db = loadDb()
      const user = db.users.find((item) => item.profile.id === profile.id)
      if (!user) throw new Error('Профиль не найден')
      // Патч: обновляем только переданные поля.
      if (value.contact_email !== undefined) user.profile.contact_email = value.contact_email
      if (value.phone !== undefined) user.profile.phone = value.phone
      if (value.bio !== undefined) user.profile.bio = value.bio
      if (value.birthday_md !== undefined) user.profile.birthday_md = value.birthday_md
      if (value.avatar_frame !== undefined) user.profile.avatar_frame = value.avatar_frame
      if (value.accent_color !== undefined) user.profile.accent_color = value.accent_color
      if (value.avatar_emoji !== undefined) user.profile.avatar_emoji = value.avatar_emoji
      if (value.card_pattern !== undefined) user.profile.card_pattern = value.card_pattern
      if (value.profile_cover !== undefined) user.profile.profile_cover = value.profile_cover
      if (value.profile_cover_zoom !== undefined)
        user.profile.profile_cover_zoom = value.profile_cover_zoom
      if (value.profile_cover_x !== undefined) user.profile.profile_cover_x = value.profile_cover_x
      if (value.profile_cover_y !== undefined) user.profile.profile_cover_y = value.profile_cover_y
      if (value.page_background !== undefined)
        user.profile.page_background = value.page_background
      saveDb()
      emit()
      return { ...coerceProfile(user.profile), login: user.login }
    },
    async uploadAvatar(file: File) {
      const profile = requireSession()
      const db = loadDb()
      const user = db.users.find((item) => item.profile.id === profile.id)
      if (!user) throw new Error('Профиль не найден')
      const dataUrl = await readFileAsDataUrl(file)
      user.profile.avatar_url = dataUrl
      saveDb()
      emit()
      return { ...coerceProfile(user.profile), login: user.login }
    },
    async removeAvatar() {
      const profile = requireSession()
      const db = loadDb()
      const user = db.users.find((item) => item.profile.id === profile.id)
      if (!user) throw new Error('Профиль не найден')
      user.profile.avatar_url = null
      saveDb()
      emit()
      return { ...coerceProfile(user.profile), login: user.login }
    },
    async uploadCover(file: File) {
      const profile = requireSession()
      const db = loadDb()
      const user = db.users.find((item) => item.profile.id === profile.id)
      if (!user) throw new Error('Профиль не найден')
      const dataUrl = await readFileAsDataUrl(file)
      user.profile.profile_cover_url = dataUrl
      saveDb()
      emit()
      return { ...coerceProfile(user.profile), login: user.login }
    },
    async removeCover() {
      const profile = requireSession()
      const db = loadDb()
      const user = db.users.find((item) => item.profile.id === profile.id)
      if (!user) throw new Error('Профиль не найден')
      user.profile.profile_cover_url = null
      saveDb()
      emit()
      return { ...coerceProfile(user.profile), login: user.login }
    },
  },

  groups: {
    async list(): Promise<Group[]> {
      return [...loadDb().groups].sort((a, b) => a.name.localeCompare(b.name, 'ru'))
    },
    async create(name: string) {
      requireAdmin()
      const trimmed = name.trim()
      if (!trimmed || trimmed.length > 20) {
        throw new Error('Название группы должно быть длиной от 1 до 20 символов')
      }
      const db = loadDb()
      if (db.groups.some((g) => g.name.toLowerCase() === trimmed.toLowerCase())) {
        throw new Error('Такая группа уже существует')
      }
      const group: Group = { name: trimmed, created_at: new Date().toISOString() }
      db.groups.push(group)
      saveDb()
      return group
    },
    async rename(oldName: string, newName: string) {
      requireAdmin()
      const trimmed = newName.trim()
      if (!trimmed || trimmed.length > 20) {
        throw new Error('Название группы должно быть длиной от 1 до 20 символов')
      }
      const db = loadDb()
      if (!db.groups.some((g) => g.name === oldName)) throw new Error('Группа не найдена')
      if (oldName === trimmed) return
      if (db.groups.some((g) => g.name === trimmed)) throw new Error('Группа уже существует')
      const group = db.groups.find((g) => g.name === oldName)
      if (group) group.name = trimmed
      for (const user of db.users) {
        if (user.profile.group_name === oldName) user.profile.group_name = trimmed
      }
      for (const discipline of db.disciplines) {
        if (discipline.group_name === oldName) discipline.group_name = trimmed
      }
      for (const assignment of db.assignments) {
        if (assignment.group_name === oldName) assignment.group_name = trimmed
      }
      saveDb()
    },
    async remove(name: string) {
      requireAdmin()
      const db = loadDb()
      if (!db.groups.some((g) => g.name === name)) throw new Error('Группа не найдена')
      if (
        db.users.some(
          (u) => u.profile.role === 'student' && u.profile.group_name === name,
        )
      ) {
        throw new Error(
          'В группе есть студенты. Удалить её можно только после того, как студентов переведут или удалят.',
        )
      }

      const assignmentIds = new Set(
        db.assignments.filter((a) => a.group_name === name).map((a) => a.id),
      )
      const submissions = db.submissions.filter((s) => assignmentIds.has(s.assignment_id))
      for (const submission of submissions) {
        if (submission.file_path) await deleteDemoFile(submission.file_path)
      }
      const submissionIds = new Set(submissions.map((s) => s.id))
      for (const version of db.versions.filter((v) => submissionIds.has(v.submission_id))) {
        if (version.file_path) await deleteDemoFile(version.file_path)
      }
      for (const file of db.submissionFiles.filter((f) => submissionIds.has(f.submission_id))) {
        if (file.file_path) await deleteDemoFile(file.file_path)
      }

      db.groups = db.groups.filter((g) => g.name !== name)
      db.disciplines = db.disciplines.filter((d) => d.group_name !== name)
      db.assignments = db.assignments.filter((a) => a.group_name !== name)
      db.submissions = db.submissions.filter((s) => !submissionIds.has(s.id))
      db.versions = db.versions.filter((v) => !submissionIds.has(v.submission_id))
      db.submissionFiles = db.submissionFiles.filter(
        (f) => !submissionIds.has(f.submission_id),
      )
      db.annotations = db.annotations.filter((a) => !submissionIds.has(a.submission_id))
      db.gradeAppeals = db.gradeAppeals.filter((a) => !submissionIds.has(a.submission_id))
      saveDb()
    },
  },

  async students(groupName: string) {
    const profile = requireSession()
    if (profile.role !== 'admin' && profile.group_name !== groupName) {
      throw new Error('Можно смотреть только свою группу')
    }
    return loadDb()
      .users.filter((u) => u.profile.role === 'student' && u.profile.group_name === groupName)
      .map((u) => coerceProfile(u.profile))
      .sort((a, b) => a.full_name.localeCompare(b.full_name, 'ru'))
  },

  async removeStudent(studentId: string) {
    requireAdmin()
    const db = loadDb()
    const user = db.users.find((item) => item.profile.id === studentId)
    if (!user) throw new Error('Студент не найден')
    if (user.profile.role !== 'student') {
      throw new Error('Удалять можно только студентов')
    }
    await removeStudentData(db, studentId)
    saveDb()
  },

  assignments: {
    async list(disciplineId: string) {
      const profile = requireSession()
      const db = loadDb()
      requireVisibleDiscipline(db, profile, disciplineId)
      return db.assignments
        .filter((assignment) => assignment.discipline_id === disciplineId)
        .sort((a, b) => {
          if (a.assigned_date !== b.assigned_date) return a.assigned_date.localeCompare(b.assigned_date)
          return a.lesson_number - b.lesson_number
        })
        .map((assignment) => ({
          ...assignment,
          attachments: db.assignmentAttachments.filter(
            (attachment) => attachment.assignment_id === assignment.id,
          ),
        }))
    },
    async create(input: NewAssignment) {
      const admin = requireAdmin()
      const db = loadDb()
      const discipline = findDiscipline(db, input.discipline_id)
      if (!discipline) throw new Error('Дисциплина не найдена')
      if (discipline.teacher_id !== admin.id) {
        throw new Error('Можно добавлять задания только в свою дисциплину')
      }
      const assignment: Assignment = {
        id: demoId(),
        discipline_id: discipline.id,
        title: input.title.trim(),
        description: input.description.trim(),
        group_name: discipline.group_name,
        subject: discipline.name,
        grade_type: input.grade_type || 'stars',
        assigned_date: input.assigned_date,
        lesson_number: input.lesson_number,
        due_at: input.due_at || null,
        created_at: new Date().toISOString(),
      }
      if (!assignment.title) throw new Error('Введите название задания')
      db.assignments.push(assignment)
      saveDb()
      return { ...assignment, attachments: [] }
    },
    async update(id: string, input: NewAssignment) {
      const admin = requireAdmin()
      const db = loadDb()
      const assignment = db.assignments.find((a) => a.id === id)
      if (!assignment) throw new Error('Задание не найдено')
      const currentDiscipline = assignment.discipline_id
        ? findDiscipline(db, assignment.discipline_id)
        : null
      if (!currentDiscipline || currentDiscipline.teacher_id !== admin.id) {
        throw new Error('Можно изменять задания только в своей дисциплине')
      }
      const discipline = findDiscipline(db, input.discipline_id)
      if (!discipline || discipline.teacher_id !== admin.id) {
        throw new Error('Дисциплина не найдена')
      }
      if (!input.title.trim()) throw new Error('Введите название задания')
      const nextGradeType = input.grade_type || 'stars'
      const currentGradeType = assignment.grade_type || 'stars'
      if (
        nextGradeType !== currentGradeType &&
        db.submissions.some((s) => s.assignment_id === id && s.grade != null)
      ) {
        throw new Error('Нельзя менять систему оценивания после выставления оценок')
      }
      assignment.discipline_id = discipline.id
      assignment.title = input.title.trim()
      assignment.description = input.description.trim()
      assignment.group_name = discipline.group_name
      assignment.subject = discipline.name
      assignment.grade_type = nextGradeType
      assignment.assigned_date = input.assigned_date
      assignment.lesson_number = input.lesson_number
      assignment.due_at = input.due_at || null
      saveDb()
      return {
        ...assignment,
        attachments: db.assignmentAttachments.filter(
          (attachment) => attachment.assignment_id === assignment.id,
        ),
      }
    },
    async remove(id: string) {
      const admin = requireAdmin()
      const db = loadDb()
      const assignment = db.assignments.find((a) => a.id === id)
      if (!assignment) return
      const discipline = assignment.discipline_id
        ? findDiscipline(db, assignment.discipline_id)
        : null
      if (!discipline || discipline.teacher_id !== admin.id) {
        throw new Error('Можно удалять задания только в своей дисциплине')
      }
      const submissions = db.submissions.filter((s) => s.assignment_id === id)
      for (const submission of submissions) {
        if (submission.file_path) await deleteDemoFile(submission.file_path)
      }
      const submissionIds = new Set(submissions.map((s) => s.id))
      for (const version of db.versions.filter((v) => submissionIds.has(v.submission_id))) {
        if (version.file_path) await deleteDemoFile(version.file_path)
      }
      const attachments = db.assignmentAttachments.filter(
        (attachment) => attachment.assignment_id === id,
      )
      for (const attachment of attachments) {
        await deleteDemoFile(attachment.file_path)
      }
      db.assignmentAttachments = db.assignmentAttachments.filter(
        (attachment) => attachment.assignment_id !== id,
      )
      db.submissions = db.submissions.filter((s) => s.assignment_id !== id)
      db.versions = db.versions.filter((v) => !submissionIds.has(v.submission_id))
      db.annotations = db.annotations.filter((a) => !submissionIds.has(a.submission_id))
      db.gradeAppeals = db.gradeAppeals.filter((a) => !submissionIds.has(a.submission_id))
      db.assignments = db.assignments.filter((a) => a.id !== id)
      saveDb()
    },
  },

  assignmentFiles: {
    async upload(assignmentId, files) {
      const admin = requireAdmin()
      if (!files.length) return []
      const db = loadDb()
      const assignment = db.assignments.find((item) => item.id === assignmentId)
      const discipline = assignment?.discipline_id
        ? findDiscipline(db, assignment.discipline_id)
        : null
      if (!assignment || !discipline || discipline.teacher_id !== admin.id) {
        throw new Error('Можно прикреплять файлы только к своим заданиям')
      }

      const existingTotal = db.assignmentAttachments
        .filter((attachment) => attachment.assignment_id === assignmentId)
        .reduce((sum, attachment) => sum + attachment.size, 0)
      const incomingTotal = files.reduce((sum, file) => sum + file.size, 0)
      if (existingTotal + incomingTotal > ASSIGNMENT_FILES_LIMIT) {
        throw new Error('Общий размер файлов задания не должен превышать 10 МБ')
      }
      for (const file of files) {
        const message = validateFile(file, ASSIGNMENT_FILES_LIMIT)
        if (message) throw new Error(message)
      }

      const created: AssignmentAttachment[] = []
      try {
        for (const file of files) {
          const ext = extensionOf(file.name)
          const path = `assignment-${assignmentId}/${demoId()}${ext ? `.${ext}` : ''}`
          await putDemoFile(path, file)
          const attachment: AssignmentAttachment = {
            id: demoId(),
            assignment_id: assignmentId,
            file_path: path,
            original_name: sanitizeFileName(file.name),
            mime: safeMime(file),
            size: file.size,
            created_at: new Date().toISOString(),
          }
          db.assignmentAttachments.push(attachment)
          created.push(attachment)
        }
        saveDb()
        return created
      } catch (err) {
        for (const attachment of created) {
          await deleteDemoFile(attachment.file_path)
          db.assignmentAttachments = db.assignmentAttachments.filter(
            (item) => item.id !== attachment.id,
          )
        }
        saveDb()
        throw err
      }
    },
    async remove(attachmentId) {
      const admin = requireAdmin()
      const db = loadDb()
      const attachment = db.assignmentAttachments.find((item) => item.id === attachmentId)
      if (!attachment) return
      const assignment = db.assignments.find((item) => item.id === attachment.assignment_id)
      const discipline = assignment?.discipline_id
        ? findDiscipline(db, assignment.discipline_id)
        : null
      if (!assignment || !discipline || discipline.teacher_id !== admin.id) {
        throw new Error('Можно удалять файлы только у своих заданий')
      }
      await deleteDemoFile(attachment.file_path)
      db.assignmentAttachments = db.assignmentAttachments.filter(
        (item) => item.id !== attachmentId,
      )
      saveDb()
    },
    async blob(path) {
      const profile = requireSession()
      const db = loadDb()
      const attachment = db.assignmentAttachments.find((item) => item.file_path === path)
      if (!attachment) throw new Error('Файл задания не найден')
      const assignment = db.assignments.find((item) => item.id === attachment.assignment_id)
      const discipline = assignment?.discipline_id
        ? findDiscipline(db, assignment.discipline_id)
        : null
      if (!assignment || !discipline || !canOpenDiscipline(db, profile, discipline)) {
        throw new Error('Нет доступа к файлу задания')
      }
      const blob = await getDemoFile(path)
      if (!blob) throw new Error('Файл не найден в демо-хранилище')
      return blob
    },
    async url(path) {
      const blob = await demoBackend.assignmentFiles.blob(path)
      return URL.createObjectURL(blob)
    },
    async download(path, name) {
      downloadBlob(await demoBackend.assignmentFiles.blob(path), name)
    },
  },

  async journal(disciplineId: string): Promise<JournalData> {
    const profile = requireSession()
    const db = loadDb()
    const discipline = requireVisibleDiscipline(db, profile, disciplineId)
    const group = discipline.group_name
    const students = db.users
      .filter((u) => u.profile.role === 'student' && u.profile.group_name === group)
      .map((u) => coerceProfile(u.profile))
      .sort((a, b) => a.full_name.localeCompare(b.full_name, 'ru'))
    const assignments = db.assignments
      .filter((a) => a.discipline_id === disciplineId)
      .sort((a, b) => {
        if (a.assigned_date !== b.assigned_date) return a.assigned_date.localeCompare(b.assigned_date)
        return a.lesson_number - b.lesson_number
      })
    const studentIds = new Set(students.map((s) => s.id))
    const assignmentIds = new Set(assignments.map((a) => a.id))
    const pendingAppeals = new Set(
      db.gradeAppeals.filter((appeal) => appeal.status === 'pending').map((a) => a.submission_id),
    )
    const entries = db.submissions
      .filter((s) => studentIds.has(s.student_id) && assignmentIds.has(s.assignment_id))
      .map((s) => ({
        submission_id: s.id,
        assignment_id: s.assignment_id,
        student_id: s.student_id,
        grade: s.grade,
        status: s.status,
        submitted_at: s.submitted_at,
        annotation_count: s.grade == null ? activeAnnotationCount(db, s.id) : 0,
        appeal_pending: pendingAppeals.has(s.id),
      }))
    return {
      assignments: assignments.map((assignment) => ({
        ...assignment,
        attachments: db.assignmentAttachments.filter(
          (attachment) => attachment.assignment_id === assignment.id,
        ),
      })),
      students,
      entries,
    }
  },

  submissions: {
    async mine() {
      const profile = requireStudent()
      const db = loadDb()
      return db.submissions
        .filter((s) => s.student_id === profile.id)
        .map((submission) => attachDemoFiles(db, submission))
    },
    async list(disciplineId: string, filters: SubmissionFilters = {}): Promise<WorkRow[]> {
      const admin = requireAdmin()
      const db = loadDb()
      const discipline = findDiscipline(db, disciplineId)
      if (!discipline || discipline.teacher_id !== admin.id) {
        throw new Error('Нет доступа к этой дисциплине')
      }
      const disciplineAssignments = new Set(
        db.assignments
          .filter((assignment) => assignment.discipline_id === disciplineId)
          .map((assignment) => assignment.id),
      )
      return db.submissions
        .filter((s) => disciplineAssignments.has(s.assignment_id))
        .filter((s) => !filters.assignmentId || s.assignment_id === filters.assignmentId)
        .filter((s) => !filters.studentId || s.student_id === filters.studentId)
        .sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))
        .map((s) => rowFor(attachDemoFiles(db, s), db))
        .filter((row): row is WorkRow => row !== null)
    },
    async get(id: string) {
      const profile = requireSession()
      const db = loadDb()
      const submission = db.submissions.find((s) => s.id === id)
      if (!submission) throw new Error('Работа не найдена')
      if (!canManageSubmission(db, profile, submission)) {
        throw new Error('Нет доступа к этой работе')
      }
      return attachDemoFiles(db, submission)
    },
    async upload(assignmentId: string, files: File[], onProgress?: UploadProgress, answerText?: string | null) {
      const profile = requireStudent()
      const textError = validateAnswerText(answerText)
      if (textError) throw new Error(textError)
      const filesError = validateFiles(files, uploadLimitBytes)
      if (filesError) throw new Error(filesError)

      const db = loadDb()
      ensureAssignmentForStudent(db, assignmentId, profile)
      const existing =
        db.submissions.find((s) => s.assignment_id === assignmentId && s.student_id === profile.id) ??
        null
      if (existing?.grade != null) {
        throw new Error('Работа уже оценена — заменить файлы больше нельзя')
      }

      const totalBytes = files.reduce((sum, file) => sum + file.size, 0)
      let uploadedBytes = 0
      const uploads: { path: string; name: string; mime: string; size: number }[] = []
      for (const file of files) {
        const ext = extensionOf(file.name)
        if (!ext) throw new Error(`У файла «${file.name}» нет расширения`)
        const path = `${profile.id}/${assignmentId}/${demoId()}.${ext}`
        await putDemoFile(path, file)
        uploadedBytes += file.size
        onProgress?.(
          totalBytes > 0 ? Math.min(99, Math.round((uploadedBytes / totalBytes) * 100)) : 99,
        )
        uploads.push({
          path,
          name: sanitizeFileName(file.name),
          mime: safeMime(file),
          size: file.size,
        })
      }

      const timestamp = new Date().toISOString()
      const first = uploads[0]
      const version = (existing?.version ?? 0) + 1
      let submission: Submission
      if (existing) {
        submission = existing
        submission.file_path = first.path
        submission.original_name = first.name
        submission.mime = first.mime
        submission.size = first.size
        if (answerText !== undefined) submission.answer_text = normalizeAnswerText(answerText)
        submission.version = version
        submission.status = 'submitted'
        submission.submitted_at = timestamp
        submission.reviewed_at = null
        submission.file_deleted_at = null
        submission.updated_at = timestamp
      } else {
        submission = {
          id: demoId(),
          assignment_id: assignmentId,
          student_id: profile.id,
          file_path: first.path,
          original_name: first.name,
          mime: first.mime,
          size: first.size,
          answer_text: normalizeAnswerText(answerText),
          submitted_at: timestamp,
          grade: null,
          status: 'submitted',
          version,
          reviewed_at: null,
          file_deleted_at: null,
          updated_at: timestamp,
        }
        db.submissions.push(submission)
      }

      // Текущий список файлов заменяем целиком; старые объекты остаются
      // в истории версий до удаления после проверки.
      db.submissionFiles = db.submissionFiles.filter(
        (file) => file.submission_id !== submission.id,
      )
      for (const upload of uploads) {
        db.submissionFiles.push({
          id: demoId(),
          submission_id: submission.id,
          file_path: upload.path,
          original_name: upload.name,
          mime: upload.mime,
          size: upload.size,
          created_at: timestamp,
          file_deleted_at: null,
        })
        db.versions.push({
          id: demoId(),
          submission_id: submission.id,
          file_path: upload.path,
          original_name: upload.name,
          mime: upload.mime,
          size: upload.size,
          version,
          created_at: timestamp,
          file_deleted_at: null,
        })
      }
      saveDb()
      onProgress?.(100)
      return attachDemoFiles(db, submission)
    },
    async replace(submissionId: string, files: File[], onProgress?: UploadProgress, answerText?: string | null) {
      const profile = requireStudent()
      const db = loadDb()
      const submission = db.submissions.find((s) => s.id === submissionId)
      if (!submission) throw new Error('Работа не найдена')
      if (submission.student_id !== profile.id) throw new Error('Это чужая работа')
      return demoBackend.submissions.upload(submission.assignment_id, files, onProgress, answerText)
    },
    async submitText(assignmentId: string, text: string) {
      const profile = requireStudent()
      const textError = validateAnswerText(text)
      if (textError) throw new Error(textError)
      const answerText = normalizeAnswerText(text)
      if (!answerText) throw new Error('Введите текст ответа или приложите файл')

      const db = loadDb()
      ensureAssignmentForStudent(db, assignmentId, profile)
      const existing = db.submissions.find(
        (s) => s.assignment_id === assignmentId && s.student_id === profile.id,
      )
      if (existing?.grade != null) {
        throw new Error('Работа уже оценена — изменить ответ больше нельзя')
      }

      const timestamp = new Date().toISOString()
      if (existing) {
        existing.answer_text = answerText
        existing.status = 'submitted'
        existing.reviewed_at = null
        existing.updated_at = timestamp
        saveDb()
        return { ...existing }
      }

      const submission: Submission = {
        id: demoId(),
        assignment_id: assignmentId,
        student_id: profile.id,
        file_path: null,
        original_name: null,
        mime: null,
        size: null,
        answer_text: answerText,
        submitted_at: timestamp,
        grade: null,
        status: 'submitted',
        version: 1,
        reviewed_at: null,
        file_deleted_at: null,
        updated_at: timestamp,
      }
      db.submissions.push(submission)
      saveDb()
      return { ...submission }
    },
    async setGrade(
      submissionId: string,
      grade: number | null,
      options: { deleteFiles?: boolean } = {},
    ) {
      const admin = requireAdmin()
      const db = loadDb()
      const submission = db.submissions.find((s) => s.id === submissionId)
      if (!submission) throw new Error('Работа не найдена')
      if (!canManageSubmission(db, admin, submission)) {
        throw new Error('Нет доступа к этой работе')
      }
      const assignment = db.assignments.find((a) => a.id === submission.assignment_id)
      const message = validateGrade(assignment?.grade_type, grade)
      if (message) throw new Error(message)
      if (
        grade != null &&
        submission.grade == null &&
        activeAnnotationCount(db, submissionId) > 0
      ) {
        throw new Error(
          'Сначала исправьте замечания: пока они активны, оценку ставить нельзя',
        )
      }
      submission.grade = grade
      submission.status = grade != null ? 'reviewed' : 'submitted'
      submission.reviewed_at = grade != null ? new Date().toISOString() : null
      submission.updated_at = new Date().toISOString()
      if (grade != null && options.deleteFiles) {
        // Оценку сохраняем до удаления файлов: если удаление сорвётся,
        // работа останется оценённой, а резервная очистка повторит попытку.
        saveDb()
        try {
          await deleteFilesForSubmission(db, submissionId)
        } finally {
          saveDb()
        }
      } else {
        saveDb()
      }
      return attachDemoFiles(db, submission)
    },
    async markSubmitted(assignmentId: string, studentId: string) {
      const admin = requireAdmin()
      const db = loadDb()
      const existing = db.submissions.find(
        (s) => s.assignment_id === assignmentId && s.student_id === studentId,
      )
      if (existing) return { ...existing }
      const assignment = db.assignments.find((a) => a.id === assignmentId)
      if (!assignment) throw new Error('Задание не найдено')
      const discipline = assignment.discipline_id
        ? findDiscipline(db, assignment.discipline_id)
        : null
      if (!discipline || discipline.teacher_id !== admin.id) {
        throw new Error('Нет доступа к этой дисциплине')
      }
      const timestamp = new Date().toISOString()
      const submission: Submission = {
        id: demoId(),
        assignment_id: assignmentId,
        student_id: studentId,
        file_path: null,
        original_name: null,
        mime: null,
        size: null,
        answer_text: null,
        submitted_at: timestamp,
        grade: null,
        status: 'submitted',
        version: 1,
        reviewed_at: null,
        file_deleted_at: null,
        updated_at: timestamp,
      }
      db.submissions.push(submission)
      saveDb()
      return { ...submission }
    },
    async remove(submissionId: string) {
      const profile = requireSession()
      const db = loadDb()
      const submission = db.submissions.find((s) => s.id === submissionId)
      if (!submission) return
      if (!canManageSubmission(db, profile, submission)) {
        throw new Error('Нет доступа к этой работе')
      }
      if (profile.role === 'student' && submission.grade != null) {
        throw new Error('Оценённую работу удалить нельзя')
      }
      if (submission.file_path) await deleteDemoFile(submission.file_path)
      const versions = db.versions.filter((v) => v.submission_id === submissionId)
      for (const version of versions) {
        if (version.file_path) await deleteDemoFile(version.file_path)
      }
      for (const file of db.submissionFiles.filter((f) => f.submission_id === submissionId)) {
        if (file.file_path) await deleteDemoFile(file.file_path)
      }
      db.submissions = db.submissions.filter((s) => s.id !== submissionId)
      db.versions = db.versions.filter((v) => v.submission_id !== submissionId)
      db.submissionFiles = db.submissionFiles.filter((f) => f.submission_id !== submissionId)
      db.annotations = db.annotations.filter((a) => a.submission_id !== submissionId)
      db.gradeAppeals = db.gradeAppeals.filter((a) => a.submission_id !== submissionId)
      saveDb()
    },
    async versions(submissionId: string) {
      const profile = requireSession()
      const db = loadDb()
      const submission = db.submissions.find((s) => s.id === submissionId)
      if (!submission) throw new Error('Работа не найдена')
      if (!canManageSubmission(db, profile, submission)) {
        throw new Error('Нет доступа')
      }
      return db.versions
        .filter((v) => v.submission_id === submissionId)
        .sort((a, b) => b.version - a.version)
    },
    async saveText(submissionId: string, text: string) {
      const profile = requireStudent()
      const db = loadDb()
      const submission = db.submissions.find((s) => s.id === submissionId)
      if (!submission) throw new Error('Работа не найдена')
      if (submission.student_id !== profile.id) throw new Error('Это чужая работа')
      if (submission.grade != null) throw new Error('Оценённая работа заблокирована')
      if (!submission.original_name?.toLowerCase().endsWith('.txt')) {
        throw new Error('Онлайн-редактирование доступно только для TXT')
      }
      const blob = new Blob([text], { type: 'text/plain;charset=utf-8' })
      const file = new File([blob], submission.original_name, { type: 'text/plain' })
      return demoBackend.submissions.replace(submission.id, [file])
    },
    stickers: {
      async list(submissionId: string) {
        const profile = requireSession()
        const db = loadDb()
        const submission = db.submissions.find((s) => s.id === submissionId)
        if (!submission) throw new Error('Работа не найдена')
        if (!canManageSubmission(db, profile, submission)) {
          throw new Error('Нет доступа к этой работе')
        }
        return db.stickers
          .filter((sticker) => sticker.submission_id === submissionId)
          .sort((a, b) => a.created_at.localeCompare(b.created_at))
      },
      async add(submissionId: string, emoji: string) {
        const admin = requireAdmin()
        const db = loadDb()
        const submission = db.submissions.find((s) => s.id === submissionId)
        if (!submission) throw new Error('Работа не найдена')
        if (!canManageSubmission(db, admin, submission)) {
          throw new Error('Нет доступа к этой работе')
        }
        const sticker = {
          id: demoId(),
          submission_id: submissionId,
          teacher_id: admin.id,
          emoji,
          created_at: new Date().toISOString(),
        }
        db.stickers.push(sticker)
        saveDb()
        return { ...sticker }
      },
      async remove(id: string) {
        const admin = requireAdmin()
        const db = loadDb()
        const sticker = db.stickers.find((item) => item.id === id)
        if (!sticker) throw new Error('Реакция не найдена')
        const submission = db.submissions.find((s) => s.id === sticker.submission_id)
        if (!submission) throw new Error('Работа не найдена')
        if (!canManageSubmission(db, admin, submission)) {
          throw new Error('Нет доступа к этой работе')
        }
        db.stickers = db.stickers.filter((item) => item.id !== id)
        saveDb()
      },
    },
    async cleanupReviewedFiles() {
      const admin = requireAdmin()
      const db = loadDb()
      const ownAssignmentIds = new Set(
        db.assignments
          .filter((assignment) => {
            const discipline = assignment.discipline_id
              ? findDiscipline(db, assignment.discipline_id)
              : null
            return discipline?.teacher_id === admin.id
          })
          .map((assignment) => assignment.id),
      )
      const reviewed = db.submissions.filter(
        (submission) =>
          submission.grade != null &&
          !submission.file_deleted_at &&
          ownAssignmentIds.has(submission.assignment_id),
      )
      if (!reviewed.length) return 0

      const reviewedIds = new Set(reviewed.map((submission) => submission.id))
      const paths = new Set<string>()
      const withFiles = new Set<string>()
      for (const submission of reviewed) {
        if (submission.file_path) {
          paths.add(submission.file_path)
          withFiles.add(submission.id)
        }
      }
      for (const version of db.versions) {
        if (reviewedIds.has(version.submission_id) && version.file_path) {
          paths.add(version.file_path)
          withFiles.add(version.submission_id)
        }
      }
      for (const file of db.submissionFiles) {
        if (reviewedIds.has(file.submission_id) && file.file_path) {
          paths.add(file.file_path)
          withFiles.add(file.submission_id)
        }
      }
      if (!paths.size) return 0
      for (const path of paths) await deleteDemoFile(path)

      const deletedAt = new Date().toISOString()
      for (const submission of reviewed) {
        if (!withFiles.has(submission.id)) continue
        submission.file_path = null
        submission.file_deleted_at = deletedAt
      }
      for (const version of db.versions) {
        if (withFiles.has(version.submission_id) && version.file_path) {
          version.file_path = null
          version.file_deleted_at = deletedAt
        }
      }
      for (const file of db.submissionFiles) {
        if (withFiles.has(file.submission_id)) file.file_deleted_at = deletedAt
      }
      saveDb()
      return withFiles.size
    },
  },

  annotations: {
    async list(submissionId: string): Promise<Annotation[]> {
      const profile = requireSession()
      const db = loadDb()
      const submission = db.submissions.find((s) => s.id === submissionId)
      if (!submission) return []
      if (!canManageSubmission(db, profile, submission)) {
        throw new Error('Нет доступа к отметкам')
      }
      return db.annotations
        .filter((a) => a.submission_id === submissionId)
        .sort((a, b) => a.created_at.localeCompare(b.created_at))
    },
    async create(input: AnnotationInput) {
      const admin = requireAdmin()
      const db = loadDb()
      const submission = db.submissions.find((item) => item.id === input.submission_id)
      if (!submission || !canManageSubmission(db, admin, submission)) {
        throw new Error('Нет доступа к этой работе')
      }
      if (!input.comment.trim()) throw new Error('Добавьте комментарий к замечанию')
      const annotation: Annotation = {
        id: demoId(),
        submission_id: input.submission_id,
        kind: input.kind,
        page: input.page ?? null,
        rects: input.rects ?? null,
        range: input.range ?? null,
        color: input.color,
        comment: input.comment.trim(),
        created_by: admin.id,
        created_at: new Date().toISOString(),
      }
      db.annotations.push(annotation)
      saveDb()
      return annotation
    },
    async remove(id: string) {
      const admin = requireAdmin()
      const db = loadDb()
      const annotation = db.annotations.find((item) => item.id === id)
      if (!annotation) return
      const submission = db.submissions.find((item) => item.id === annotation.submission_id)
      if (!submission || !canManageSubmission(db, admin, submission)) {
        throw new Error('Нет доступа к этой работе')
      }
      db.annotations = db.annotations.filter((item) => item.id !== id)
      saveDb()
    },
  },

  gradeAppeals: {
    async list(submissionId: string): Promise<GradeAppeal[]> {
      const profile = requireSession()
      const db = loadDb()
      const submission = db.submissions.find((item) => item.id === submissionId)
      if (!submission) return []
      if (profile.role === 'admin') {
        if (!canManageSubmission(db, profile, submission)) {
          throw new Error('Нет доступа к этой работе')
        }
      } else if (submission.student_id !== profile.id) {
        throw new Error('Нет доступа к апелляциям этой работы')
      }
      return db.gradeAppeals
        .filter((item) => item.submission_id === submissionId)
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
    },
    async create(submissionId: string, message: string): Promise<GradeAppeal> {
      const student = requireStudent()
      const db = loadDb()
      const submission = db.submissions.find((item) => item.id === submissionId)
      if (!submission || submission.student_id !== student.id) {
        throw new Error('Работа не найдена')
      }
      if (submission.grade == null) {
        throw new Error('Апелляцию можно подать только после выставления оценки')
      }
      const trimmed = message.trim()
      if (trimmed.length < 5) throw new Error('Опишите причину апелляции подробнее')
      if (trimmed.length > 1000) throw new Error('Сообщение должно быть не длиннее 1000 символов')
      if (
        db.gradeAppeals.some(
          (item) => item.submission_id === submissionId && item.status === 'pending',
        )
      ) {
        throw new Error('Апелляция уже отправлена и ждёт ответа преподавателя')
      }
      const appeal: GradeAppeal = {
        id: demoId(),
        submission_id: submissionId,
        student_id: student.id,
        message: trimmed,
        status: 'pending',
        teacher_comment: null,
        resolved_by: null,
        created_at: new Date().toISOString(),
        resolved_at: null,
      }
      db.gradeAppeals.push(appeal)
      saveDb()
      return appeal
    },
    async cancel(id: string): Promise<void> {
      const student = requireStudent()
      const db = loadDb()
      const appeal = db.gradeAppeals.find((item) => item.id === id)
      if (!appeal || appeal.student_id !== student.id) throw new Error('Апелляция не найдена')
      if (appeal.status !== 'pending') throw new Error('Эту апелляцию уже рассмотрели')
      appeal.status = 'cancelled'
      appeal.resolved_at = new Date().toISOString()
      saveDb()
    },
    async resolve(id, status, comment): Promise<GradeAppeal> {
      const admin = requireAdmin()
      const db = loadDb()
      const appeal = db.gradeAppeals.find((item) => item.id === id)
      if (!appeal) throw new Error('Апелляция не найдена')
      const submission = db.submissions.find((item) => item.id === appeal.submission_id)
      if (!submission || !canManageSubmission(db, admin, submission)) {
        throw new Error('Нет доступа к этой работе')
      }
      if (appeal.status !== 'pending') throw new Error('Апелляцию уже рассмотрели')
      appeal.status = status
      appeal.teacher_comment = comment?.trim() || null
      appeal.resolved_by = admin.id
      appeal.resolved_at = new Date().toISOString()
      saveDb()
      return appeal
    },
  },

  extra: {
    async list() {
      requireSession()
      const db = loadDb()
      return db.extraAssignments
        .map((assignment) => withExtraTeacher(assignment, db))
        .sort((a, b) => b.created_at.localeCompare(a.created_at))
    },
    async create(input: NewExtraAssignment) {
      const admin = requireAdmin()
      const title = input.title.trim()
      if (!title || title.length > 200) {
        throw new Error('Название доп. задания должно быть длиной от 1 до 200 символов')
      }
      const db = loadDb()
      const assignment: ExtraAssignment = {
        id: demoId(),
        title,
        description: input.description.trim(),
        due_at: input.due_at,
        created_by: admin.id,
        created_at: new Date().toISOString(),
      }
      db.extraAssignments.push(assignment)
      saveDb()
      return withExtraTeacher(assignment, db)
    },
    async update(id: string, input: NewExtraAssignment) {
      requireAdmin()
      const db = loadDb()
      const assignment = findExtraAssignment(db, id)
      if (!assignment) throw new Error('Доп. задание не найдено')
      const title = input.title.trim()
      if (!title || title.length > 200) {
        throw new Error('Название доп. задания должно быть длиной от 1 до 200 символов')
      }
      assignment.title = title
      assignment.description = input.description.trim()
      assignment.due_at = input.due_at
      saveDb()
      return withExtraTeacher(assignment, db)
    },
    async remove(id: string) {
      requireAdmin()
      const db = loadDb()
      if (!findExtraAssignment(db, id)) throw new Error('Доп. задание не найдено')
      await removeExtraAssignmentData(db, id)
      saveDb()
    },
    async mine() {
      const student = requireStudent()
      return loadDb().extraSubmissions
        .filter((submission) => submission.student_id === student.id)
        .sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))
        .map((submission) => ({ ...submission }))
    },
    async works(assignmentId?: string) {
      requireAdmin()
      const db = loadDb()
      return db.extraSubmissions
        .filter((submission) => !assignmentId || submission.assignment_id === assignmentId)
        .sort((a, b) => b.submitted_at.localeCompare(a.submitted_at))
        .map((submission) => extraRowFor(submission, db))
        .filter((row): row is ExtraWorkRow => row !== null)
    },
    async upload(
      assignmentId: string,
      file: File,
      onProgress?: UploadProgress,
      answerText?: string | null,
    ) {
      const student = requireStudent()
      const textError = validateAnswerText(answerText)
      if (textError) throw new Error(textError)
      const validation = validateFile(file, uploadLimitBytes)
      if (validation) throw new Error(validation)
      const db = loadDb()
      const assignment = findExtraAssignment(db, assignmentId)
      if (!assignment) throw new Error('Доп. задание не найдено')
      const existing =
        db.extraSubmissions.find(
          (submission) =>
            submission.assignment_id === assignmentId && submission.student_id === student.id,
        ) ?? null
      if (existing?.grade != null) {
        throw new Error('Работа уже оценена — заменить файл больше нельзя')
      }
      const ext = extensionOf(file.name)
      if (!ext) throw new Error('У файла нет расширения')
      const path = `${student.id}/${assignmentId}/${demoId()}.${ext}`
      const mime = safeMime(file)
      const timestamp = new Date().toISOString()
      await putDemoFile(path, file)
      await simulateProgress(onProgress)
      onProgress?.(100)

      let submission: ExtraSubmission
      if (existing) {
        const oldPath = existing.file_path
        existing.file_path = path
        existing.original_name = sanitizeFileName(file.name)
        existing.mime = mime
        existing.size = file.size
        if (answerText !== undefined) existing.answer_text = normalizeAnswerText(answerText)
        existing.submitted_at = timestamp
        existing.grade = null
        existing.status = 'submitted'
        existing.reviewed_at = null
        existing.file_deleted_at = null
        existing.updated_at = timestamp
        submission = existing
        if (oldPath) await deleteDemoFile(oldPath)
      } else {
        submission = {
          id: demoId(),
          assignment_id: assignmentId,
          student_id: student.id,
          file_path: path,
          original_name: sanitizeFileName(file.name),
          mime,
          size: file.size,
          answer_text: normalizeAnswerText(answerText),
          submitted_at: timestamp,
          grade: null,
          status: 'submitted',
          reviewed_at: null,
          updated_at: timestamp,
        }
        db.extraSubmissions.push(submission)
      }
      saveDb()
      return { ...submission }
    },
    async submitText(assignmentId: string, text: string) {
      const student = requireStudent()
      const textError = validateAnswerText(text)
      if (textError) throw new Error(textError)
      const answerText = normalizeAnswerText(text)
      if (!answerText) throw new Error('Введите текст ответа или приложите файл')
      const db = loadDb()
      const assignment = findExtraAssignment(db, assignmentId)
      if (!assignment) throw new Error('Доп. задание не найдено')
      const existing =
        db.extraSubmissions.find(
          (submission) =>
            submission.assignment_id === assignmentId && submission.student_id === student.id,
        ) ?? null
      if (existing?.grade != null) {
        throw new Error('Работа уже оценена — изменить ответ больше нельзя')
      }
      const timestamp = new Date().toISOString()
      let submission: ExtraSubmission
      if (existing) {
        existing.answer_text = answerText
        existing.status = 'submitted'
        existing.reviewed_at = null
        existing.updated_at = timestamp
        submission = existing
      } else {
        submission = {
          id: demoId(),
          assignment_id: assignmentId,
          student_id: student.id,
          file_path: null,
          original_name: null,
          mime: null,
          size: null,
          answer_text: answerText,
          submitted_at: timestamp,
          grade: null,
          status: 'submitted',
          reviewed_at: null,
          updated_at: timestamp,
        }
        db.extraSubmissions.push(submission)
      }
      saveDb()
      return { ...submission }
    },
    async removeSubmission(submissionId: string) {
      requireAdmin()
      const db = loadDb()
      const submission = db.extraSubmissions.find((item) => item.id === submissionId)
      if (!submission) return
      if (submission.file_path) await deleteDemoFile(submission.file_path)
      db.extraSubmissions = db.extraSubmissions.filter((item) => item.id !== submissionId)
      saveDb()
    },
    async setGrade(submissionId: string, grade: number | null) {
      requireAdmin()
      if (
        grade != null &&
        (!Number.isInteger(grade) || grade < 0 || grade > 100)
      ) {
        throw new Error('Баллы должны быть целым числом от 0 до 100')
      }
      const db = loadDb()
      const submission = db.extraSubmissions.find((item) => item.id === submissionId)
      if (!submission) throw new Error('Работа не найдена')
      const timestamp = new Date().toISOString()
      submission.grade = grade
      submission.status = grade != null ? 'reviewed' : 'submitted'
      submission.reviewed_at = grade != null ? timestamp : null
      if (grade != null && submission.file_path) {
        // Оценённая работа: файл удаляем, но результат и метаданные
        // (имя, размер, дата сдачи) остаются в строке.
        await deleteDemoFile(submission.file_path)
        submission.file_path = null
        submission.file_deleted_at = timestamp
      }
      submission.updated_at = timestamp
      saveDb()
      return { ...submission }
    },
    async leaderboard() {
      requireSession()
      return buildExtraLeaderboard(loadDb())
    },
  },

  extraFiles: {
    async blob(path: string) {
      const profile = requireSession()
      const db = loadDb()
      const submission = db.extraSubmissions.find((item) => item.file_path === path)
      if (!submission || !canManageExtraSubmission(profile, submission)) {
        throw new Error('Нет доступа к файлу')
      }
      const blob = await getDemoFile(path)
      if (!blob) throw new Error('Файл не найден в демо-хранилище')
      return blob
    },
    async url(path: string) {
      const blob = await demoBackend.extraFiles.blob(path)
      return URL.createObjectURL(blob)
    },
    async download(path: string, name: string) {
      downloadBlob(await demoBackend.extraFiles.blob(path), name)
    },
  },

  testData: {
    async seed(disciplineId: string): Promise<TestDataResult> {
      const admin = requireAdmin()
      const db = loadDb()
      const discipline = findDiscipline(db, disciplineId)
      if (!discipline) throw new Error('Дисциплина не найдена')
      if (discipline.teacher_id !== admin.id) {
        throw new Error('Тестовые данные можно добавить только в свою дисциплину')
      }

      const existingStudents = db.users.filter(
        (user) =>
          user.profile.role === 'student' && user.profile.group_name === discipline.group_name,
      )
      const existingNames = new Set(
        existingStudents.map((user) => user.profile.full_name.toLocaleLowerCase('ru-RU')),
      )
      const missingStudents = TEST_STUDENTS.filter(
        (name) => !existingNames.has(name.toLocaleLowerCase('ru-RU')),
      )
      for (const name of missingStudents) {
        const login = makeLogin(name, db.users.map((user) => user.login))
        const profile: Profile = {
          id: demoId(),
          role: 'student',
          full_name: name,
          group_name: discipline.group_name,
          created_at: new Date().toISOString(),
        }
        db.users.push({ login, password: randomPassword(), profile })
      }

      const existingTitles = new Set(
        db.assignments
          .filter((assignment) => assignment.discipline_id === disciplineId)
          .map((assignment) => assignment.title.toLocaleLowerCase('ru-RU')),
      )
      const generated = buildTestAssignments()
      let assignmentsCreated = 0
      for (const input of generated) {
        if (existingTitles.has(input.title.toLocaleLowerCase('ru-RU'))) continue
        db.assignments.push({
          id: demoId(),
          discipline_id: discipline.id,
          title: input.title,
          description: input.description,
          group_name: discipline.group_name,
          subject: discipline.name,
          grade_type: input.grade_type,
          assigned_date: input.assigned_date,
          lesson_number: input.lesson_number,
          due_at: input.due_at,
          created_at: new Date().toISOString(),
        })
        assignmentsCreated += 1
      }

      saveDb()
      return {
        studentsCreated: missingStudents.length,
        assignmentsCreated,
        studentsSkipped: TEST_STUDENTS.length - missingStudents.length,
        assignmentsSkipped: generated.length - assignmentsCreated,
        errors: [],
      }
    },
  },

  files: {
    async blob(path: string) {
      const profile = requireSession()
      const db = loadDb()
      const current = db.submissions.find((submission) => submission.file_path === path)
      const versionOwner = db.versions.find((version) => version.file_path === path)
      const fileOwner = db.submissionFiles.find((file) => file.file_path === path)
      const ownerId = versionOwner?.submission_id ?? fileOwner?.submission_id
      const relatedSubmission = ownerId
        ? db.submissions.find((submission) => submission.id === ownerId)
        : null
      const owner = current ?? relatedSubmission
      if (!owner || !canManageSubmission(db, profile, owner)) {
        throw new Error('Нет доступа к файлу')
      }
      const blob = await getDemoFile(path)
      if (!blob) throw new Error('Файл не найден в демо-хранилище')
      return blob
    },
    async url(path: string) {
      const blob = await demoBackend.files.blob(path)
      return URL.createObjectURL(blob)
    },
    async download(path: string, name: string) {
      downloadBlob(await demoBackend.files.blob(path), name)
    },
  },

  async resetDemo() {
    resetDb()
    await clearDemoFiles()
    emit()
  },
}

export function demoKindLabel(name: string): string {
  return fileKind(name).label
}
