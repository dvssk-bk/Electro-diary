import { useEffect, useRef, useState, type DragEvent } from 'react'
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
import type { ExtraAssignment, ExtraSubmission } from '../lib/types'
import { backend } from '../lib/api'
import {
  ACCEPT_ATTR,
  fileKind,
  isAcceptedFile,
  validateFile,
} from '../lib/fileTypes'
import { formatSize, shortName } from '../lib/format'
import { uploadLimitBytes } from '../lib/supabase'
import { ANSWER_TEXT_LIMIT, validateAnswerText } from '../lib/answerText'
import { useToast } from '../context/ToastContext'

interface ExtraSubmitDialogProps {
  open: boolean
  onClose: () => void
  assignment: ExtraAssignment | null
  submission?: ExtraSubmission | null
  onUploaded: (submission: ExtraSubmission) => void
}

export function ExtraSubmitDialog({
  open,
  onClose,
  assignment,
  submission,
  onUploaded,
}: ExtraSubmitDialogProps) {
  const [file, setFile] = useState<File | null>(null)
  const [answerText, setAnswerText] = useState('')
  const [error, setError] = useState('')
  const [progress, setProgress] = useState(0)
  const [busy, setBusy] = useState(false)
  const [dragging, setDragging] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const toast = useToast()

  useEffect(() => {
    if (!open) return
    setFile(null)
    setAnswerText(submission?.answer_text ?? '')
    setError('')
    setProgress(0)
  }, [open, assignment?.id, submission?.id, submission?.answer_text])

  const handleClose = () => {
    if (busy) return
    setFile(null)
    setAnswerText('')
    setError('')
    setProgress(0)
    onClose()
  }

  const pickFile = (value: File | null | undefined) => {
    if (!value) return
    if (!isAcceptedFile(value)) {
      setError('Неподдерживаемый формат файла. Выберите Office, PDF, TXT, ZIP или RAR.')
      setFile(null)
      return
    }
    const validation = validateFile(value, uploadLimitBytes)
    if (validation) {
      setError(validation)
      setFile(null)
      return
    }
    setError('')
    setFile(value)
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    event.preventDefault()
    setDragging(false)
    pickFile(event.dataTransfer.files?.[0])
  }

  const handleSubmit = async () => {
    if (!assignment) return
    const textError = validateAnswerText(answerText)
    if (textError) {
      setError(textError)
      return
    }
    const text = answerText.trim()
    if (!file && !text) {
      setError('Прикрепите файл или напишите текст ответа')
      return
    }
    setBusy(true)
    setError('')
    if (file) setProgress(1)
    try {
      const result = file
        ? await backend.extra.upload(assignment.id, file, setProgress, text || undefined)
        : await backend.extra.submitText(assignment.id, text)
      if (file) setProgress(100)
      toast.success(
        file
          ? submission
            ? 'Новая версия доп. работы загружена'
            : 'Доп. работа сдана!'
          : 'Текстовый ответ сохранён',
      )
      onUploaded(result)
      setFile(null)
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
  const kind = file ? fileKind(file.name) : null
  const hasCurrentFile = Boolean(submission?.original_name)

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={submission ? 'Изменить работу' : 'Сдать доп. задание'}
      subtitle={
        assignment.teacher_name
          ? `${assignment.title} · ${shortName(assignment.teacher_name)}`
          : assignment.title
      }
      size="md"
      closeOnBackdrop={!busy}
    >
      <div className="submit-dialog">
        {submission?.answer_text ? (
          <div className="current-file">
            <MessageSquare size={16} />
            <div>
              <strong>Текущий ответ</strong>
              <span>{submission.answer_text}</span>
            </div>
          </div>
        ) : null}

        {hasCurrentFile ? (
          <div className="current-file">
            <Paperclip size={16} />
            <div>
              <strong>Текущий файл</strong>
              <span>
                {submission?.original_name}
                {submission?.file_deleted_at
                  ? ' · файл удалён после проверки'
                  : submission?.size != null
                    ? ` · ${formatSize(submission.size)}`
                    : ''}
              </span>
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
                answerText.length >= ANSWER_TEXT_LIMIT
                  ? 'submit-text__count is-limit'
                  : 'submit-text__count'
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
            data-testid="extra-answer-text"
          />
          <span className="submit-text__hint">
            Необязательно. Можно сдать текстом, файлом или приложить и то, и другое. Ссылки в
            тексте станут кликабельными.
          </span>
        </div>

        <div
          className={`dropzone ${dragging ? 'is-dragging' : ''} ${file ? 'has-file' : ''}`}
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
            hidden
            data-testid="extra-file-input"
            onChange={(event) => {
              pickFile(event.target.files?.[0])
              event.target.value = ''
            }}
          />
          {file ? (
            <div className="dropzone__selected">
              <span className="file-kind">{kind?.label}</span>
              <div className="dropzone__file-text">
                <strong>{file.name}</strong>
                <span>
                  {formatSize(file.size)} · нажмите, чтобы выбрать другой файл
                </span>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Убрать файл"
                onClick={(event) => {
                  event.stopPropagation()
                  setFile(null)
                  setError('')
                }}
              >
                <X size={17} />
              </button>
            </div>
          ) : (
            <div className="dropzone__empty">
              <span className="dropzone__icon">
                <UploadCloud size={28} />
              </span>
              <strong>Перетащите файл сюда</strong>
              <span>или нажмите, чтобы выбрать на устройстве</span>
              <small>
                Office, PDF, TXT, ZIP, RAR · до{' '}
                {Math.round(uploadLimitBytes / 1024 / 1024)} МБ
              </small>
            </div>
          )}
        </div>

        <div className="hint">
          <Info size={16} />
          <span>
            Текст ответа и файл привяжутся к доп. заданию и вашему профилю. Изменить ответ
            можно, пока преподаватель не поставил баллы.
          </span>
        </div>

        {error ? (
          <div className="error-box" data-testid="extra-submit-error">
            {error}
          </div>
        ) : null}

        {file && (busy || progress > 0) ? (
          <div className="progress-wrap">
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
            disabled={busy || (!file && !answerText.trim())}
            data-testid="extra-submit"
          >
            {busy ? (
              <Loader2 className="spin" size={17} />
            ) : !file ? (
              <MessageSquare size={17} />
            ) : submission ? (
              <Replace size={17} />
            ) : (
              <FileUp size={17} />
            )}
            {busy
              ? file
                ? 'Загружаем…'
                : 'Сохраняем…'
              : !file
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
