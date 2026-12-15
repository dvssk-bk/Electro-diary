import type { SupabaseClient } from '@supabase/supabase-js'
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
  SubmissionSticker,
  SubmissionVersion,
  TeacherRegistration,
  TestDataResult,
  UploadProgress,
  WorkRow,
} from './types'
import type { AnnotationInput, Backend, SubmissionFilters } from './backend'
import { supabase, supabaseAnonKey, supabaseUrl, uploadLimitBytes } from './supabase'
import {
  ASSIGNMENT_FILES_LIMIT,
  extensionOf,
  safeMime,
  sanitizeFileName,
  validateFile,
  validateFiles,
} from './fileTypes'
import { validateGrade } from './grades'
import { normalizeProfile, validatePassword, validateProfile } from './profile'
import { normalizeFullName, validateFullName } from './name'
import { normalizeAnswerText, validateAnswerText } from './answerText'
import { buildTestAssignments, TEST_STUDENTS } from './testData'
import { downloadBlob } from './download'

function client(): SupabaseClient {
  if (!supabase) throw new Error('Supabase не настроен')
  return supabase
}

interface ProfileRow {
  id: string
  role: 'student' | 'admin'
  full_name: string
  group_name: string | null
  created_at: string
  avatar_path: string | null
  contact_email: string | null
  phone: string | null
  bio: string | null
  birthday_md: string | null
  avatar_frame: string | null
  accent_color: string | null
  avatar_emoji: string | null
  card_pattern: string | null
  profile_cover: string | null
  profile_cover_path: string | null
  profile_cover_zoom: number | null
  profile_cover_x: number | null
  profile_cover_y: number | null
  page_background: string | null
}

function avatarPublicUrl(path: string | null | undefined): string | null {
  if (!path) return null
  const { data } = client().storage.from('avatars').getPublicUrl(path)
  return data.publicUrl || null
}

function mapProfile(row: ProfileRow): Profile {
  return {
    id: row.id,
    role: row.role,
    full_name: row.full_name,
    group_name: row.group_name,
    created_at: row.created_at,
    avatar_url: avatarPublicUrl(row.avatar_path),
    contact_email: row.contact_email,
    phone: row.phone,
    bio: row.bio,
    birthday_md: row.birthday_md,
    avatar_frame: row.avatar_frame,
    accent_color: row.accent_color,
    avatar_emoji: row.avatar_emoji,
    card_pattern: row.card_pattern,
    profile_cover: row.profile_cover,
    profile_cover_url: avatarPublicUrl(row.profile_cover_path),
    profile_cover_zoom: row.profile_cover_zoom,
    profile_cover_x: row.profile_cover_x,
    profile_cover_y: row.profile_cover_y,
    page_background: row.page_background,
  }
}

const PROFILE_SELECT =
  'id, role, full_name, group_name, created_at, avatar_path, contact_email, phone, bio, birthday_md, avatar_frame, accent_color, avatar_emoji, card_pattern, profile_cover, profile_cover_path, profile_cover_zoom, profile_cover_x, profile_cover_y, page_background'

async function fetchProfile(id: string): Promise<Profile | null> {
  const { data, error } = await client()
    .from('profiles')
    .select(PROFILE_SELECT)
    .eq('id', id)
    .maybeSingle()
  if (error) throw new Error(error.message)
  return data ? mapProfile(data as ProfileRow) : null
}

function withLogin(profile: Profile, email: string | null | undefined): Profile {
  if (!email) return profile
  const suffix = '@diary.local'
  if (!email.toLowerCase().endsWith(suffix)) return profile
  return { ...profile, login: email.slice(0, -suffix.length) }
}

function chunk<T>(items: T[], size: number): T[][] {
  const result: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size))
  }
  return result
}

const ATTACHMENT_SELECT =
  'id, assignment_id, file_path, original_name, mime, size, created_at'

async function loadAssignmentAttachments(
  assignmentIds: string[],
): Promise<Map<string, AssignmentAttachment[]>> {
  const result = new Map<string, AssignmentAttachment[]>()
  for (const ids of chunk(assignmentIds, 100)) {
    const { data, error } = await client()
      .from('assignment_attachments')
      .select(ATTACHMENT_SELECT)
      .in('assignment_id', ids)
      .order('created_at')
    if (error) throw new Error(error.message)
    for (const row of (data ?? []) as AssignmentAttachment[]) {
      const list = result.get(row.assignment_id) ?? []
      list.push(row)
      result.set(row.assignment_id, list)
    }
  }
  return result
}

function withAttachments(
  assignments: Assignment[],
  attachments: Map<string, AssignmentAttachment[]>,
): Assignment[] {
  return assignments.map((assignment) => ({
    ...assignment,
    attachments: attachments.get(assignment.id) ?? [],
  }))
}

/**
 * Подгружает все файлы сдач. Если миграция с таблицей ещё не применена,
 * тихо возвращает пустую карту — интерфейс продолжит работать со старым
 * одиночным файлом.
 */
async function loadSubmissionFiles(
  submissionIds: string[],
): Promise<Map<string, SubmissionFile[]>> {
  const result = new Map<string, SubmissionFile[]>()
  for (const ids of chunk([...new Set(submissionIds)], 100)) {
    const { data, error } = await client()
      .from('submission_files')
      .select('*')
      .in('submission_id', ids)
      .order('created_at')
    if (error) {
      console.warn('Не удалось загрузить список файлов сдачи', error.message)
      return result
    }
    for (const row of (data ?? []) as SubmissionFile[]) {
      const list = result.get(row.submission_id) ?? []
      list.push(row)
      result.set(row.submission_id, list)
    }
  }
  return result
}

function withSubmissionFiles(
  submissions: Submission[],
  files: Map<string, SubmissionFile[]>,
): Submission[] {
  return submissions.map((submission) => ({
    ...submission,
    files: files.get(submission.id) ?? [],
  }))
}

async function requireProfile(): Promise<Profile> {
  const { data, error } = await client().auth.getUser()
  if (error || !data.user) throw new Error('Нужно войти в дневник')
  const profile = await fetchProfile(data.user.id)
  if (!profile) throw new Error('Профиль не найден. Обратитесь к преподавателю.')
  return withLogin(profile, data.user.email)
}

async function requireAdmin(): Promise<Profile> {
  const profile = await requireProfile()
  if (profile.role !== 'admin') throw new Error('Действие доступно только преподавателю')
  return profile
}

async function requireStudent(): Promise<Profile> {
  const profile = await requireProfile()
  if (profile.role !== 'student') throw new Error('Действие доступно только студенту')
  return profile
}

interface OwnedDiscipline {
  id: string
  name: string
  group_name: string
  teacher_id: string
}

async function loadOwnedDiscipline(
  disciplineId: string,
  teacherId: string,
): Promise<OwnedDiscipline> {
  const { data, error } = await client()
    .from('disciplines')
    .select('id, name, group_name, teacher_id')
    .eq('id', disciplineId)
    .maybeSingle()
  if (error) throw new Error(error.message)
  const discipline = data as OwnedDiscipline | null
  if (!discipline) throw new Error('Дисциплина не найдена')
  if (discipline.teacher_id !== teacherId) {
    throw new Error('Можно работать только со своей дисциплиной')
  }
  return discipline
}

function readableAuthError(message: string): string {
  if (/invalid login credentials/i.test(message)) return 'Неверный логин или пароль'
  if (/email not confirmed/i.test(message)) {
    return 'Подтверждение email включено. В настройках Supabase его нужно отключить.'
  }
  if (/rate limit/i.test(message)) return 'Слишком много попыток. Подождите минуту.'
  return message
}

function storagePath(path: string): string {
  return path
    .split('/')
    .map((segment) => encodeURIComponent(segment))
    .join('/')
}

async function uploadFileToStorage(
  bucket: 'submissions' | 'extra_submissions',
  path: string,
  file: File,
  mime: string,
  onProgress?: UploadProgress,
): Promise<void> {
  const { data, error } = await client().auth.getSession()
  if (error || !data.session) throw new Error('Сессия истекла — войдите заново.')
  const token = data.session.access_token

  await new Promise<void>((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    xhr.open(
      'POST',
      `${supabaseUrl.replace(/\/$/, '')}/storage/v1/object/${bucket}/${storagePath(path)}`,
    )
    xhr.setRequestHeader('Authorization', `Bearer ${token}`)
    xhr.setRequestHeader('apikey', supabaseAnonKey)
    xhr.setRequestHeader('cache-control', '3600')
    xhr.setRequestHeader('x-upsert', 'false')
    xhr.setRequestHeader('Content-Type', mime)
    xhr.upload.onprogress = (event) => {
      if (!event.lengthComputable || !onProgress) return
      onProgress(Math.min(99, Math.round((event.loaded / event.total) * 100)))
    }
    xhr.onerror = () => reject(new Error('Не удалось загрузить файл. Проверьте интернет.'))
    xhr.onload = () => {
      if (xhr.status >= 200 && xhr.status < 300) {
        onProgress?.(100)
        resolve()
        return
      }
      let message = 'Не удалось загрузить файл в хранилище.'
      try {
        const body = JSON.parse(xhr.responseText) as { message?: string; error?: string }
        message = body.message || body.error || message
      } catch {
        // ignore
      }
      if (xhr.status === 413) message = 'Файл больше лимита хранилища (15 МБ).'
      if (xhr.status === 403) message = 'Загрузка запрещена: работа уже оценена или файл не разрешён.'
      reject(new Error(message))
    }
    xhr.send(file)
  })
}

async function removeStorageObject(
  bucket: 'submissions' | 'extra_submissions',
  path: string,
): Promise<void> {
  try {
    await client().storage.from(bucket).remove([path])
  } catch {
    // Не критично: файл мог быть уже удалён.
  }
}

async function deleteFilesForSubmission(submissionId: string): Promise<boolean> {
  const db = client()
  const [submissionResult, versionsResult, filesResult] = await Promise.all([
    db.from('submissions').select('file_path').eq('id', submissionId).maybeSingle(),
    db.from('submission_versions').select('file_path').eq('submission_id', submissionId),
    db.from('submission_files').select('file_path').eq('submission_id', submissionId),
  ])
  if (submissionResult.error) throw new Error(submissionResult.error.message)
  if (versionsResult.error) throw new Error(versionsResult.error.message)

  const paths = [
    ...new Set(
      [
        (submissionResult.data as { file_path: string | null } | null)?.file_path ?? null,
        ...((versionsResult.data ?? []) as { file_path: string | null }[]).map(
          (version) => version.file_path,
        ),
        ...((filesResult.error
          ? []
          : (filesResult.data ?? [])) as { file_path: string | null }[]).map(
          (file) => file.file_path,
        ),
      ].filter((path): path is string => Boolean(path)),
    ),
  ]
  if (!paths.length) return false

  const { error: storageError } = await db.storage.from('submissions').remove(paths)
  if (storageError) throw new Error(storageError.message)

  const deletedAt = new Date().toISOString()
  const { error: submissionError } = await db
    .from('submissions')
    .update({ file_path: null, file_deleted_at: deletedAt })
    .eq('id', submissionId)
  if (submissionError) throw new Error(submissionError.message)

  const { error: versionsError } = await db
    .from('submission_versions')
    .update({ file_path: null, file_deleted_at: deletedAt })
    .eq('submission_id', submissionId)
  if (versionsError) throw new Error(versionsError.message)

  if (!filesResult.error) {
    await db
      .from('submission_files')
      .update({ file_deleted_at: deletedAt })
      .eq('submission_id', submissionId)
  }
  return true
}

