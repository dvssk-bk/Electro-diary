import type {
  Annotation,
  Assignment,
  AssignmentAttachment,
  Discipline,
  ExtraAssignment,
  ExtraSubmission,
  GradeAppeal,
  Group,
  GroupViewer,
  Profile,
  Submission,
  SubmissionFile,
  SubmissionSticker,
  SubmissionVersion,
} from '../types'
const DB_KEY = 'diary_demo_v5'
const DB_VERSION = 11 as const

export interface DemoUser {
  login: string
  password: string
  profile: Profile
}

export interface DemoDb {
  /** Текущая версия схемы; старые базы обновляются в loadDb(). */
  version: number
  groups: Group[]
  users: DemoUser[]
  disciplines: Discipline[]
  assignments: Assignment[]
  assignmentAttachments: AssignmentAttachment[]
  submissions: Submission[]
  submissionFiles: SubmissionFile[]
  stickers: SubmissionSticker[]
  versions: SubmissionVersion[]
  annotations: Annotation[]
  gradeAppeals: GradeAppeal[]
  extraAssignments: ExtraAssignment[]
  extraSubmissions: ExtraSubmission[]
  groupViewers: GroupViewer[]
  sessionLogin: string | null
}

function now(): string {
  return new Date().toISOString()
}

export function demoId(): string {
  if (typeof crypto !== 'undefined' && 'randomUUID' in crypto) {
    return crypto.randomUUID()
  }
  return 'id-' + Math.random().toString(36).slice(2) + Date.now().toString(36)
}

export function createSeedDb(): DemoDb {
  const created = now()
  const groups: Group[] = ['211', '311'].map((name) => ({ name, created_at: created }))

  return {
    version: DB_VERSION,
    groups,
    users: [],
    disciplines: [],
    assignments: [],
    assignmentAttachments: [],
    submissions: [],
    submissionFiles: [],
    stickers: [],
    versions: [],
    annotations: [],
    gradeAppeals: [],
    extraAssignments: [],
    extraSubmissions: [],
    groupViewers: [],
    sessionLogin: null,
  }
}

let cache: DemoDb | null = null

export function loadDb(): DemoDb {
  // В демо-режиме один и тот же браузер могут открывать в нескольких вкладках
  // (например, студент и преподаватель). Всегда читаем актуальную копию из
  // localStorage, иначе вкладка с устаревшим кэшем затрёт чужие данные.
  try {
    const raw = localStorage.getItem(DB_KEY)
    if (raw) {
      const parsed = JSON.parse(raw) as DemoDb
      if (parsed && parsed.version > 5 && parsed.version < DB_VERSION) {
        // Версия 9: стикеры-реакции на сдачу. Старые базы получают пустой список.
        parsed.version = DB_VERSION
        parsed.gradeAppeals ??= []
        parsed.extraAssignments ??= []
        parsed.extraSubmissions ??= []
        parsed.assignmentAttachments ??= []
        parsed.groupViewers ??= []
        parsed.stickers ??= []
        parsed.submissionFiles ??= []
        for (const submission of parsed.submissions ?? []) {
          submission.answer_text ??= null
        }
        for (const submission of parsed.extraSubmissions ?? []) {
          submission.answer_text ??= null
        }
        for (const user of parsed.users) {
          user.profile.profile_cover_url ??= null
          user.profile.profile_cover_zoom ??= null
          user.profile.profile_cover_x ??= null
          user.profile.profile_cover_y ??= null
          user.profile.page_background ??= null
        }
        cache = parsed
        saveDb()
        return cache
      }
      if (parsed && parsed.version === 5) {
        // Версия 9: рамка аватара, день рождения, апелляции, фон страницы,
        // обложка, текстовый ответ и стикеры. Данные не трогаем, только дозаполняем.
        parsed.version = DB_VERSION
        parsed.gradeAppeals ??= []
        parsed.extraAssignments ??= []
        parsed.extraSubmissions ??= []
        parsed.assignmentAttachments ??= []
        parsed.groupViewers ??= []
        parsed.stickers ??= []
        parsed.submissionFiles ??= []
        for (const submission of parsed.submissions ?? []) {
          submission.answer_text ??= null
        }
        for (const submission of parsed.extraSubmissions ?? []) {
          submission.answer_text ??= null
        }
        for (const user of parsed.users) {
          user.profile.birthday_md ??= null
          user.profile.avatar_frame ??= null
          user.profile.accent_color ??= null
          user.profile.avatar_emoji ??= null
          user.profile.card_pattern ??= null
          user.profile.profile_cover ??= null
          user.profile.profile_cover_url ??= null
          user.profile.profile_cover_zoom ??= null
          user.profile.profile_cover_x ??= null
          user.profile.profile_cover_y ??= null
          user.profile.page_background ??= null
        }
        cache = parsed
        saveDb()
        return cache
      }
      if (parsed && parsed.version === DB_VERSION) {
        // Старые демо-базы не знают про новые разделы — добавляем пустые
        // списки без сброса уже созданных дисциплин и работ.
        parsed.gradeAppeals ??= []
        parsed.extraAssignments ??= []
        parsed.extraSubmissions ??= []
        parsed.assignmentAttachments ??= []
        parsed.groupViewers ??= []
        parsed.stickers ??= []
        parsed.submissionFiles ??= []
        for (const submission of parsed.submissions ?? []) {
          submission.answer_text ??= null
        }
        for (const submission of parsed.extraSubmissions ?? []) {
          submission.answer_text ??= null
        }
        for (const user of parsed.users) {
          user.profile.profile_cover ??= null
          user.profile.profile_cover_url ??= null
          user.profile.profile_cover_zoom ??= null
          user.profile.profile_cover_x ??= null
          user.profile.profile_cover_y ??= null
          user.profile.page_background ??= null
        }
        cache = parsed
        return cache
      }
    }
  } catch (error) {
    console.warn('Не удалось прочитать демо-базу', error)
  }
  if (cache) return cache
  cache = createSeedDb()
  saveDb()
  return cache
}

