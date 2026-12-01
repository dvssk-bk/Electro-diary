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
  clearAll: () => void
}

const NotificationsContext = createContext<NotificationsContextValue | null>(null)

const POLL_INTERVAL = 60_000

function storageKey(profileId: string, kind: 'seen' | 'dismissed'): string {
  return `diary_notifications_${kind}_${profileId}`
}

function loadSet(profileId: string, kind: 'seen' | 'dismissed'): Set<string> {
  try {
    const raw = localStorage.getItem(storageKey(profileId, kind))
    if (!raw) return new Set()
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter((item): item is string => typeof item === 'string'))
  } catch {
    return new Set()
  }
}

function persistSet(profileId: string, kind: 'seen' | 'dismissed', value: Set<string>): void {
  try {
    localStorage.setItem(storageKey(profileId, kind), JSON.stringify([...value]))
  } catch {
    // localStorage может быть недоступен в приватном режиме.
  }
}

export function NotificationsProvider({ children }: { children: ReactNode }) {
  const { profile } = useAuth()
  const { disciplines } = useDisciplines()
  const [items, setItems] = useState<AppNotification[]>([])
  const [seen, setSeen] = useState<Set<string>>(new Set())
  const [dismissed, setDismissed] = useState<Set<string>>(new Set())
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
      setDismissed(new Set())
      setLoading(false)
      setError('')
      return
    }
    setSeen(loadSet(profileId, 'seen'))
    setDismissed(loadSet(profileId, 'dismissed'))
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
        persistSet(profileId, 'seen', next)
        return next
      })
    },
    [profileId],
  )

  const visibleItems = useMemo(
    () => items.filter((item) => !dismissed.has(item.id)),
    [items, dismissed],
  )

  const markAllRead = useCallback(() => {
    if (!profileId) return
    setSeen((current) => {
      const next = new Set(current)
      for (const item of visibleItems) next.add(item.id)
      persistSet(profileId, 'seen', next)
      return next
    })
  }, [profileId, visibleItems])

  const clearAll = useCallback(() => {
    if (!profileId) return
    setDismissed((current) => {
      const next = new Set(current)
      for (const item of visibleItems) next.add(item.id)
      persistSet(profileId, 'dismissed', next)
      return next
    })
  }, [profileId, visibleItems])

  const unreadIds = useMemo(
    () =>
      new Set(visibleItems.filter((item) => !seen.has(item.id)).map((item) => item.id)),
    [visibleItems, seen],
  )

  const value = useMemo(
    () => ({
      items: visibleItems,
      unreadCount: unreadIds.size,
      unreadIds,
      loading,
      error,
      refresh,
      markRead,
      markAllRead,
      clearAll,
    }),
    [
      visibleItems,
      unreadIds,
      loading,
      error,
      refresh,
      markRead,
      markAllRead,
      clearAll,
    ],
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