async function edgeFunctionError(error: unknown, fallback: string): Promise<string> {
  const source = error as { message?: string; context?: Response }
  let message = source?.message || fallback
  const context = source?.context
  if (context && typeof context.json === 'function') {
    try {
      const body = (await context.json()) as { error?: string }
      if (body?.error) message = body.error
    } catch {
      // ignore
    }
  }
  return message
}

interface StoredUpload {
  path: string
  name: string
  mime: string
  size: number
  file: File
}

async function storeSubmission(
  profile: Profile,
  assignmentId: string,
  files: File[],
  onProgress?: UploadProgress,
  answerText?: string | null,
): Promise<Submission> {
  const db = client()
  const textError = validateAnswerText(answerText)
  if (textError) throw new Error(textError)
  const filesError = validateFiles(files, uploadLimitBytes)
  if (filesError) throw new Error(filesError)

  const { data: assignment, error: assignmentError } = await db
    .from('assignments')
    .select('*')
    .eq('id', assignmentId)
    .maybeSingle()
  if (assignmentError) throw new Error(assignmentError.message)
  if (!assignment) throw new Error('Задание не найдено')
  if (assignment.group_name !== profile.group_name) throw new Error('Это задание другой группы')

  const { data: existing, error: existingError } = await db
    .from('submissions')
    .select('*')
    .eq('assignment_id', assignmentId)
    .eq('student_id', profile.id)
    .maybeSingle()
  if (existingError) throw new Error(existingError.message)
  if (existing?.grade != null) {
    throw new Error('Работа уже оценена — заменить файлы больше нельзя')
  }

  const version = (existing?.version ?? 0) + 1
  const totalBytes = files.reduce((sum, file) => sum + file.size, 0)
  let uploadedBytes = 0
  const uploads: StoredUpload[] = []

  for (const file of files) {
    const ext = extensionOf(file.name)
    if (!ext) throw new Error(`У файла «${file.name}» нет расширения`)
    const path = `${profile.id}/${assignmentId}/${crypto.randomUUID()}.${ext}`
    const mime = safeMime(file)
    const base = uploadedBytes
    await uploadFileToStorage('submissions', path, file, mime, (value) => {
      if (!onProgress || totalBytes <= 0) return
      const current = base + (file.size * value) / 100
      onProgress(Math.min(99, Math.round((current / totalBytes) * 100)))
    })
    uploadedBytes += file.size
    onProgress?.(Math.min(99, Math.round((uploadedBytes / totalBytes) * 100)))
    uploads.push({ path, name: sanitizeFileName(file.name), mime, size: file.size, file })
  }

  const first = uploads[0]
  const payload: Record<string, unknown> = {
    // Старые колонки хранят первый файл: на них опираются политики Storage,
    // ограничение «один файл» и совместимость с прежними данными.
    file_path: first.path,
    original_name: first.name,
    mime: first.mime,
    size: first.size,
    submitted_at: new Date().toISOString(),
    status: 'submitted' as const,
    version,
    reviewed_at: null,
    file_deleted_at: null,
  }
  // Не отправляем answer_text, пока он реально не нужен: так загрузка файла
  // продолжает работать и до применения миграции с новой колонкой.
  if (answerText !== undefined) {
    payload.answer_text = normalizeAnswerText(answerText)
  } else if (existing?.answer_text != null) {
    payload.answer_text = existing.answer_text
  }

  let submission: Submission | null = null
  if (existing) {
    const { data, error } = await db
      .from('submissions')
      .update(payload)
      .eq('id', existing.id)
      .select('*')
      .single()
    if (error) {
      await Promise.all(uploads.map((upload) => removeStorageObject('submissions', upload.path)))
      throw new Error(
        error.code === 'PGRST116' || error.code === '42501'
          ? 'Работа уже оценена или нет прав на замену файлов.'
          : error.message,
      )
    }
    submission = data as Submission
  } else {
    const { data, error } = await db
      .from('submissions')
      .insert({
        assignment_id: assignmentId,
        student_id: profile.id,
        ...payload,
      })
      .select('*')
      .single()
    if (error) {
      await Promise.all(uploads.map((upload) => removeStorageObject('submissions', upload.path)))
      throw new Error(error.message)
    }
    submission = data as Submission
  }

  // Файлы текущей сдачи перезаписываем целиком: при замене старые строки
  // удаляются, а их объекты остаются в истории версий до проверки.
  await db.from('submission_files').delete().eq('submission_id', submission.id)

  let storedFiles: SubmissionFile[] = uploads.map((upload) => ({
    id: crypto.randomUUID(),
    submission_id: submission.id,
    file_path: upload.path,
    original_name: upload.name,
    mime: upload.mime,
    size: upload.size,
    created_at: new Date().toISOString(),
    file_deleted_at: null,
  }))
  const { data: fileRows, error: filesInsertError } = await db
    .from('submission_files')
    .insert(
      uploads.map((upload) => ({
        submission_id: submission.id,
        file_path: upload.path,
        original_name: upload.name,
        mime: upload.mime,
        size: upload.size,
      })),
    )
    .select('*')
  if (filesInsertError) {
    console.warn('Не удалось сохранить список файлов сдачи', filesInsertError.message)
  } else {
    storedFiles = (fileRows ?? []) as SubmissionFile[]
  }

  // История версий: по строке на каждый файл с номером версии сдачи.
  const { error: versionError } = await db.from('submission_versions').insert(
    uploads.map((upload) => ({
      submission_id: submission.id,
      file_path: upload.path,
      original_name: upload.name,
      mime: upload.mime,
      size: upload.size,
      version,
    })),
  )
  if (versionError) console.warn('Не удалось сохранить версию файлов', versionError.message)

  onProgress?.(100)
  return { ...submission, files: storedFiles }
}

async function storeTextSubmission(
  profile: Profile,
  assignmentId: string,
  text: string,
): Promise<Submission> {
  const textError = validateAnswerText(text)
  if (textError) throw new Error(textError)
  const answerText = normalizeAnswerText(text)
  if (!answerText) throw new Error('Введите текст ответа или приложите файл')

  const db = client()
  const { data: assignment, error: assignmentError } = await db
    .from('assignments')
    .select('id, group_name')
    .eq('id', assignmentId)
    .maybeSingle()
  if (assignmentError) throw new Error(assignmentError.message)
  if (!assignment) throw new Error('Задание не найдено')
  if ((assignment as { group_name: string }).group_name !== profile.group_name) {
    throw new Error('Это задание другой группы')
  }

  const { data: existing, error: existingError } = await db
    .from('submissions')
    .select('*')
    .eq('assignment_id', assignmentId)
    .eq('student_id', profile.id)
    .maybeSingle()
  if (existingError) throw new Error(existingError.message)
  if (existing?.grade != null) {
    throw new Error('Работа уже оценена — изменить ответ больше нельзя')
  }

  const timestamp = new Date().toISOString()
  if (existing) {
    const { data, error } = await db
      .from('submissions')
      .update({
        answer_text: answerText,
        status: 'submitted',
        reviewed_at: null,
        updated_at: timestamp,
      })
      .eq('id', existing.id)
      .select('*')
      .single()
    if (error) {
      throw new Error(
        error.code === 'PGRST116' || error.code === '42501'
          ? 'Работа уже оценена или нет прав на изменение ответа.'
          : error.message,
      )
    }
    return data as Submission
  }

  const { data, error } = await db
    .from('submissions')
    .insert({
      assignment_id: assignmentId,
      student_id: profile.id,
      file_path: null,
      original_name: null,
      mime: null,
      size: null,
      answer_text: answerText,
      submitted_at: timestamp,
      status: 'submitted',
      version: 1,
      reviewed_at: null,
      file_deleted_at: null,
      updated_at: timestamp,
    })
    .select('*')
    .single()
  if (error) throw new Error(error.message)
  return data as Submission
}

async function attachExtraTeachers(
  assignments: ExtraAssignment[],
): Promise<ExtraAssignment[]> {
  if (!assignments.length) return assignments
  const teacherIds = [
    ...new Set(
      assignments
        .map((assignment) => assignment.created_by)
        .filter((id): id is string => Boolean(id)),
    ),
  ]
  if (!teacherIds.length) {
    return assignments.map((assignment) => ({ ...assignment, teacher_name: null }))
  }
  const { data, error } = await client()
    .from('profiles')
    .select('id, full_name')
    .in('id', teacherIds)
  if (error) throw new Error(error.message)
  const nameById = new Map(
    ((data ?? []) as Array<{ id: string; full_name: string }>).map((row) => [
      row.id,
      row.full_name,
    ]),
  )
  return assignments.map((assignment) => ({
    ...assignment,
    teacher_name: assignment.created_by ? nameById.get(assignment.created_by) ?? null : null,
  }))
}

