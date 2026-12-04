import type { Submission } from './types'

export interface DisplaySubmissionFile {
  id: string
  path: string | null
  name: string
  mime: string | null
  size: number | null
  deleted: boolean
}

/**
 * Приводит сдачу к единому списку файлов: новые множественные файлы или
 * один старый файл из совместимых колонок.
 */
export function submissionFilesOf(submission: Submission | null | undefined): DisplaySubmissionFile[] {
  if (!submission) return []
  if (submission.files?.length) {
    return submission.files.map((file) => ({
      id: file.id,
      path: file.file_path,
      name: file.original_name,
      mime: file.mime,
      size: file.size,
      deleted: Boolean(file.file_deleted_at),
    }))
  }
  if (!submission.file_path && !submission.original_name) return []
  return [
    {
      id: `legacy-${submission.id}`,
      path: submission.file_path,
      name: submission.original_name ?? 'Файл',
      mime: submission.mime,
      size: submission.size,
      deleted: Boolean(submission.file_deleted_at),
    },
  ]
}
