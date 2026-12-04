import { useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import {
  FileUp,
  Info,
  Loader2,
  MessageSquare,
  Paperclip,
  Replace,
  UploadCloud,
  X,
} from 'lucide-react'
import { Modal } from './Modal'
import type { Assignment, Submission } from '../lib/types'
import { backend } from '../lib/api'
import {
  ACCEPT_ATTR,
  fileKind,
  isAcceptedFile,
  validateFiles,
} from '../lib/fileTypes'
import { formatSize } from '../lib/format'
import { uploadLimitBytes } from '../lib/supabase'
import { ANSWER_TEXT_LIMIT, validateAnswerText } from '../lib/answerText'
import { useToast } from '../context/ToastContext'

interface SubmitDialogProps {
  open: boolean
  onClose: () => void
  assignment: Assignment | null
  submission?: Submission | null
  onUploaded: (submission: Submission) => void
}

function currentFiles(submission?: Submission | null) {
  if (!submission) return []
  if (submission.files?.length) return submission.files
  if (submission.file_path) {
    return [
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
    ]
  }
  return []
}

export function SubmitDialog({
  open,
  onClose,
  assignment,
  submission,
  onUploaded,
}: SubmitDialogProps) {
  const [files, setFiles] = useState<File[]>([])
  const [answerText, setAnswerText] = useState('')
  const [error, setError] = useState('')
  const [progress, setProgress] = useState(0)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const toast = useToast()
  const existingFiles = useMemo(() => currentFiles(submission), [submission])
  const totalSize = useMemo(
    () => files.reduce((sum, file) => sum + file.size, 0),
    [files],
  )

  useEffect(() => {
    if (!open) return
    setFiles([])
    setAnswerText(submission?.answer_text ?? '')
    setError('')
    setProgress(0)
  }, [open, assignment?.id, submission?.id, submission?.answer_text])

  const handleClose = () => {
    if (busy) return
    setFiles([])
    setAnswerText('')
    setError('')
    setProgress(0)
    onClose()
  }

  const addFiles = (picked: File[]) => {
    if (!picked.length) return
    const accepted = picked.filter((file) => {
      if (!isAcceptedFile(file)) {
        setError('Неподдерживаемый формат файла. Выберите Office, PDF, TXT, ZIP, RAR или изображение.')
        return false
      }
      return true
    })
    if (!accepted.length) return
    const next = [...files]
    const seen = new Set(files.map((file) => `${file.name}:${file.size}:${file.lastModified}`))
    for (const file of accepted) {
      const key = `${file.name}:${file.size}:${file.lastModified}`
      if (seen.has(key)) continue
      seen.add(key)
      next.push(file)
    }
    const validation = validateFiles(next, uploadLimitBytes)
    if (validation) {
      setError(validation)
      return
    }
    setError('')
    setFiles(next)
  }

  const removeFile = (index: number) => {
    setFiles((current) => current.filter((_, itemIndex) => itemIndex !== index))
    setError('')
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragging(false)
    addFiles(Array.from(event.dataTransfer.files ?? []))
  }

  const handleSubmit = async () => {
    if (!assignment) return
    const textError = validateAnswerText(answerText)
    if (textError) {
      setError(textError)
      return
    }
    const text = answerText.trim()
    if (!files.length && !text) {
      setError('Прикрепите файл или напишите текст ответа')
      return
    }
    const filesError = files.length ? validateFiles(files, uploadLimitBytes) : null
    if (filesError) {
      setError(filesError)
      return
    }
    setBusy(true)
    setError('')
    if (files.length) setProgress(1)
    try {
      const result = files.length
        ? submission
          ? await backend.submissions.replace(submission.id, files, setProgress, text || undefined)
          : await backend.submissions.upload(assignment.id, files, setProgress, text || undefined)
        : await backend.submissions.submitText(assignment.id, text)
      if (files.length) setProgress(100)
      toast.success(
        files.length
          ? submission
            ? 'Новая версия работы загружена'
            : 'Работа сдана! Отметка «+» появилась в журнале'
          : 'Текстовый ответ сохранён',
      )
      onUploaded(result)
      setFiles([])
      setAnswerText('')
      setProgress(0)
      onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  if (!assignment) return null
  const hasStoredFiles = existingFiles.length > 0

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={submission ? 'Дополнить работу' : 'Сдать работу'}
      subtitle={assignment.title}
      size="md"
      closeOnBackdrop={!busy}
    >
      <div className="submit-dialog">
        {hasStoredFiles ? (
          <div className="current-file">
            <Paperclip size={16} />
            <div>
              <strong>
                {existingFiles.length > 1
                  ? `Текущие файлы (${existingFiles.length})`
                  : 'Текущий файл'}
              </strong>
              {existingFiles.map((file) => (
                <span key={file.id}>
                  {file.original_name}
                  {file.file_deleted_at
                    ? ' · файл удалён после проверки'
                    : ` · ${formatSize(file.size)}`}
                </span>
              ))}
            </div>
          </div>
        ) : null}

        <div className="submit-text">
          <div className="submit-text__head">
            <span>
              <MessageSquare size={16} /> Ответ текстом
            </span>
            <small
              className={
                answerText.length >= ANSWER_TEXT_LIMIT ? 'submit-text__count is-limit' : 'submit-text__count'
              }
            >
              {answerText.length}/{ANSWER_TEXT_LIMIT}
            </small>
          </div>
          <textarea
            className="submit-text__area"
            rows={3}
            maxLength={ANSWER_TEXT_LIMIT}
            value={answerText}
            onChange={(event) => {
              setAnswerText(event.target.value)
              setError('')
            }}
            placeholder="Напишите короткий ответ или ссылку на работу"
            disabled={busy}
            data-testid="answer-text"
          />
          <span className="submit-text__hint">
            Необязательно. Можно сдать текстом, файлами или приложить и то, и другое. Ссылки в
            тексте станут кликабельными.
          </span>
        </div>

        <div
          className={`dropzone ${dragging ? 'is-dragging' : ''} ${files.length ? 'has-file' : ''}`}
          onDragOver={(event) => {
            event.preventDefault()
            setDragging(true)
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          onClick={() => inputRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault()
              inputRef.current?.click()
            }
          }}
        >
          <input
            ref={inputRef}
            type="file"
            accept={ACCEPT_ATTR}
            multiple
            hidden
            data-testid="file-input"
            onChange={(event) => {
              addFiles(Array.from(event.target.files ?? []))
              event.target.value = ''
            }}
          />
          {files.length ? (
            <div className="dropzone__selected dropzone__selected--multi">
              <div className="dropzone__files">
                {files.map((file, index) => (
                  <div className="dropzone__file-row" key={`${file.name}-${index}`}>
                    <span className="file-kind">{fileKind(file.name).label}</span>
                    <div className="dropzone__file-text">
                      <strong>{file.name}</strong>
                      <span>{formatSize(file.size)}</span>
                    </div>
                    <button
                      type="button"
                      className="icon-btn"
                      aria-label={`Убрать файл ${file.name}`}
                      onClick={(event) => {
                        event.stopPropagation()
                        removeFile(index)
                      }}
                    >
                      <X size={16} />
                    </button>
                  </div>
                ))}
              </div>
              <span className="dropzone__total">
                {files.length} {files.length === 1 ? 'файл' : 'файла'} · {formatSize(totalSize)} из{' '}
                {Math.round(uploadLimitBytes / 1024 / 1024)} МБ · нажмите, чтобы добавить ещё
              </span>
            </div>
          ) : (
            <div className="dropzone__empty">
              <span className="dropzone__icon">
                <UploadCloud size={28} />
              </span>
              <strong>Перетащите файлы сюда</strong>
              <span>или нажмите, чтобы выбрать несколько на устройстве</span>
              <small>
                Office, PDF, TXT, ZIP, RAR, изображения · всего до{' '}
                {Math.round(uploadLimitBytes / 1024 / 1024)} МБ
              </small>
            </div>
          )}
        </div>

        <div className="hint">
          <Info size={16} />
          <span>
            Текст ответа и файлы привяжутся к заданию и вашему профилю. Изменить ответ можно,
            пока преподаватель не поставил оценку.
          </span>
        </div>

        {error ? (
          <div className="error-box" data-testid="submit-error">
            {error}
          </div>
        ) : null}

        {files.length && (busy || progress > 0) ? (
          <div className="progress-wrap" data-testid="upload-progress">
            <div className="progress-track">
              <div className="progress-bar" style={{ width: `${progress}%` }} />
            </div>
            <span>{progress >= 100 ? 'Готово' : `Загрузка… ${progress}%`}</span>
          </div>
        ) : null}

        <div className="modal-actions">
          <button type="button" className="btn btn--ghost" onClick={handleClose} disabled={busy}>
            Отмена
          </button>
          <button
            type="button"
            className="btn btn--primary"
            onClick={handleSubmit}
            disabled={busy || (!files.length && !answerText.trim())}
            data-testid="submit-upload"
          >
            {busy ? (
              <Loader2 className="spin" size={17} />
            ) : !files.length ? (
              <MessageSquare size={17} />
            ) : submission ? (
              <Replace size={17} />
            ) : (
              <FileUp size={17} />
            )}
            {busy
              ? files.length
                ? 'Загружаем…'
                : 'Сохраняем…'
              : !files.length
                ? 'Сохранить ответ'
                : submission
                  ? 'Загрузить новую версию'
                  : 'Сдать работу'}
          </button>
        </div>
      </div>
    </Modal>
  )
}