export const supabaseBackend: Backend = {
  mode: 'supabase',

  auth: {
    async getProfile() {
      const { data } = await client().auth.getSession()
      if (!data.session?.user) return null
      try {
        const profile = await fetchProfile(data.session.user.id)
        return profile ? withLogin(profile, data.session.user.email) : null
      } catch {
        return null
      }
    },
    onAuthChange(callback) {
      const { data } = client().auth.onAuthStateChange((_event, session) => {
        if (!session?.user) {
          callback(null)
          return
        }
        fetchProfile(session.user.id)
          .then((profile) => callback(profile ? withLogin(profile, session.user.email) : null))
          .catch(() => callback(null))
      })
      return () => data.subscription.unsubscribe()
    },
    async signIn(login, password) {
      const raw = login.trim()
      const email = raw.includes('@') ? raw.toLowerCase() : `${raw.toLowerCase()}@diary.local`
      const { data, error } = await client().auth.signInWithPassword({ email, password })
      if (error) throw new Error(readableAuthError(error.message))
      if (!data.user) throw new Error('Не удалось войти')
      const profile = await fetchProfile(data.user.id)
      if (!profile) {
        await client().auth.signOut()
        throw new Error('Профиль не найден. Обратитесь к преподавателю.')
      }
      return withLogin(profile, data.user.email)
    },
    async signOut() {
      await client().auth.signOut()
    },
    async changePassword(currentPassword, newPassword) {
      const passwordError = validatePassword(newPassword)
      if (passwordError) throw new Error(passwordError)
      if (currentPassword === newPassword) {
        throw new Error('Новый пароль должен отличаться от текущего')
      }

      const db = client()
      const { data: userData, error: userError } = await db.auth.getUser()
      const userId = userData.user?.id
      const email = userData.user?.email
      if (userError || !userId || !email) {
        throw new Error('Сессия истекла — войдите заново')
      }
      const profile = await fetchProfile(userId)
      if (!profile) {
        throw new Error('Профиль не найден. Обратитесь к преподавателю.')
      }

      const { error: verifyError } = await db.auth.signInWithPassword({
        email,
        password: currentPassword,
      })
      if (verifyError) {
        throw new Error(
          /invalid login credentials/i.test(verifyError.message)
            ? 'Текущий пароль указан неверно'
            : readableAuthError(verifyError.message),
        )
      }

      const { error } = await db.auth.updateUser({ password: newPassword })
      if (error) throw new Error(readableAuthError(error.message))
    },
    async register(fullName, groupName): Promise<StudentCredentials> {
      const { data, error } = await client().functions.invoke('register', {
        body: { fullName, groupName },
      })
      if (error) {
        let message = error.message || 'Не удалось создать аккаунт'
        const context = (error as { context?: Response }).context
        if (context && typeof context.json === 'function') {
          try {
            const body = (await context.json()) as { error?: string }
            if (body?.error) message = body.error
          } catch {
            // ignore
          }
        }
        if (/Failed to send a request|not found|404/i.test(message)) {
          message =
            'Сервис регистрации не задеплоен. Задеплойте Edge Function «register» (см. README).'
        }
        throw new Error(message)
      }
      if (data?.error) throw new Error(data.error as string)
      return data as StudentCredentials
    },
    async registerTeacher(fullName, password): Promise<TeacherRegistration> {
      const { data, error } = await client().functions.invoke('register-teacher', {
        body: { fullName, password },
      })
      if (error) {
        let message = await edgeFunctionError(error, 'Не удалось создать кабинет преподавателя')
        if (/Failed to send a request|not found|404/i.test(message)) {
          message =
            'Сервис регистрации преподавателей не задеплоен. Задеплойте Edge Function «register-teacher» (см. README).'
        }
        throw new Error(message)
      }
      if (data?.error) throw new Error(data.error as string)
      const login = String(data?.login ?? '').trim()
      if (!login) throw new Error('Сервис регистрации не вернул логин')
      const profile = await supabaseBackend.auth.signIn(login, password)
      return { profile, login }
    },
    async resetStudentPassword(student, newPassword): Promise<PasswordResetResult> {
      await requireAdmin()
      const identifier = student.trim()
      if (!identifier) throw new Error('Введите логин студента')
      if (newPassword) {
        const passwordError = validatePassword(newPassword)
        if (passwordError) throw new Error(passwordError)
      }
      const { data, error } = await client().functions.invoke('reset-password', {
        body: { login: identifier, newPassword: newPassword || null },
      })
      if (error) {
        let message = await edgeFunctionError(error, 'Не удалось сбросить пароль')
        if (/Failed to send a request|not found|404/i.test(message)) {
          message =
            'Сервис сброса пароля не задеплоен. Задеплойте Edge Function «reset-password» (см. README).'
        }
        throw new Error(message)
      }
      if (data?.error) throw new Error(data.error as string)
      const result = data as PasswordResetResult
      if (!result?.login || !result.password) {
        throw new Error('Сервис сброса пароля вернул некорректный ответ')
      }
      return result
    },
  },

  disciplines: {
    async list(): Promise<Discipline[]> {
      const { data, error } = await client()
        .from('discipline_catalog')
        .select('id, name, group_name, teacher_id, teacher_name, created_at')
        .order('group_name')
        .order('name')
      if (error) throw new Error(error.message)
      const list = (data ?? []) as Discipline[]

      const profile = await requireProfile()
      if (list.length === 0) return list

      const ids = list.map((discipline) => discipline.id)
      const assignments: { id: string; discipline_id: string | null }[] = []
      for (const idChunk of chunk(ids, 100)) {
        const { data: assignmentRows, error: assignmentsError } = await client()
          .from('assignments')
          .select('id, discipline_id')
          .in('discipline_id', idChunk)
        if (assignmentsError) throw new Error(assignmentsError.message)
        assignments.push(...((assignmentRows ?? []) as typeof assignments))
      }

      const stats = new Map<string, { graded: number; new: number }>()
      for (const discipline of list) stats.set(discipline.id, { graded: 0, new: 0 })

      if (profile.role === 'student') {
        const { data: submissionRows, error: submissionsError } = await client()
          .from('submissions')
          .select('assignment_id, grade')
          .eq('student_id', profile.id)
        if (submissionsError) throw new Error(submissionsError.message)
        const submissions = (submissionRows ?? []) as {
          assignment_id: string
          grade: number | null
        }[]

        const disciplineByAssignment = new Map<string, string>()
        const submittedIds = new Set(
          submissions.map((submission) => submission.assignment_id),
        )
        for (const assignment of assignments) {
          if (!assignment.discipline_id) continue
          const item = stats.get(assignment.discipline_id)
          if (!item) continue
          disciplineByAssignment.set(assignment.id, assignment.discipline_id)
          if (!submittedIds.has(assignment.id)) item.new += 1
        }
        for (const submission of submissions) {
          const disciplineId = disciplineByAssignment.get(submission.assignment_id)
          if (!disciplineId || submission.grade == null) continue
          const item = stats.get(disciplineId)
          if (item) item.graded += 1
        }
      } else {
        const submissionsByAssignment = new Map<string, { grade: number | null }[]>()
        for (const idChunk of chunk(
          assignments.map((assignment) => assignment.id),
          100,
        )) {
          const { data: submissionRows, error: submissionsError } = await client()
            .from('submissions')
            .select('assignment_id, grade')
            .in('assignment_id', idChunk)
          if (submissionsError) throw new Error(submissionsError.message)
          for (const submission of (submissionRows ?? []) as {
            assignment_id: string
            grade: number | null
          }[]) {
            const bucket = submissionsByAssignment.get(submission.assignment_id) ?? []
            bucket.push({ grade: submission.grade })
            submissionsByAssignment.set(submission.assignment_id, bucket)
          }
        }

        for (const assignment of assignments) {
          if (!assignment.discipline_id) continue
          const item = stats.get(assignment.discipline_id)
          if (!item) continue
          const submissions = submissionsByAssignment.get(assignment.id) ?? []
          if (
            submissions.length > 0 &&
            submissions.every((submission) => submission.grade != null)
          ) {
            item.graded += 1
          } else {
            item.new += 1
          }
        }
      }

      return list.map((discipline) => ({
        ...discipline,
        stats: stats.get(discipline.id) ?? { graded: 0, new: 0 },
      }))
    },
    async create(input: NewDiscipline): Promise<Discipline> {
      const admin = await requireAdmin()
      const name = input.name.trim().replace(/\s+/g, ' ')
      const groupName = input.groupName.trim()
      if (!name || name.length > 150) {
        throw new Error('Название дисциплины должно быть длиной от 1 до 150 символов')
      }
      const { data, error } = await client()
        .from('disciplines')
        .insert({
          name,
          group_name: groupName,
          teacher_id: admin.id,
        })
        .select('id, name, group_name, teacher_id, created_at')
        .single()
      if (error) {
        throw new Error(
          error.code === '23505'
            ? 'Такая дисциплина уже есть у этой группы'
            : error.message,
        )
      }
      return { ...(data as Omit<Discipline, 'teacher_name'>), teacher_name: admin.full_name }
    },
    async remove(id: string) {
      const admin = await requireAdmin()
      await loadOwnedDiscipline(id, admin.id)
      const db = client()

      const { data: assignments, error: assignmentsError } = await db
        .from('assignments')
        .select('id')
        .eq('discipline_id', id)
      if (assignmentsError) throw new Error(assignmentsError.message)
      const assignmentIds = (assignments ?? []).map((row: { id: string }) => row.id)

      const paths = new Set<string>()
      const attachmentPaths = new Set<string>()
      if (assignmentIds.length) {
        for (const ids of chunk(assignmentIds, 100)) {
          const { data: attachments, error: attachmentsError } = await db
            .from('assignment_attachments')
            .select('file_path')
            .in('assignment_id', ids)
          if (attachmentsError) throw new Error(attachmentsError.message)
          for (const attachment of (attachments ?? []) as { file_path: string }[]) {
            if (attachment.file_path) attachmentPaths.add(attachment.file_path)
          }

          const { data: submissions, error: submissionsError } = await db
            .from('submissions')
            .select('id, file_path')
            .in('assignment_id', ids)
          if (submissionsError) throw new Error(submissionsError.message)
          const submissionIds: string[] = []
          for (const submission of (submissions ?? []) as {
            id: string
            file_path: string | null
          }[]) {
            submissionIds.push(submission.id)
            if (submission.file_path) paths.add(submission.file_path)
          }
          for (const submissionIdsChunk of chunk(submissionIds, 100)) {
            const { data: versions, error: versionsError } = await db
              .from('submission_versions')
              .select('file_path')
              .in('submission_id', submissionIdsChunk)
            if (versionsError) throw new Error(versionsError.message)
            for (const version of (versions ?? []) as { file_path: string | null }[]) {
              if (version.file_path) paths.add(version.file_path)
            }
          }
        }
      }

      // Сначала удаляем файлы, пока строки сдач ещё существуют: Storage-политика
      // проверяет путь через submissions/submission_versions.
      for (const pathChunk of chunk([...paths], 100)) {
        if (!pathChunk.length) continue
        const { error: storageError } = await db.storage.from('submissions').remove(pathChunk)
        if (storageError) throw new Error(storageError.message)
      }
      for (const pathChunk of chunk([...attachmentPaths], 100)) {
        if (!pathChunk.length) continue
        const { error: storageError } = await db
          .storage.from('assignment_files')
          .remove(pathChunk)
        if (storageError) throw new Error(storageError.message)
      }

      const { error } = await db.from('disciplines').delete().eq('id', id)
      if (error) throw new Error(error.message)
    },
  },

  profiles: {
    async getTeacher(id: string): Promise<Profile | null> {
      const { data, error } = await client()
        .from('teacher_profiles')
        .select(
          'id, full_name, avatar_path, contact_email, phone, bio, birthday_md, avatar_frame, accent_color, avatar_emoji, card_pattern, profile_cover, profile_cover_path, profile_cover_zoom, profile_cover_x, profile_cover_y, page_background, created_at',
        )
        .eq('id', id)
        .maybeSingle()
      if (error) throw new Error(error.message)
      if (!data) return null
      const row = data as Omit<ProfileRow, 'role' | 'group_name'>
      return {
        id: row.id,
        role: 'admin',
        full_name: row.full_name,
        group_name: null,
        created_at: row.created_at,
        avatar_url: avatarPublicUrl(row.avatar_path),
        contact_email: row.contact_email,
        phone: row.phone,
        bio: row.bio,
        birthday_md: row.birthday_md,
        avatar_frame: row.avatar_frame,
        accent_color: row.accent_color,
        avatar_emoji: row.avatar_emoji,
        card_pattern: row.card_pattern,
        profile_cover: row.profile_cover,
        profile_cover_url: avatarPublicUrl(row.profile_cover_path),
        profile_cover_zoom: row.profile_cover_zoom,
        profile_cover_x: row.profile_cover_x,
        profile_cover_y: row.profile_cover_y,
        page_background: row.page_background,
      }
    },
    async getStudent(id: string): Promise<Profile | null> {
      await requireProfile()
      const { data, error } = await client()
        .from('profiles')
        .select(PROFILE_SELECT)
        .eq('id', id)
        .eq('role', 'student')
        .maybeSingle()
      if (error) throw new Error(error.message)
      return data ? mapProfile(data as ProfileRow) : null
    },
    async updateFullName(fullName: string): Promise<Profile> {
      const user = await requireProfile()
      const value = normalizeFullName(fullName)
      const message = validateFullName(value)
      if (message) throw new Error(message)
      const { data, error } = await client()
        .from('profiles')
        .update({ full_name: value })
        .eq('id', user.id)
        .select(PROFILE_SELECT)
        .single()
      if (error) {
        if (error.code === '23505') {
          throw new Error('Студент с таким ФИО уже есть в этой группе')
        }
        throw new Error(error.message)
      }
      return { ...mapProfile(data as ProfileRow), login: user.login }
    },
    async updateMine(input: ProfileInput): Promise<Profile> {
      const user = await requireProfile()
      const value = normalizeProfile(input)
      const message = validateProfile(value)
      if (message) throw new Error(message)
      if (Object.keys(value).length === 0) {
        const current = await fetchProfile(user.id)
        if (!current) throw new Error('Профиль не найден')
        return { ...current, login: user.login }
      }
      // Патч: отправляем только переданные поля, чтобы разные формы
      // профиля не затирали изменения друг друга.
      const { data, error } = await client()
        .from('profiles')
        .update(value)
        .eq('id', user.id)
        .select(PROFILE_SELECT)
        .single()
      if (error) throw new Error(error.message)
      return { ...mapProfile(data as ProfileRow), login: user.login }
    },
    async uploadAvatar(file: File): Promise<Profile> {
      const user = await requireProfile()
      const db = client()
      const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg'
      const path = `${user.id}/${crypto.randomUUID()}.${ext}`
      const { error: uploadError } = await db.storage.from('avatars').upload(path, file, {
        contentType: file.type,
        upsert: false,
      })
      if (uploadError) throw new Error(uploadError.message)

      const { data: old } = await db
        .from('profiles')
        .select('avatar_path')
        .eq('id', user.id)
        .maybeSingle()

      const { data, error } = await db
        .from('profiles')
        .update({ avatar_path: path })
        .eq('id', user.id)
        .select(PROFILE_SELECT)
        .single()
      if (error) {
        await db.storage.from('avatars').remove([path])
        throw new Error(error.message)
      }

      const oldPath = (old as { avatar_path: string | null } | null)?.avatar_path ?? null
      if (oldPath && oldPath !== path) {
        await db.storage.from('avatars').remove([oldPath])
      }
      return { ...mapProfile(data as ProfileRow), login: user.login }
    },
    async removeAvatar(): Promise<Profile> {
      const user = await requireProfile()
      const db = client()
      const { data: old } = await db
        .from('profiles')
        .select('avatar_path')
        .eq('id', user.id)
        .maybeSingle()
      const oldPath = (old as { avatar_path: string | null } | null)?.avatar_path ?? null

      const { data, error } = await db
        .from('profiles')
        .update({ avatar_path: null })
        .eq('id', user.id)
        .select(PROFILE_SELECT)
        .single()
      if (error) throw new Error(error.message)
      if (oldPath) await db.storage.from('avatars').remove([oldPath])
      return { ...mapProfile(data as ProfileRow), login: user.login }
    },
    async uploadCover(file: File): Promise<Profile> {
      const user = await requireProfile()
      const db = client()
      const ext = file.type === 'image/png' ? 'png' : file.type === 'image/webp' ? 'webp' : 'jpg'
      const path = `${user.id}/cover-${crypto.randomUUID()}.${ext}`
      const { error: uploadError } = await db.storage.from('avatars').upload(path, file, {
        contentType: file.type,
        upsert: false,
      })
      if (uploadError) throw new Error(uploadError.message)

      const { data: old } = await db
        .from('profiles')
        .select('profile_cover_path')
        .eq('id', user.id)
        .maybeSingle()

      const { data, error } = await db
        .from('profiles')
        .update({ profile_cover_path: path })
        .eq('id', user.id)
        .select(PROFILE_SELECT)
        .single()
      if (error) {
        await db.storage.from('avatars').remove([path])
        throw new Error(error.message)
      }

      const oldPath = (old as { profile_cover_path: string | null } | null)?.profile_cover_path ?? null
      if (oldPath && oldPath !== path) {
        await db.storage.from('avatars').remove([oldPath])
      }
      return { ...mapProfile(data as ProfileRow), login: user.login }
    },
    async removeCover(): Promise<Profile> {
      const user = await requireProfile()
      const db = client()
      const { data: old } = await db
        .from('profiles')
        .select('profile_cover_path')
        .eq('id', user.id)
        .maybeSingle()
      const oldPath = (old as { profile_cover_path: string | null } | null)?.profile_cover_path ?? null

      const { data, error } = await db
        .from('profiles')
        .update({ profile_cover_path: null })
        .eq('id', user.id)
        .select(PROFILE_SELECT)
        .single()
      if (error) throw new Error(error.message)
      if (oldPath) await db.storage.from('avatars').remove([oldPath])
      return { ...mapProfile(data as ProfileRow), login: user.login }
    },
  },

  groups: {
    async list(): Promise<Group[]> {
      const { data, error } = await client()
        .from('groups')
        .select('name, created_at')
        .order('name')
      if (error) throw new Error(error.message)
      return (data ?? []) as Group[]
    },
    async create(name: string) {
      const trimmed = name.trim()
      if (!trimmed || trimmed.length > 20) {
        throw new Error('Название группы должно быть длиной от 1 до 20 символов')
      }
      const { data, error } = await client()
        .from('groups')
        .insert({ name: trimmed })
        .select('name, created_at')
        .single()
      if (error) {
        throw new Error(error.code === '23505' ? 'Такая группа уже существует' : error.message)
      }
      return data as Group
    },
    async rename(oldName: string, newName: string) {
      const { error } = await client().rpc('rename_group', { p_old: oldName, p_new: newName })
      if (error) throw new Error(error.message)
    },
    async remove(name: string) {
      const { error } = await client().rpc('delete_group', { p_name: name })
      if (error) throw new Error(error.message)
    },
  },

  async students(groupName: string) {
    const { data, error } = await client()
      .from('profiles')
      .select(
        'id, role, full_name, group_name, created_at, avatar_path, contact_email, phone, bio, birthday_md, avatar_frame, avatar_emoji',
      )
      .eq('group_name', groupName)
      .eq('role', 'student')
      .order('full_name')
    if (error) throw new Error(error.message)
    return ((data ?? []) as Array<
      Pick<
        ProfileRow,
        'id' | 'role' | 'full_name' | 'group_name' | 'created_at' | 'avatar_path' | 'contact_email' | 'phone' | 'bio' | 'birthday_md' | 'avatar_frame' | 'avatar_emoji'
      >
    >).map((row) => ({
      id: row.id,
      role: row.role,
      full_name: row.full_name,
      group_name: row.group_name,
      created_at: row.created_at,
      avatar_url: avatarPublicUrl(row.avatar_path),
      contact_email: row.contact_email,
      phone: row.phone,
      bio: row.bio,
      birthday_md: row.birthday_md,
      avatar_frame: row.avatar_frame,
      avatar_emoji: row.avatar_emoji,
    }))
  },

  async removeStudent(studentId: string) {
    await requireAdmin()
    const { data, error } = await client().functions.invoke('delete-student', {
      body: { studentId },
    })
    if (error) {
      let message = await edgeFunctionError(error, 'Не удалось удалить студента')
      if (/Failed to send a request|not found|404/i.test(message)) {
        message =
          'Сервис удаления студентов не задеплоен. Задеплойте Edge Function «delete-student» (см. README).'
      }
      throw new Error(message)
    }
    if (data?.error) throw new Error(data.error as string)
  },

  assignments: {
    async list(disciplineId: string) {
      const { data, error } = await client()
        .from('assignments')
        .select('*')
        .eq('discipline_id', disciplineId)
        .order('assigned_date')
        .order('lesson_number')
      if (error) throw new Error(error.message)
      const assignments = (data ?? []) as Assignment[]
      const attachments = await loadAssignmentAttachments(
        assignments.map((assignment) => assignment.id),
      )
      return withAttachments(assignments, attachments)
    },
    async create(input: NewAssignment) {
      const admin = await requireAdmin()
      const discipline = await loadOwnedDiscipline(input.discipline_id, admin.id)
      const { data, error } = await client()
        .from('assignments')
        .insert({
          discipline_id: discipline.id,
          title: input.title.trim(),
          description: input.description.trim(),
          group_name: discipline.group_name,
          subject: discipline.name,
          grade_type: input.grade_type || 'stars',
          assigned_date: input.assigned_date,
          lesson_number: input.lesson_number,
          due_at: input.due_at || null,
        })
        .select('*')
        .single()
      if (error) throw new Error(error.message)
      return { ...(data as Assignment), attachments: [] }
    },
    async update(id: string, input: NewAssignment) {
      const admin = await requireAdmin()
      const discipline = await loadOwnedDiscipline(input.discipline_id, admin.id)
      const { data, error } = await client()
        .from('assignments')
        .update({
          discipline_id: discipline.id,
          title: input.title.trim(),
          description: input.description.trim(),
          group_name: discipline.group_name,
          subject: discipline.name,
          grade_type: input.grade_type || 'stars',
          assigned_date: input.assigned_date,
          lesson_number: input.lesson_number,
          due_at: input.due_at || null,
        })
        .eq('id', id)
        .select('*')
        .single()
      if (error) throw new Error(error.message)
      const assignment = data as Assignment
      const attachments = await loadAssignmentAttachments([assignment.id])
      return { ...assignment, attachments: attachments.get(assignment.id) ?? [] }
    },
    async remove(id: string) {
      await requireAdmin()
      const db = client()
      const { data: submissions, error: submissionsError } = await db
        .from('submissions')
        .select('id, file_path')
        .eq('assignment_id', id)
      if (submissionsError) throw new Error(submissionsError.message)

      const submissionIds = (submissions ?? []).map((s: { id: string }) => s.id)
      const paths = (submissions ?? [])
        .map((s: { file_path: string | null }) => s.file_path)
        .filter((p): p is string => Boolean(p))

      // История версий удаляется каскадно вместе со сдачами, поэтому пути
      // нужно собрать до удаления задания.
      if (submissionIds.length) {
        const { data: versions } = await db
          .from('submission_versions')
          .select('file_path')
          .in('submission_id', submissionIds)
        for (const version of (versions ?? []) as { file_path: string }[]) {
          if (version.file_path) paths.push(version.file_path)
        }
      }

      // Сначала удаляем объекты, пока строки сдач и версий ещё существуют:
      // политика Storage проверяет путь по этим строкам. Если удалить задание
      // первым, каскад уберёт строки и файлы навсегда останутся в бакете.
      const uniquePaths = [...new Set(paths)].filter(Boolean)
      if (uniquePaths.length) {
        const { error: storageError } = await db.storage.from('submissions').remove(uniquePaths)
        if (storageError) throw new Error(storageError.message)
      }

      const { data: attachments, error: attachmentsError } = await db
        .from('assignment_attachments')
        .select('file_path')
        .eq('assignment_id', id)
      if (attachmentsError) throw new Error(attachmentsError.message)
      const attachmentPaths = (attachments ?? [])
        .map((attachment: { file_path: string }) => attachment.file_path)
        .filter(Boolean)
      if (attachmentPaths.length) {
        const { error: storageError } = await db
          .storage.from('assignment_files')
          .remove(attachmentPaths)
        if (storageError) throw new Error(storageError.message)
      }

      const { error } = await db.from('assignments').delete().eq('id', id)
      if (error) throw new Error(error.message)
    },
  },

  assignmentFiles: {
    async upload(assignmentId, files) {
      const admin = await requireAdmin()
      if (!files.length) return []
      const db = client()
      const { data: assignment, error: assignmentError } = await db
        .from('assignments')
        .select('id, discipline_id')
        .eq('id', assignmentId)
        .maybeSingle()
      if (assignmentError) throw new Error(assignmentError.message)
      if (!assignment?.discipline_id) throw new Error('Задание не найдено')
      await loadOwnedDiscipline(assignment.discipline_id, admin.id)

      const { data: existing, error: existingError } = await db
        .from('assignment_attachments')
        .select('size')
        .eq('assignment_id', assignmentId)
      if (existingError) throw new Error(existingError.message)
      const existingTotal = ((existing ?? []) as { size: number }[]).reduce(
        (sum, item) => sum + Number(item.size),
        0,
      )
      const incomingTotal = files.reduce((sum, file) => sum + file.size, 0)
      if (existingTotal + incomingTotal > ASSIGNMENT_FILES_LIMIT) {
        throw new Error('Общий размер файлов задания не должен превышать 10 МБ')
      }
      for (const file of files) {
        const message = validateFile(file, ASSIGNMENT_FILES_LIMIT)
        if (message) throw new Error(message)
      }

      const created: AssignmentAttachment[] = []
      const uploadedPaths: string[] = []
      try {
        for (const file of files) {
          const ext = extensionOf(file.name)
          const path = `${assignmentId}/${crypto.randomUUID()}${ext ? `.${ext}` : ''}`
          const mime = safeMime(file)
          const { error: uploadError } = await db.storage
            .from('assignment_files')
            .upload(path, file, { contentType: mime, upsert: false })
          if (uploadError) throw new Error(uploadError.message)
          uploadedPaths.push(path)

          const { data, error: insertError } = await db
            .from('assignment_attachments')
            .insert({
              assignment_id: assignmentId,
              file_path: path,
              original_name: sanitizeFileName(file.name),
              mime,
              size: file.size,
              uploaded_by: admin.id,
            })
            .select(ATTACHMENT_SELECT)
            .single()
          if (insertError) throw new Error(insertError.message)
          created.push(data as AssignmentAttachment)
        }
        return created
      } catch (err) {
        if (created.length) {
          await db
            .from('assignment_attachments')
            .delete()
            .in('id', created.map((item) => item.id))
        }
        if (uploadedPaths.length) {
          await db.storage.from('assignment_files').remove(uploadedPaths)
        }
        throw err
      }
    },
    async remove(attachmentId) {
      const admin = await requireAdmin()
      const db = client()
      const { data: attachment, error } = await db
        .from('assignment_attachments')
        .select('id, assignment_id, file_path')
        .eq('id', attachmentId)
        .maybeSingle()
      if (error) throw new Error(error.message)
      if (!attachment) return

      const { data: assignment, error: assignmentError } = await db
        .from('assignments')
        .select('discipline_id')
        .eq('id', attachment.assignment_id)
        .maybeSingle()
      if (assignmentError) throw new Error(assignmentError.message)
      if (!assignment?.discipline_id) throw new Error('Задание не найдено')
      await loadOwnedDiscipline(assignment.discipline_id, admin.id)

      const { error: storageError } = await db
        .storage.from('assignment_files')
        .remove([attachment.file_path])
      if (storageError) throw new Error(storageError.message)
      const { error: deleteError } = await db
        .from('assignment_attachments')
        .delete()
        .eq('id', attachmentId)
      if (deleteError) throw new Error(deleteError.message)
    },
    async blob(path) {
      const url = await supabaseBackend.assignmentFiles.url(path)
      const response = await fetch(url)
      if (!response.ok) throw new Error('Не удалось скачать файл задания')
      return response.blob()
    },
    async url(path) {
      const { data, error } = await client()
        .storage.from('assignment_files')
        .createSignedUrl(path, 60 * 30)
      if (error || !data?.signedUrl) {
        throw new Error(error?.message || 'Не удалось получить ссылку на файл задания')
      }
      return data.signedUrl
    },
    async download(path, name) {
      downloadBlob(await supabaseBackend.assignmentFiles.blob(path), name)
    },
  },

  async journal(disciplineId: string): Promise<JournalData> {
    await requireProfile()
    const db = client()
    const { data: discipline, error: disciplineError } = await db
      .from('disciplines')
      .select('id, name, group_name, teacher_id')
      .eq('id', disciplineId)
      .maybeSingle()
    if (disciplineError) throw new Error(disciplineError.message)
    if (!discipline) throw new Error('Дисциплина не найдена')
    const group = (discipline as { group_name: string }).group_name

    const [studentsResult, assignmentsResult] = await Promise.all([
      db
        .from('profiles')
        .select(
          'id, role, full_name, group_name, created_at, avatar_path, contact_email, phone, bio, birthday_md, avatar_frame, avatar_emoji',
        )
        .eq('group_name', group)
        .eq('role', 'student')
        .order('full_name'),
      db
        .from('assignments')
        .select('*')
        .eq('discipline_id', disciplineId)
        .order('assigned_date')
        .order('lesson_number'),
    ])
    if (studentsResult.error) throw new Error(studentsResult.error.message)
    if (assignmentsResult.error) throw new Error(assignmentsResult.error.message)

    const assignments = (assignmentsResult.data ?? []) as Assignment[]
    const assignmentIds = assignments.map((a) => a.id)
    const attachmentMap = await loadAssignmentAttachments(assignmentIds)
    let entries: JournalData['entries'] = []
    if (assignmentIds.length) {
      const { data, error } = await db
        .from('journal_entries')
        .select('submission_id, assignment_id, student_id, grade, status, submitted_at')
        .in('assignment_id', assignmentIds)
      if (error) throw new Error(error.message)
      const rows = (data ?? []) as Array<
        Omit<JournalData['entries'][number], 'annotation_count'>
      >
      entries = rows.map((row) => ({ ...row, annotation_count: 0 }))

      // RLS отдаёт студенту только его замечания, преподавателю — все.
      const submissionIds = rows
        .map((row) => row.submission_id)
        .filter((id): id is string => Boolean(id))
      if (submissionIds.length) {
        const counts = new Map<string, number>()
        const pendingAppeals = new Set<string>()
        // Режем длинный список id на части, чтобы не упереться в лимит длины URL.
        for (let index = 0; index < submissionIds.length; index += 100) {
          const chunk = submissionIds.slice(index, index + 100)
          const [versionsResult, annotationsResult, appealsResult] = await Promise.all([
            db
              .from('submission_versions')
              .select('submission_id, created_at')
              .in('submission_id', chunk),
            db
              .from('annotations')
              .select('submission_id, created_at')
              .in('submission_id', chunk),
            db
              .from('grade_appeals')
              .select('submission_id')
              .eq('status', 'pending')
              .in('submission_id', chunk),
          ])
          if (versionsResult.error) throw new Error(versionsResult.error.message)
          if (annotationsResult.error) throw new Error(annotationsResult.error.message)
          if (appealsResult.error) throw new Error(appealsResult.error.message)
          for (const appeal of (appealsResult.data ?? []) as { submission_id: string }[]) {
            pendingAppeals.add(appeal.submission_id)
          }

          const latestVersion = new Map<string, number>()
          for (const version of (versionsResult.data ?? []) as {
            submission_id: string
            created_at: string
          }[]) {
            const time = new Date(version.created_at).getTime()
            if (Number.isNaN(time)) continue
            const current = latestVersion.get(version.submission_id) ?? 0
            if (time > current) latestVersion.set(version.submission_id, time)
          }

          // «Исправить» показываем только для замечаний, оставленных после
          // последней загруженной версии. Новая версия автоматически снимает статус.
          for (const annotation of (annotationsResult.data ?? []) as {
            submission_id: string
            created_at: string
          }[]) {
            const time = new Date(annotation.created_at).getTime()
            const versionTime = latestVersion.get(annotation.submission_id) ?? 0
            if (Number.isNaN(time) || time > versionTime) {
              counts.set(annotation.submission_id, (counts.get(annotation.submission_id) ?? 0) + 1)
            }
          }
        }
        entries = entries.map((entry) => ({
          ...entry,
          annotation_count:
            entry.grade == null && entry.submission_id
              ? counts.get(entry.submission_id) ?? 0
              : 0,
          appeal_pending: Boolean(
            entry.submission_id && pendingAppeals.has(entry.submission_id),
          ),
        }))
      }
    }

    return {
      assignments: withAttachments(assignments, attachmentMap),
      students: ((studentsResult.data ?? []) as Array<
        Pick<
          ProfileRow,
          | 'id'
          | 'role'
          | 'full_name'
          | 'group_name'
          | 'created_at'
          | 'avatar_path'
          | 'contact_email'
          | 'phone'
          | 'bio'
          | 'birthday_md'
          | 'avatar_frame'
          | 'avatar_emoji'
        >
      >).map((row) => ({
        id: row.id,
        role: row.role,
        full_name: row.full_name,
        group_name: row.group_name,
        created_at: row.created_at,
        avatar_url: avatarPublicUrl(row.avatar_path),
        contact_email: row.contact_email,
        phone: row.phone,
        bio: row.bio,
        birthday_md: row.birthday_md,
        avatar_frame: row.avatar_frame,
        avatar_emoji: row.avatar_emoji,
      })),
      entries,
    }
  },

  submissions: {
    async mine() {
      const profile = await requireStudent()
      const { data, error } = await client()
        .from('submissions')
        .select('*')
        .eq('student_id', profile.id)
        .order('submitted_at', { ascending: false })
      if (error) throw new Error(error.message)
      const submissions = (data ?? []) as Submission[]
      const files = await loadSubmissionFiles(submissions.map((submission) => submission.id))
      return withSubmissionFiles(submissions, files)
    },
    async list(disciplineId: string, filters: SubmissionFilters = {}): Promise<WorkRow[]> {
      const admin = await requireAdmin()
      const discipline = await loadOwnedDiscipline(disciplineId, admin.id)
      const db = client()
      const [assignmentsResult, studentsResult] = await Promise.all([
        db.from('assignments').select('*').eq('discipline_id', disciplineId),
        db
          .from('profiles')
          .select(
            'id, full_name, group_name, role, avatar_path, avatar_frame, avatar_emoji, birthday_md',
          )
          .eq('group_name', discipline.group_name)
          .eq('role', 'student'),
      ])
      if (assignmentsResult.error) throw new Error(assignmentsResult.error.message)
      if (studentsResult.error) throw new Error(studentsResult.error.message)

      const assignments = (assignmentsResult.data ?? []) as Assignment[]
      const assignmentById = new Map(assignments.map((a) => [a.id, a]))
      const studentById = new Map<string, WorkRow['student']>()
      for (const row of ((studentsResult.data ?? []) as Array<{
        id: string
        full_name: string
        group_name: string | null
        avatar_path: string | null
        avatar_frame: string | null
        avatar_emoji: string | null
        birthday_md: string | null
      }>)) {
        studentById.set(row.id, {
          id: row.id,
          full_name: row.full_name,
          group_name: row.group_name,
          avatar_url: avatarPublicUrl(row.avatar_path),
          avatar_frame: row.avatar_frame,
          avatar_emoji: row.avatar_emoji,
          birthday_md: row.birthday_md,
        })
      }
      const assignmentIds = filters.assignmentId ? [filters.assignmentId] : assignments.map((a) => a.id)
      if (!assignmentIds.length) return []

      let query = db
        .from('submissions')
        .select('*')
        .in('assignment_id', assignmentIds)
        .order('submitted_at', { ascending: false })
      if (filters.studentId) query = query.eq('student_id', filters.studentId)
      const { data, error } = await query
      if (error) throw new Error(error.message)

      const submissions = (data ?? []) as Submission[]
      const filesBySubmission = await loadSubmissionFiles(
        submissions.map((submission) => submission.id),
      )
      const rows: (WorkRow | null)[] = submissions.map((submission) => {
        const assignment = assignmentById.get(submission.assignment_id)
        const student = studentById.get(submission.student_id)
        if (!assignment || !student) return null
        return {
          submission: {
            ...submission,
            files: filesBySubmission.get(submission.id) ?? [],
          },
          assignment,
          student: {
            id: student.id,
            full_name: student.full_name,
            group_name: student.group_name,
            avatar_url: student.avatar_url,
            avatar_frame: student.avatar_frame,
            avatar_emoji: student.avatar_emoji,
            birthday_md: student.birthday_md,
          },
        }
      })
      return rows.filter((row): row is WorkRow => row !== null)
    },
    async get(id: string) {
      const { data, error } = await client().from('submissions').select('*').eq('id', id).single()
      if (error) throw new Error(error.message)
      const submission = data as Submission
      const files = await loadSubmissionFiles([submission.id])
      return withSubmissionFiles([submission], files)[0]
    },
    async upload(assignmentId, files, onProgress, answerText) {
      const profile = await requireStudent()
      return storeSubmission(profile, assignmentId, files, onProgress, answerText)
    },
    async replace(submissionId, files, onProgress, answerText) {
      const profile = await requireStudent()
      const { data: submission, error } = await client()
        .from('submissions')
        .select('*')
        .eq('id', submissionId)
        .maybeSingle()
      if (error) throw new Error(error.message)
      if (!submission) throw new Error('Работа не найдена')
      if (submission.student_id !== profile.id) throw new Error('Это чужая работа')
      return storeSubmission(profile, submission.assignment_id, files, onProgress, answerText)
    },
    async submitText(assignmentId: string, text: string) {
      const profile = await requireStudent()
      return storeTextSubmission(profile, assignmentId, text)
    },
    async setGrade(
      submissionId: string,
      grade: number | null,
      options: { deleteFiles?: boolean } = {},
    ) {
      const admin = await requireAdmin()
      const { data: submission, error: submissionError } = await client()
        .from('submissions')
        .select('assignment_id, grade')
        .eq('id', submissionId)
        .single()
      if (submissionError) throw new Error(submissionError.message)
      const { data: assignment, error: assignmentError } = await client()
        .from('assignments')
        .select('grade_type, discipline_id')
        .eq('id', (submission as { assignment_id: string }).assignment_id)
        .single()
      if (assignmentError) throw new Error(assignmentError.message)
      const disciplineId = (assignment as { discipline_id: string | null }).discipline_id
      if (!disciplineId) throw new Error('Задание не привязано к дисциплине')
      await loadOwnedDiscipline(disciplineId, admin.id)

      const message = validateGrade(
        (assignment as { grade_type: string | null }).grade_type,
        grade,
      )
      if (message) throw new Error(message)

      // Блокируем только первую оценку. Если оценка уже стоит, преподаватель
      // может её изменить или снять, даже если замечания остались.
      if (grade != null && (submission as { grade: number | null }).grade == null) {
        const { data: lastVersion, error: versionError } = await client()
          .from('submission_versions')
          .select('created_at')
          .eq('submission_id', submissionId)
          .order('created_at', { ascending: false })
          .limit(1)
          .maybeSingle()
        if (versionError) throw new Error(versionError.message)

        let annotationQuery = client()
          .from('annotations')
          .select('id', { count: 'exact', head: true })
          .eq('submission_id', submissionId)
        const latestVersionAt = (lastVersion as { created_at?: string } | null)?.created_at
        if (latestVersionAt) {
          annotationQuery = annotationQuery.gt('created_at', latestVersionAt)
        }
        const { count, error: annotationError } = await annotationQuery
        if (annotationError) throw new Error(annotationError.message)
        if ((count ?? 0) > 0) {
          throw new Error(
            'Сначала исправьте замечания: пока они активны, оценку ставить нельзя',
          )
        }
      }

      const { data, error } = await client()
        .from('submissions')
        .update({
          grade,
          status: grade != null ? 'reviewed' : 'submitted',
          reviewed_at: grade != null ? new Date().toISOString() : null,
        })
        .eq('id', submissionId)
        .select('*')
        .single()
      if (error) throw new Error(error.message)
      let updated = data as Submission

      if (grade != null && options.deleteFiles) {
        const deleted = await deleteFilesForSubmission(submissionId)
        if (deleted) {
          const { data: refreshed, error: refreshError } = await client()
            .from('submissions')
            .select('*')
            .eq('id', submissionId)
            .single()
          if (refreshError) throw new Error(refreshError.message)
          const files = await loadSubmissionFiles([submissionId])
          updated = withSubmissionFiles([refreshed as Submission], files)[0]
        }
      }
      return updated
    },
    async markSubmitted(assignmentId: string, studentId: string) {
      await requireAdmin()
      const { data, error } = await client()
        .from('submissions')
        .insert({
          assignment_id: assignmentId,
          student_id: studentId,
          status: 'submitted',
          version: 1,
        })
        .select('*')
        .single()
      if (error) {
        if (error.code === '23505') {
          const { data: existing, error: existingError } = await client()
            .from('submissions')
            .select('*')
            .eq('assignment_id', assignmentId)
            .eq('student_id', studentId)
            .single()
          if (existingError) throw new Error(existingError.message)
          return existing as Submission
        }
        throw new Error(error.message)
      }
      return data as Submission
    },
    async remove(submissionId: string) {
      const profile = await requireProfile()
      const db = client()
      const { data, error: loadError } = await db
        .from('submissions')
        .select('file_path, student_id, grade')
        .eq('id', submissionId)
        .maybeSingle()
      if (loadError) throw new Error(loadError.message)
      if (!data) throw new Error('Работа не найдена')

      // Студент может удалить только свою ещё не оценённую работу.
      if (profile.role === 'student') {
        if (data.student_id !== profile.id) throw new Error('Это чужая работа')
        if (data.grade != null) throw new Error('Оценённую работу удалить нельзя')
      }
      const currentPath = (data as { file_path: string | null }).file_path

      // Сначала собираем файлы всех версий, иначе после каскадного удаления
      // строк узнать их пути будет уже нельзя, и объекты останутся в бакете.
      const [versions, files] = await Promise.all([
        db
          .from('submission_versions')
          .select('file_path')
          .eq('submission_id', submissionId),
        db.from('submission_files').select('file_path').eq('submission_id', submissionId),
      ])
      const paths = [
        ...(currentPath ? [currentPath] : []),
        ...((versions.data ?? []) as { file_path: string }[]).map(
          (version) => version.file_path,
        ),
        ...((files.error ? [] : (files.data ?? [])) as { file_path: string }[]).map(
          (file) => file.file_path,
        ),
      ]

      const uniquePaths = [...new Set(paths)].filter(Boolean)

      if (profile.role === 'student') {
        // Удаление строки делаем через security definer-функцию: прямой DELETE
        // под RLS может молча не сработать, и сдача «возвращается» после
        // обновления списка.
        const { data: deleted, error: rpcError } = await db.rpc('delete_own_submission', {
          target: submissionId,
        })
        if (rpcError) throw new Error(rpcError.message)
        if (!deleted) throw new Error('Не удалось удалить работу — возможно, она уже удалена')

        if (uniquePaths.length) {
          // Строка уже удалена; политика Storage разрешает убрать файлы из
          // своей папки, пока по заданию нет оценённой работы.
          const { error: storageError } = await db.storage
            .from('submissions')
            .remove(uniquePaths)
          if (storageError) {
            console.warn('Работа удалена, но файлы не удалось убрать из Storage', storageError.message)
          }
        }
        return
      }

      if (uniquePaths.length) {
        // Админу нужно удалить объекты до строки сдачи: политика Storage
        // проверяет права через is_admin() и работу с файлами.
        const { error: storageError } = await db.storage.from('submissions').remove(uniquePaths)
        if (storageError) throw new Error(storageError.message)
      }

      const { data: deletedRows, error } = await db
        .from('submissions')
        .delete()
        .eq('id', submissionId)
        .select('id')
      if (error) throw new Error(error.message)
      if (!deletedRows?.length) throw new Error('Не удалось удалить работу: нет прав')
    },
    async versions(submissionId: string) {
      const { data, error } = await client()
        .from('submission_versions')
        .select('*')
        .eq('submission_id', submissionId)
        .order('version', { ascending: false })
      if (error) throw new Error(error.message)
      return (data ?? []) as SubmissionVersion[]
    },
    async saveText(submissionId: string, text: string) {
      const profile = await requireStudent()
      const { data: submission, error } = await client()
        .from('submissions')
        .select('*')
        .eq('id', submissionId)
        .maybeSingle()
      if (error) throw new Error(error.message)
      if (!submission) throw new Error('Работа не найдена')
      if (submission.student_id !== profile.id) throw new Error('Это чужая работа')
      if (submission.grade != null) throw new Error('Оценённая работа заблокирована')
      if (!String(submission.original_name ?? '').toLowerCase().endsWith('.txt')) {
        throw new Error('Онлайн-редактирование доступно только для TXT')
      }
      const file = new File([text], submission.original_name as string, { type: 'text/plain' })
      return storeSubmission(profile, submission.assignment_id, [file])
    },
    stickers: {
      async list(submissionId: string) {
        const { data, error } = await client()
          .from('submission_stickers')
          .select('*')
          .eq('submission_id', submissionId)
          .order('created_at', { ascending: true })
        if (error) throw new Error(error.message)
        return (data ?? []) as SubmissionSticker[]
      },
      async add(submissionId: string, emoji: string) {
        const admin = await requireAdmin()
        const { data, error } = await client()
          .from('submission_stickers')
          .insert({ submission_id: submissionId, teacher_id: admin.id, emoji })
          .select('*')
          .single()
        if (error) throw new Error(error.message)
        return data as SubmissionSticker
      },
      async remove(id: string) {
        const admin = await requireAdmin()
        const { error } = await client()
          .from('submission_stickers')
          .delete()
          .eq('id', id)
          .eq('teacher_id', admin.id)
        if (error) throw new Error(error.message)
      },
    },
    async cleanupReviewedFiles() {
      await requireAdmin()
      const db = client()

      const { data, error } = await db
        .from('submissions')
        .select('id, file_path')
        .not('grade', 'is', null)
        .is('file_deleted_at', null)
      if (error) throw new Error(error.message)

      const rows = (data ?? []) as { id: string; file_path: string | null }[]
      if (!rows.length) return 0
      const submissionIds = rows.map((row) => row.id)

      const [versionResult, filesResult] = await Promise.all([
        db
          .from('submission_versions')
          .select('submission_id, file_path')
          .in('submission_id', submissionIds),
        db
          .from('submission_files')
          .select('submission_id, file_path')
          .in('submission_id', submissionIds),
      ])
      if (versionResult.error) throw new Error(versionResult.error.message)
      const versionData = versionResult.data
      const fileData = filesResult.error ? [] : filesResult.data

      const withFiles = new Set<string>()
      for (const row of rows) {
        if (row.file_path) withFiles.add(row.id)
      }
      for (const version of (versionData ?? []) as {
        submission_id: string
        file_path: string | null
      }[]) {
        if (version.file_path) withFiles.add(version.submission_id)
      }
      for (const file of (fileData ?? []) as {
        submission_id: string
        file_path: string | null
      }[]) {
        if (file.file_path) withFiles.add(file.submission_id)
      }
      if (!withFiles.size) return 0

      const paths = [
        ...new Set(
          [
            ...rows.map((row) => row.file_path),
            ...((versionData ?? []) as { file_path: string | null }[]).map(
              (version) => version.file_path,
            ),
            ...((fileData ?? []) as { file_path: string | null }[]).map(
              (file) => file.file_path,
            ),
          ].filter((path): path is string => Boolean(path)),
        ),
      ]

      // Сначала удаляем объекты, затем помечаем строки. Если обновление не
      // пройдёт, следующий запуск повторит попытку (повторное удаление безопасно).
      if (paths.length) {
        const { error: storageError } = await db.storage.from('submissions').remove(paths)
        if (storageError) throw new Error(storageError.message)
      }

      const deletedAt = new Date().toISOString()
      const ids = [...withFiles]
      const { error: updateError } = await db
        .from('submissions')
        .update({ file_path: null, file_deleted_at: deletedAt })
        .in('id', ids)
      if (updateError) throw new Error(updateError.message)

      const { error: versionsError } = await db
        .from('submission_versions')
        .update({ file_path: null, file_deleted_at: deletedAt })
        .in('submission_id', ids)
      if (versionsError) throw new Error(versionsError.message)

      if (!filesResult.error) {
        await db
          .from('submission_files')
          .update({ file_deleted_at: deletedAt })
          .in('submission_id', ids)
      }

      return ids.length
    },
  },

  extra: {
    async list() {
      await requireProfile()
      const { data, error } = await client()
        .from('extra_assignments')
        .select('*')
        .order('created_at', { ascending: false })
      if (error) throw new Error(error.message)
      return attachExtraTeachers((data ?? []) as ExtraAssignment[])
    },
    async create(input: NewExtraAssignment) {
      const admin = await requireAdmin()
      const title = input.title.trim()
      if (!title || title.length > 200) {
        throw new Error('Название доп. задания должно быть длиной от 1 до 200 символов')
      }
      const { data, error } = await client()
        .from('extra_assignments')
        .insert({
          title,
          description: input.description.trim(),
          due_at: input.due_at,
          created_by: admin.id,
        })
        .select('*')
        .single()
      if (error) throw new Error(error.message)
      return { ...(data as ExtraAssignment), teacher_name: admin.full_name }
    },
    async update(id: string, input: NewExtraAssignment) {
      await requireAdmin()
      const title = input.title.trim()
      if (!title || title.length > 200) {
        throw new Error('Название доп. задания должно быть длиной от 1 до 200 символов')
      }
      const { data, error } = await client()
        .from('extra_assignments')
        .update({
          title,
          description: input.description.trim(),
          due_at: input.due_at,
        })
        .eq('id', id)
        .select('*')
        .single()
      if (error) throw new Error(error.message)
      return (await attachExtraTeachers([data as ExtraAssignment]))[0]
    },
    async remove(id: string) {
      await requireAdmin()
      const db = client()
      const { data: submissions, error: submissionsError } = await db
        .from('extra_submissions')
        .select('file_path')
        .eq('assignment_id', id)
      if (submissionsError) throw new Error(submissionsError.message)
      const paths = [
        ...new Set(
          ((submissions ?? []) as { file_path: string | null }[])
            .map((submission) => submission.file_path)
            .filter((path): path is string => Boolean(path)),
        ),
      ]
      if (paths.length) {
        const { error: storageError } = await db.storage
          .from('extra_submissions')
          .remove(paths)
        if (storageError) throw new Error(storageError.message)
      }
      const { error } = await db.from('extra_assignments').delete().eq('id', id)
      if (error) throw new Error(error.message)
    },
    async mine() {
      const student = await requireStudent()
      const { data, error } = await client()
        .from('extra_submissions')
        .select('*')
        .eq('student_id', student.id)
        .order('submitted_at', { ascending: false })
      if (error) throw new Error(error.message)
      return (data ?? []) as ExtraSubmission[]
    },
    async works(assignmentId?: string) {
      await requireAdmin()
      const db = client()
      let query = db
        .from('extra_submissions')
        .select('*')
        .order('submitted_at', { ascending: false })
      if (assignmentId) query = query.eq('assignment_id', assignmentId)
      const { data, error } = await query
      if (error) throw new Error(error.message)
      const submissions = (data ?? []) as ExtraSubmission[]
      if (!submissions.length) return []

      const assignmentIds = [...new Set(submissions.map((item) => item.assignment_id))]
      const studentIds = [...new Set(submissions.map((item) => item.student_id))]
      const [assignmentsResult, studentsResult] = await Promise.all([
        db.from('extra_assignments').select('*').in('id', assignmentIds),
        db
          .from('profiles')
          .select(
            'id, full_name, group_name, role, avatar_path, avatar_frame, avatar_emoji, birthday_md',
          )
          .in('id', studentIds)
          .eq('role', 'student'),
      ])
      if (assignmentsResult.error) throw new Error(assignmentsResult.error.message)
      if (studentsResult.error) throw new Error(studentsResult.error.message)
      const assignmentList = await attachExtraTeachers(
        (assignmentsResult.data ?? []) as ExtraAssignment[],
      )
      const assignmentById = new Map(
        assignmentList.map((item) => [item.id, item]),
      )
      const studentById = new Map<string, ExtraWorkRow['student']>()
      for (const row of ((studentsResult.data ?? []) as Array<{
        id: string
        full_name: string
        group_name: string | null
        avatar_path: string | null
        avatar_frame: string | null
        avatar_emoji: string | null
        birthday_md: string | null
      }>)) {
        studentById.set(row.id, {
          id: row.id,
          full_name: row.full_name,
          group_name: row.group_name,
          avatar_url: avatarPublicUrl(row.avatar_path),
          avatar_frame: row.avatar_frame,
          avatar_emoji: row.avatar_emoji,
          birthday_md: row.birthday_md,
        })
      }

      const rows: (ExtraWorkRow | null)[] = submissions
        .map((submission) => {
          const assignment = assignmentById.get(submission.assignment_id)
          const student = studentById.get(submission.student_id)
          if (!assignment || !student) return null
          return {
            submission,
            assignment,
            student: {
              id: student.id,
              full_name: student.full_name,
              group_name: student.group_name,
              avatar_url: student.avatar_url,
              avatar_frame: student.avatar_frame,
              avatar_emoji: student.avatar_emoji,
              birthday_md: student.birthday_md,
            },
          }
        })
      return rows.filter((row): row is ExtraWorkRow => row !== null)
    },
    async upload(assignmentId: string, file: File, onProgress?: UploadProgress, answerText?: string | null) {
      const student = await requireStudent()
      const textError = validateAnswerText(answerText)
      if (textError) throw new Error(textError)
      const validation = validateFile(file, uploadLimitBytes)
      if (validation) throw new Error(validation)
      const db = client()
      const { data: assignment, error: assignmentError } = await db
        .from('extra_assignments')
        .select('id')
        .eq('id', assignmentId)
        .maybeSingle()
      if (assignmentError) throw new Error(assignmentError.message)
      if (!assignment) throw new Error('Доп. задание не найдено')

      const { data: existing, error: existingError } = await db
        .from('extra_submissions')
        .select('*')
        .eq('assignment_id', assignmentId)
        .eq('student_id', student.id)
        .maybeSingle()
      if (existingError) throw new Error(existingError.message)
      if ((existing as ExtraSubmission | null)?.grade != null) {
        throw new Error('Работа уже оценена — заменить файл больше нельзя')
      }

      const ext = extensionOf(file.name)
      if (!ext) throw new Error('У файла нет расширения')
      const path = `${student.id}/${assignmentId}/${crypto.randomUUID()}.${ext}`
      const mime = safeMime(file)
      const timestamp = new Date().toISOString()
      await uploadFileToStorage('extra_submissions', path, file, mime, onProgress)

      const payload = {
        file_path: path,
        original_name: sanitizeFileName(file.name),
        mime,
        size: file.size,
        submitted_at: timestamp,
        grade: null,
        status: 'submitted' as const,
        reviewed_at: null,
        file_deleted_at: null,
        updated_at: timestamp,
      } as Record<string, unknown>

      // Не отправляем answer_text, пока он реально не нужен: так загрузка файла
      // продолжает работать и до применения миграции с новой колонкой.
      if (answerText !== undefined) {
        payload.answer_text = normalizeAnswerText(answerText)
      } else if ((existing as ExtraSubmission | null)?.answer_text != null) {
        payload.answer_text = (existing as ExtraSubmission).answer_text
      }

      let submission: ExtraSubmission
      if (existing) {
        const { data, error } = await db
          .from('extra_submissions')
          .update(payload)
          .eq('id', (existing as ExtraSubmission).id)
          .select('*')
          .single()
        if (error) {
          await removeStorageObject('extra_submissions', path)
          throw new Error(error.message)
        }
        submission = data as ExtraSubmission
        const oldPath = (existing as ExtraSubmission).file_path
        if (oldPath && oldPath !== path) {
          await removeStorageObject('extra_submissions', oldPath)
        }
      } else {
        const { data, error } = await db
          .from('extra_submissions')
          .insert({
            assignment_id: assignmentId,
            student_id: student.id,
            ...payload,
          })
          .select('*')
          .single()
        if (error) {
          await removeStorageObject('extra_submissions', path)
          throw new Error(error.message)
        }
        submission = data as ExtraSubmission
      }
      return submission
    },
    async submitText(assignmentId: string, text: string) {
      const student = await requireStudent()
      const textError = validateAnswerText(text)
      if (textError) throw new Error(textError)
      const answerText = normalizeAnswerText(text)
      if (!answerText) throw new Error('Введите текст ответа или приложите файл')

      const db = client()
      const { data: assignment, error: assignmentError } = await db
        .from('extra_assignments')
        .select('id')
        .eq('id', assignmentId)
        .maybeSingle()
      if (assignmentError) throw new Error(assignmentError.message)
      if (!assignment) throw new Error('Доп. задание не найдено')

      const { data: existing, error: existingError } = await db
        .from('extra_submissions')
        .select('*')
        .eq('assignment_id', assignmentId)
        .eq('student_id', student.id)
        .maybeSingle()
      if (existingError) throw new Error(existingError.message)
      if ((existing as ExtraSubmission | null)?.grade != null) {
        throw new Error('Работа уже оценена — изменить ответ больше нельзя')
      }

      const timestamp = new Date().toISOString()
      if (existing) {
        const { data, error } = await db
          .from('extra_submissions')
          .update({
            answer_text: answerText,
            status: 'submitted',
            reviewed_at: null,
            updated_at: timestamp,
          })
          .eq('id', (existing as ExtraSubmission).id)
          .select('*')
          .single()
        if (error) {
          throw new Error(
            error.code === 'PGRST116' || error.code === '42501'
              ? 'Работа уже оценена или нет прав на изменение ответа.'
              : error.message,
          )
        }
        return data as ExtraSubmission
      }

      const { data, error } = await db
        .from('extra_submissions')
        .insert({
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
        })
        .select('*')
        .single()
      if (error) throw new Error(error.message)
      return data as ExtraSubmission
    },
    async removeSubmission(submissionId: string) {
      await requireAdmin()
      const db = client()
      const { data, error } = await db
        .from('extra_submissions')
        .select('file_path')
        .eq('id', submissionId)
        .maybeSingle()
      if (error) throw new Error(error.message)
      const path = (data as { file_path: string | null } | null)?.file_path ?? null
      if (path) {
        const { error: storageError } = await db.storage
          .from('extra_submissions')
          .remove([path])
        if (storageError) throw new Error(storageError.message)
      }
      const { error: deleteError } = await db
        .from('extra_submissions')
        .delete()
        .eq('id', submissionId)
      if (deleteError) throw new Error(deleteError.message)
    },
    async setGrade(submissionId: string, grade: number | null) {
      await requireAdmin()
      if (grade != null && (!Number.isInteger(grade) || grade < 0 || grade > 100)) {
        throw new Error('Баллы должны быть целым числом от 0 до 100')
      }
      const now = new Date().toISOString()
      const { data: current, error: currentError } = await client()
        .from('extra_submissions')
        .select('file_path')
        .eq('id', submissionId)
        .maybeSingle()
      if (currentError) throw new Error(currentError.message)
      if (!current) throw new Error('Работа не найдена')

      const filePath =
        grade != null
          ? ((current as { file_path: string | null }).file_path ?? null)
          : null

      // Файл проверенной работы больше не нужен: удаляем его из хранилища,
      // но оставляем в строке оценку, имя файла, размер и дату сдачи.
      if (filePath) {
        const { error: storageError } = await client()
          .storage.from('extra_submissions')
          .remove([filePath])
        if (storageError) throw new Error(storageError.message)
      }

      const patch: Record<string, unknown> = {
        grade,
        status: grade != null ? 'reviewed' : 'submitted',
        reviewed_at: grade != null ? now : null,
        updated_at: now,
      }
      if (filePath) {
        patch.file_path = null
        patch.file_deleted_at = now
      }

      const { data, error } = await client()
        .from('extra_submissions')
        .update(patch)
        .eq('id', submissionId)
        .select('*')
        .single()
      if (error) throw new Error(error.message)
      return data as ExtraSubmission
    },
    async leaderboard() {
      await requireProfile()
      const { data, error } = await client()
        .from('extra_leaderboard')
        .select(
          'student_id, full_name, group_name, avatar_path, avatar_frame, avatar_emoji, total_points, graded_count',
        )
        .order('total_points', { ascending: false })
        .order('graded_count', { ascending: false })
        .order('full_name')
        .limit(10)
      if (error) throw new Error(error.message)
      return (data ?? []).map((row) => {
        const { avatar_path, avatar_frame, avatar_emoji, ...rest } = row as unknown as {
          student_id: string
          full_name: string
          group_name: string | null
          avatar_path: string | null
          avatar_frame: string | null
          avatar_emoji: string | null
          total_points: number
          graded_count: number
        }
        return {
          ...rest,
          avatar_url: avatarPublicUrl(avatar_path),
          avatar_frame,
          avatar_emoji,
        }
      })
    },
  },

  extraFiles: {
    async blob(path: string) {
      const url = await supabaseBackend.extraFiles.url(path)
      const response = await fetch(url)
      if (!response.ok) throw new Error('Не удалось скачать файл из хранилища')
      return response.blob()
    },
    async url(path: string) {
      const { data, error } = await client()
        .storage.from('extra_submissions')
        .createSignedUrl(path, 60 * 30)
      if (error || !data?.signedUrl) {
        throw new Error(error?.message || 'Не удалось получить ссылку на файл')
      }
      return data.signedUrl
    },
    async download(path: string, name: string) {
      downloadBlob(await supabaseBackend.extraFiles.blob(path), name)
    },
  },

  testData: {
    async seed(disciplineId: string): Promise<TestDataResult> {
      const admin = await requireAdmin()
      const discipline = await loadOwnedDiscipline(disciplineId, admin.id)
      const db = client()
      const errors: string[] = []

      const { data: existingStudents, error: studentsError } = await db
        .from('profiles')
        .select('full_name')
        .eq('group_name', discipline.group_name)
        .eq('role', 'student')
      if (studentsError) throw new Error(studentsError.message)
      const existingNames = new Set(
        ((existingStudents ?? []) as { full_name: string }[]).map((row) =>
          row.full_name.toLocaleLowerCase('ru-RU'),
        ),
      )
      const missingStudents = TEST_STUDENTS.filter(
        (name) => !existingNames.has(name.toLocaleLowerCase('ru-RU')),
      )

      let studentsCreated = 0
      for (const names of chunk([...missingStudents], 5)) {
        const results = await Promise.allSettled(
          names.map(async (fullName) => {
            const { data, error } = await db.functions.invoke('register', {
              body: { fullName, groupName: discipline.group_name },
            })
            if (error) {
              throw new Error(await edgeFunctionError(error, 'Не удалось создать студента'))
            }
            if (data?.error) throw new Error(String(data.error))
          }),
        )
        results.forEach((result, index) => {
          if (result.status === 'fulfilled') {
            studentsCreated += 1
          } else {
            errors.push(`${names[index]}: ${(result.reason as Error).message}`)
          }
        })
      }

      const { data: existingAssignments, error: assignmentsError } = await db
        .from('assignments')
        .select('title')
        .eq('discipline_id', disciplineId)
      if (assignmentsError) throw new Error(assignmentsError.message)
      const existingTitles = new Set(
        ((existingAssignments ?? []) as { title: string }[]).map((row) =>
          row.title.toLocaleLowerCase('ru-RU'),
        ),
      )
      const generatedAll = buildTestAssignments()
      const generated = generatedAll.filter(
        (assignment) => !existingTitles.has(assignment.title.toLocaleLowerCase('ru-RU')),
      )

      let assignmentsCreated = 0
      for (const rows of chunk(generated, 10)) {
        const { error } = await db.from('assignments').insert(
          rows.map((assignment) => ({
            discipline_id: discipline.id,
            title: assignment.title,
            description: assignment.description,
            group_name: discipline.group_name,
            subject: discipline.name,
            grade_type: assignment.grade_type,
            assigned_date: assignment.assigned_date,
            lesson_number: assignment.lesson_number,
            due_at: assignment.due_at,
          })),
        )
        if (error) {
          errors.push(error.message)
        } else {
          assignmentsCreated += rows.length
        }
      }

      return {
        studentsCreated,
        assignmentsCreated,
        studentsSkipped: TEST_STUDENTS.length - missingStudents.length,
        assignmentsSkipped: generatedAll.length - generated.length,
        errors,
      }
    },
  },

  annotations: {
    async list(submissionId): Promise<Annotation[]> {
      const { data, error } = await client()
        .from('annotations')
        .select('*')
        .eq('submission_id', submissionId)
        .order('created_at')
      if (error) throw new Error(error.message)
      return (data ?? []) as Annotation[]
    },
    async create(input: AnnotationInput) {
      const admin = await requireAdmin()
      if (!input.comment.trim()) throw new Error('Добавьте комментарий к замечанию')
      const { data, error } = await client()
        .from('annotations')
        .insert({
          submission_id: input.submission_id,
          kind: input.kind,
          page: input.page ?? null,
          rects: input.rects ?? null,
          range: input.range ?? null,
          color: input.color,
          comment: input.comment.trim(),
          created_by: admin.id,
        })
        .select('*')
        .single()
      if (error) throw new Error(error.message)
      return data as Annotation
    },
    async remove(id: string) {
      await requireAdmin()
      const { error } = await client().from('annotations').delete().eq('id', id)
      if (error) throw new Error(error.message)
    },
  },

  gradeAppeals: {
    async list(submissionId: string): Promise<GradeAppeal[]> {
      await requireProfile()
      const { data, error } = await client()
        .from('grade_appeals')
        .select('*')
        .eq('submission_id', submissionId)
        .order('created_at', { ascending: false })
      if (error) throw new Error(error.message)
      return (data ?? []) as GradeAppeal[]
    },
    async create(submissionId: string, message: string) {
      const student = await requireStudent()
      const trimmed = message.trim()
      if (trimmed.length < 5) throw new Error('Опишите причину апелляции подробнее')
      if (trimmed.length > 1000) throw new Error('Сообщение должно быть не длиннее 1000 символов')
      const { data, error } = await client()
        .from('grade_appeals')
        .insert({
          submission_id: submissionId,
          student_id: student.id,
          message: trimmed,
        })
        .select('*')
        .single()
      if (error) throw new Error(error.message)
      return data as GradeAppeal
    },
    async cancel(id: string) {
      const student = await requireStudent()
      const { error } = await client()
        .from('grade_appeals')
        .update({ status: 'cancelled', resolved_at: new Date().toISOString() })
        .eq('id', id)
        .eq('student_id', student.id)
        .eq('status', 'pending')
      if (error) throw new Error(error.message)
    },
    async resolve(id: string, status: 'accepted' | 'rejected', comment: string | null) {
      const admin = await requireAdmin()
      const { data, error } = await client()
        .from('grade_appeals')
        .update({
          status,
          teacher_comment: comment?.trim() || null,
          resolved_by: admin.id,
          resolved_at: new Date().toISOString(),
        })
        .eq('id', id)
        .eq('status', 'pending')
        .select('*')
        .single()
      if (error) throw new Error(error.message)
      return data as GradeAppeal
    },
  },

  files: {
    async blob(path: string) {
      const url = await supabaseBackend.files.url(path)
      const response = await fetch(url)
      if (!response.ok) throw new Error('Не удалось скачать файл из хранилища')
      return response.blob()
    },
    async url(path: string) {
      const { data, error } = await client()
        .storage.from('submissions')
        .createSignedUrl(path, 60 * 30)
      if (error || !data?.signedUrl) {
        throw new Error(error?.message || 'Не удалось получить ссылку на файл')
      }
      return data.signedUrl
    },
    async download(path: string, name: string) {
      downloadBlob(await supabaseBackend.files.blob(path), name)
    },
  },
}