export function saveDb(): void {
  if (!cache) return
  try {
    localStorage.setItem(DB_KEY, JSON.stringify(cache))
  } catch (error) {
    console.warn('Не удалось сохранить демо-базу', error)
  }
}

export function resetDb(): void {
  cache = createSeedDb()
  saveDb()
}

export function patchDb(mutator: (db: DemoDb) => void): void {
  const db = loadDb()
  mutator(db)
  saveDb()
}

export function getSessionProfile(): Profile | null {
  const db = loadDb()
  if (!db.sessionLogin) return null
  const user = db.users.find((u) => u.login === db.sessionLogin)
  return user ? { ...user.profile, login: user.login } : null
}

export function coerceProfile(value: Profile): Profile {
  return {
    id: value.id,
    role: value.role,
    full_name: value.full_name,
    group_name: value.group_name,
    created_at: value.created_at,
    avatar_url: value.avatar_url ?? null,
    contact_email: value.contact_email ?? null,
    phone: value.phone ?? null,
    bio: value.bio ?? null,
    birthday_md: value.birthday_md ?? null,
    avatar_frame: value.avatar_frame ?? null,
    accent_color: value.accent_color ?? null,
    avatar_emoji: value.avatar_emoji ?? null,
    card_pattern: value.card_pattern ?? null,
    profile_cover: value.profile_cover ?? null,
    profile_cover_url: value.profile_cover_url ?? null,
    profile_cover_zoom: value.profile_cover_zoom ?? null,
    profile_cover_x: value.profile_cover_x ?? null,
    profile_cover_y: value.profile_cover_y ?? null,
    page_background: value.page_background ?? null,
  }
}

// ---------------- IndexedDB для файлов демо-режима ----------------

const FILE_DB = 'diary_demo_files'
const FILE_STORE = 'files'

function openFileDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(FILE_DB, 1)
    request.onupgradeneeded = () => {
      const db = request.result
      if (!db.objectStoreNames.contains(FILE_STORE)) {
        db.createObjectStore(FILE_STORE)
      }
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}

export async function putDemoFile(path: string, blob: Blob): Promise<void> {
  const db = await openFileDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(FILE_STORE, 'readwrite')
    tx.objectStore(FILE_STORE).put(blob, path)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
  db.close()
}

export async function getDemoFile(path: string): Promise<Blob | null> {
  const db = await openFileDb()
  const blob = await new Promise<Blob | null>((resolve, reject) => {
    const tx = db.transaction(FILE_STORE, 'readonly')
    const req = tx.objectStore(FILE_STORE).get(path)
    req.onsuccess = () => resolve((req.result as Blob | undefined) ?? null)
    req.onerror = () => reject(req.error)
  })
  db.close()
  return blob
}

export async function deleteDemoFile(path: string): Promise<void> {
  const db = await openFileDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(FILE_STORE, 'readwrite')
    tx.objectStore(FILE_STORE).delete(path)
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
  db.close()
}

export async function clearDemoFiles(): Promise<void> {
  const db = await openFileDb()
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction(FILE_STORE, 'readwrite')
    tx.objectStore(FILE_STORE).clear()
    tx.oncomplete = () => resolve()
    tx.onerror = () => reject(tx.error)
  })
  db.close()
}
