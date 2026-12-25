import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react'

/**
 * Режим эффектов страницы:
 * - optimal — все украшения и анимации как обычно;
 * - minimal — украшения без анимаций и без тяжёлых слоёв;
 * - off — никаких украшений, анимаций и переходов.
 */
export type EffectsMode = 'optimal' | 'minimal' | 'off'

export const EFFECTS_MODES: EffectsMode[] = ['optimal', 'minimal', 'off']

const STORAGE_KEY = 'diary_effects_mode'

interface EffectsContextValue {
  mode: EffectsMode
  setMode: (mode: EffectsMode) => void
}

const EffectsContext = createContext<EffectsContextValue | null>(null)

export function normalizeEffectsMode(value: string | null | undefined): EffectsMode {
  return value === 'minimal' || value === 'off' ? value : 'optimal'
}

function readStoredMode(): EffectsMode {
  try {
    return normalizeEffectsMode(localStorage.getItem(STORAGE_KEY))
  } catch {
    return 'optimal'
  }
}

function applyMode(mode: EffectsMode): void {
  if (typeof document === 'undefined') return
  document.documentElement.dataset.effects = mode
}

export function EffectsProvider({ children }: { children: ReactNode }) {
  const [mode, setModeState] = useState<EffectsMode>(() => {
    const initial = readStoredMode()
    applyMode(initial)
    return initial
  })

  const setMode = useCallback((next: EffectsMode) => {
    const value = normalizeEffectsMode(next)
    setModeState(value)
    applyMode(value)
    try {
      localStorage.setItem(STORAGE_KEY, value)
    } catch {
      // localStorage может быть недоступен в приватном режиме.
    }
  }, [])

  useEffect(() => {
    applyMode(mode)
  }, [mode])

  // Настройка общая для вкладок: если изменили в одной, применится в другой.
  useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key !== STORAGE_KEY) return
      const value = normalizeEffectsMode(event.newValue)
      setModeState(value)
      applyMode(value)
    }
    window.addEventListener('storage', onStorage)
    return () => window.removeEventListener('storage', onStorage)
  }, [])

  const value = useMemo(() => ({ mode, setMode }), [mode, setMode])

  return <EffectsContext.Provider value={value}>{children}</EffectsContext.Provider>
}

export function useEffects(): EffectsContextValue {
  const value = useContext(EffectsContext)
  if (!value) throw new Error('useEffects должен использоваться внутри EffectsProvider')
  return value
}
