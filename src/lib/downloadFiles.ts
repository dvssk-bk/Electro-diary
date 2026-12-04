import JSZip from 'jszip'
import { downloadBlob } from './download'
import { sanitizeFileName } from './fileTypes'

export interface DownloadableFile {
  path: string | null
  name: string
}

function archiveName(value: string): string {
  const trimmed = value.trim() || 'работа'
  return sanitizeFileName(/\.zip$/i.test(trimmed) ? trimmed : `${trimmed}.zip`)
}

function uniqueName(name: string, used: Set<string>): string {
  const clean = sanitizeFileName(name) || 'файл'
  if (!used.has(clean)) {
    used.add(clean)
    return clean
  }
  const dot = clean.lastIndexOf('.')
  const base = dot > 0 ? clean.slice(0, dot) : clean
  const ext = dot > 0 ? clean.slice(dot) : ''
  let index = 2
  let candidate = `${base} (${index})${ext}`
  while (used.has(candidate)) {
    index += 1
    candidate = `${base} (${index})${ext}`
  }
  used.add(candidate)
  return candidate
}

/**
 * Скачивает все доступные файлы одним ZIP-архивом.
 * Возвращает количество файлов, попавших в архив.
 */
export async function downloadFilesAsZip(
  files: DownloadableFile[],
  zipName: string,
  load: (path: string) => Promise<Blob>,
): Promise<number> {
  const available = files.filter((file): file is { path: string; name: string } =>
    Boolean(file.path),
  )
  if (!available.length) throw new Error('Нет файлов для скачивания')

  const zip = new JSZip()
  const used = new Set<string>()
  for (const file of available) {
    const blob = await load(file.path)
    zip.file(uniqueName(file.name, used), blob)
  }

  const archive = await zip.generateAsync({ type: 'blob' })
  downloadBlob(archive, archiveName(zipName))
  return available.length
}
