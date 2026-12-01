import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react'
import { useAuth } from './AuthContext'
import { useDisciplines } from './DisciplineContext'
import { loadNotifications, type AppNotification } from '../lib/notifications'

interface NotificationsContextValue {
  items: AppNotification[]
  unreadCount: number
  unreadIds: Set<string>
  loading: boolean
  error: string
  refresh: () => Promise<void>
  markRead: (id: string) => void
  markAllRead: () => void
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null)

const POLL_INTERVAL = 60_000

function storageKey(profileId: string): string {
  return `diary_notifications_seen_${profileId}`
}

function loadSeen(profileId: string): Set<string> {
  try {
    const raw = localStorage.getItem(storageKey(profileId))
    if (!raw) return new Set()
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((item): item is string => typeof item === 'string'))
  } catch {
    return new Set()
  }
}

function persistSeen(profileId: string, seen: Set<string>): void {
  try {
    localStorage.setItem(storageKey(profileId), JSON.stringify([...seen]))
  } catch {
    // localStorage может быть недоступен в приватном режиме.
  }
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { profile } = useAuth()
  const { disciplines } = useDisciplines()
  const [items, setItems] = useState<AppNotification[]>([])
  const [seen, setSeen] = useState<Set<string>>(new Set())
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const profileId = profile?.id ?? null
  const role = profile?.role ?? null
  const disciplinesKey = disciplines.map((discipline) => discipline.id).join(',')
  const loadId = useRef(0)

  useEffect(() => {
    if (!profileId) {
      // Старый запрос не должен вернуть чужие уведомления после выхода.
      loadId.current += 1
      setItems([])
      setSeen(new Set())
      setLoading(false)
      setError('')
      return
    }
    setSeen(loadSeen(profileId))
  }, [profileId])

  const refresh = useCallback(async () => {
    if (!profileId || !role) return
    const requestId = ++loadId.current
    setLoading(true)
    setError('')
    try {
      const next = await loadNotifications(role, profileId, disciplines)
      if (loadId.current === requestId) setItems(next)
    } catch (err) {
      if (loadId.current === requestId) setError((err as Error).message)
    } finally {
      if (loadId.current === requestId) setLoading(false)
    }
  }, [profileId, role, disciplines])

  // Перезагружаем при смене профиля, наборе дисциплин и при возврате на вкладку.
  useEffect(() => {
    if (!profileId) return
    void refresh()
  }, [profileId, disciplinesKey, refresh])

  useEffect(() => {
    if (!profileId) return
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refresh()
    }, POLL_INTERVAL)
    const onFocus = () => void refresh()
    window.addEventListener('focus', onFocus)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('focus', onFocus)
    }
  }, [profileId, refresh])

  const markRead = useCallback(
    (id: string) => {
      if (!profileId) return
      setSeen((current) => {
        if (current.has(id)) return current
        const next = new Set(current)
        next.add(id)
        persistSeen(profileId, next)
        return next
      })
    },
    [profileId],
  )

  const markAllRead = useCallback(() => {
    if (!profileId) return
    setSeen((current) => {
      const next = new Set(current)
      for (const item of items) next.add(item.id)
      persistSeen(profileId, next)
      return next
    })
  }, [profileId, items])

  const unreadIds = useMemo(
    () => new Set(items.filter((item) => !seen.has(item.id)).map((item) => item.id)),
    [items, seen],
  )

  const value = useMemo(
    () => ({
      items,
      unreadCount: unreadIds.size,
      unreadIds,
      loading,
      error,
      refresh,
      markRead,
      markAllRead,
    }),
    [items, unreadIds, loading, error, refresh, markRead, markAllRead],
  )

  return <NotificationsContext.Provider value={value}>{children}</NotificationsContext.Provider>
}

export function useNotifications(): NotificationsContextValue {
  const value = useContext(NotificationsContext)
  if (!value) {
    throw new Error('useNotifications должен использоваться внутри NotificationsProvider')
  }
  return value
}
