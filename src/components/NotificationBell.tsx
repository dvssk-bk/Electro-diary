import { useEffect, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import {
  AlertTriangle,
  Bell,
  CheckCheck,
  ClipboardCheck,
  Clock,
  Gift,
  Inbox,
  Loader2,
  MessageSquare,
  RefreshCw,
  Star,
  Trash2,
} from 'lucide-react'
import { useNotifications } from '../context/NotificationsContext'
import {
  formatNotificationTime,
  type NotificationKind,
} from '../lib/notifications'

const KIND_ICONS: Record<NotificationKind, typeof Bell> = {
  grade: Star,
  review: ClipboardCheck,
  appeal: AlertTriangle,
  annotation: MessageSquare,
  deadline: Clock,
  overdue: AlertTriangle,
  extra: Gift,
}

/** Колокольчик в шапке: центр уведомлений студента и преподавателя. */
export function NotificationBell() {
  const {
    items,
    unreadCount,
    unreadIds,
    loading,
    error,
    refresh,
    markRead,
    markAllRead,
    clearAll,
  } = useNotifications()
  const [open, setOpen] = useState(false)
  const containerRef = useRef<HTMLDivElement | null>(null)
  const navigate = useNavigate()

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) {
        setOpen(false)
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    document.addEventListener('keydown', onKeyDown)
    return () => {
      document.removeEventListener('pointerdown', onPointerDown)
      document.removeEventListener('keydown', onKeyDown)
    }
  }, [open])

  const openItem = (id: string, href: string) => {
    markRead(id)
    setOpen(false)
    navigate(href)
  }

  return (
    <div className="notifications" ref={containerRef}>
      <button
        type="button"
        className="icon-btn icon-btn--ghost notifications__trigger"
        onClick={() => setOpen((current) => !current)}
        aria-label={
          unreadCount > 0 ? `Уведомления, новых: ${unreadCount}` : 'Уведомления'
        }
        aria-haspopup="dialog"
        aria-expanded={open}
        title="Уведомления"
        data-testid="notifications-trigger"
      >
        <Bell size={19} />
        {unreadCount > 0 ? (
          <span className="notifications__badge" aria-hidden="true">
            {unreadCount > 9 ? '9+' : unreadCount}
          </span>
        ) : null}
      </button>

      {open ? (
        <div className="notifications__panel" role="dialog" aria-label="Уведомления">
          <div className="notifications__head">
            <div className="notifications__heading">
              <strong>Уведомления</strong>
              {unreadCount > 0 ? (
                <span className="notifications__counter">новых: {unreadCount}</span>
              ) : null}
            </div>
            <div className="notifications__actions">
              {unreadCount > 0 ? (
                <button
                  type="button"
                  className="notifications__mark"
                  onClick={markAllRead}
                >
                  <CheckCheck size={14} /> Прочитать все
                </button>
              ) : null}
              {items.length > 0 ? (
                <button
                  type="button"
                  className="notifications__clear"
                  onClick={clearAll}
                  aria-label="Очистить уведомления"
                  title="Очистить уведомления"
                  data-testid="notifications-clear"
                >
                  <Trash2 size={14} />
                </button>
              ) : null}
              <button
                type="button"
                className="notifications__refresh"
                onClick={() => void refresh()}
                aria-label="Обновить уведомления"
                title="Обновить"
              >
                <RefreshCw className={loading ? 'spin' : ''} size={14} />
              </button>
            </div>
          </div>

          <div className="notifications__body">
            {loading && items.length === 0 ? (
              <div className="notifications__empty">
                <Loader2 className="spin" size={20} />
                <span>Загружаем уведомления…</span>
              </div>
            ) : items.length === 0 ? (
              <div className="notifications__empty">
                <Inbox size={24} />
                <span>{error || 'Пока всё спокойно — новых уведомлений нет.'}</span>
              </div>
            ) : (
              items.map((item) => {
                const Icon = KIND_ICONS[item.kind]
                const unread = unreadIds.has(item.id)
                return (
                  <button
                    key={item.id}
                    type="button"
                    className={`notification notification--${item.tone}${
                      unread ? ' is-unread' : ''
                    }`}
                    onClick={() => openItem(item.id, item.href)}
                    data-testid="notification-item"
                  >
                    <span className="notification__icon" aria-hidden="true">
                      <Icon size={17} />
                    </span>
                    <span className="notification__content">
                      <span className="notification__title">{item.title}</span>
                      <span className="notification__text">{item.message}</span>
                      <span className="notification__time">
                        {formatNotificationTime(item)}
                      </span>
                    </span>
                    {unread ? <span className="notification__dot" aria-hidden="true" /> : null}
                  </button>
                )
              })
            )}
          </div>

          {error && items.length > 0 ? (
            <div className="notifications__error">{error}</div>
          ) : null}
        </div>
      ) : null}
    </div>
  )
}
