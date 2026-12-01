import { Fragment, useRef, useState, type ChangeEvent, type FormEvent } from 'react'
import { ImagePlus, Loader2, Save, Snowflake, Trash2 } from 'lucide-react'
import { Avatar } from './Avatar'
import { ErrorBox } from './Feedback'
import { SeasonalScene } from './SeasonalScene'
import { useAuth } from '../context/AuthContext'
import { useToast } from '../context/ToastContext'
import { backend } from '../lib/api'
import { prepareCover } from '../lib/avatar'
import { MONTHS_NOM, daysInMonth, formatBirthday } from '../lib/birthday'
import {
  PROFILE_GRADIENTS,
  SEASONAL_GRADIENTS,
  accentStyle,
  coverStyle,
  normalizeAccent,
  normalizeCover,
  normalizeEmoji,
  normalizeFrame,
  normalizePageBackground,
  normalizePattern,
  patternStyle,
  seasonalThemeOf,
  validateAccent,
  validateBirthday,
  validateCover,
  validateEmoji,
  validateFrame,
  validatePageBackground,
  validatePattern,
} from '../lib/profile'
import { automaticSeasonalTheme, resolveSeasonalThemes } from '../lib/season'
import type { Profile } from '../lib/types'

/** Готовые цвета рамки: клик — и цвет выбран, как из палитры. */
const FRAME_PRESETS = [
  '#ff5f6d',
  '#ffd452',
  '#4fd18a',
  '#58a6ff',
  '#c77dff',
  '#ffa94d',
  '#ff7a1a',
  '#1f7fa8',
  '#243b55',
]
/** Спокойные акценты, которые хорошо смотрятся на светлой карточке профиля. */
const ACCENT_PRESETS = [
  { value: '#3b82f6', label: 'Синий' },
  { value: '#0ea5e9', label: 'Небесный' },
  { value: '#10b981', label: 'Изумрудный' },
  { value: '#84cc16', label: 'Лаймовый' },
  { value: '#f59e0b', label: 'Янтарный' },
  { value: '#f97316', label: 'Оранжевый' },
  { value: '#ef4444', label: 'Красный' },
  { value: '#ec4899', label: 'Розовый' },
  { value: '#8b5cf6', label: 'Фиолетовый' },
  { value: '#64748b', label: 'Графитовый' },
]
const FALLBACK_COLORS = { color1: '#58a6ff', color2: '#c77dff' }
const ACCENT_FALLBACK = { color1: '#3b82f6', color2: '#8b5cf6' }

/** Варианты фона и обложки берём из общего каталога градиентов. */
const GRADIENT_PRESETS = PROFILE_GRADIENTS.map((item) => ({
  value: item.value,
  label: item.label,
}))
const PATTERN_PRESETS = [{ value: '', label: 'Без фона' }, ...GRADIENT_PRESETS]
const COVER_PRESETS = [{ value: '', label: 'Без обложки' }, ...GRADIENT_PRESETS]
const PAGE_PRESETS = [{ value: '', label: 'Без фона' }, ...GRADIENT_PRESETS]

/** Эмодзи-аватары, разложенные по темам: вкладки не дают списку разрастись. */
const EMOJI_THEMES = [
  {
    id: 'animals',
    label: 'Животные',
    emojis: ['🦊', '🐼', '🐸', '🐱', '🐶', '🦉', '🐨', '🦁', '🐧', '🐢', '🐹', '🐰'],
  },
  {
    id: 'study',
    label: 'Учёба',
    emojis: ['🎓', '📚', '✏️', '🔬', '💡', '🧪', '🧮', '🎒'],
  },
  {
    id: 'tech',
    label: 'Техника',
    emojis: ['🚀', '💻', '🎧', '🎮', '🛸', '📱', '🤖', '🕹️'],
  },
  {
    id: 'sport',
    label: 'Спорт',
    emojis: ['⚽', '🏀', '🎾', '🏆', '🏃', '🚴', '🏐', '🥇'],
  },
  {
    id: 'food',
    label: 'Еда',
    emojis: ['🍕', '🍩', '🍎', '🍉', '🍦', '☕', '🍿', '🥑'],
  },
  {
    id: 'style',
    label: 'Стиль',
    emojis: ['🌸', '⭐', '🌈', '🌙', '🔥', '❄️', '🌻', '🍀'],
  },
] as const

function splitFrame(value: string | null | undefined): {
  color1: string
  color2: string
  gradient: boolean
  enabled: boolean
} {
  const frame = normalizeFrame(value)
  if (!frame) {
    return { ...FALLBACK_COLORS, gradient: false, enabled: false }
  }
  const [color1, color2] = frame.split(',')
  return {
    color1,
    color2: color2 ?? FALLBACK_COLORS.color2,
    gradient: Boolean(color2),
    enabled: true,
  }
}

function splitAccent(value: string | null | undefined): {
  color1: string
  color2: string
  gradient: boolean
  enabled: boolean
} {
  const accent = normalizeAccent(value)
  if (!accent) {
    return { ...ACCENT_FALLBACK, gradient: false, enabled: false }
  }
  const [color1, color2] = accent.split(',')
  return {
    color1,
    color2: color2 ?? ACCENT_FALLBACK.color2,
    gradient: Boolean(color2),
    enabled: true,
  }
}

function pad2(value: number): string {
  return String(value).padStart(2, '0')
}

/**
 * Формы «Акцентный цвет», «Фон карточки», «Эмодзи-аватар», «Рамка аватара»
 * и «День рождения». Каждая форма отправляет только своё поле
 * (updateMine — патч), поэтому они не затирают контакты и описание.
 *
 * `visibleSection` позволяет держать все формы смонтированными, но показывать
 * только выбранную вкладку: так не теряются несохранённые значения.
 */
export function ProfileExtrasForm({
  profile,
  onSaved,
  visibleSection,
}: {
  profile: Profile
  onSaved?: (value: Profile) => void
  visibleSection?: 'main' | 'appearance' | 'none'
}) {
  const toast = useToast()
  const { refreshProfile } = useAuth()

  const initialFrame = splitFrame(profile.avatar_frame)
  const [color1, setColor1] = useState(initialFrame.color1)
  const [color2, setColor2] = useState(initialFrame.color2)
  const [gradient, setGradient] = useState(initialFrame.gradient)
  const [frameEnabled, setFrameEnabled] = useState(initialFrame.enabled)
  const [frameSaving, setFrameSaving] = useState(false)
  const [frameError, setFrameError] = useState('')

  const initialAccent = splitAccent(profile.accent_color)
  const [accentColor1, setAccentColor1] = useState(initialAccent.color1)
  const [accentColor2, setAccentColor2] = useState(initialAccent.color2)
  const [accentGradient, setAccentGradient] = useState(initialAccent.gradient)
  const [accentEnabled, setAccentEnabled] = useState(initialAccent.enabled)
  const [accentSaving, setAccentSaving] = useState(false)
  const [accentError, setAccentError] = useState('')

  const [cover, setCover] = useState(normalizeCover(profile.profile_cover) ?? '')
  const [coverMode, setCoverMode] = useState<'gradient' | 'image' | 'none'>(
    profile.profile_cover_url ? 'image' : normalizeCover(profile.profile_cover) ? 'gradient' : 'none',
  )
  const [coverSaving, setCoverSaving] = useState(false)
  const [coverUploading, setCoverUploading] = useState(false)
  const [coverError, setCoverError] = useState('')
  const [coverZoom, setCoverZoom] = useState(profile.profile_cover_zoom ?? 100)
  const [coverX, setCoverX] = useState(profile.profile_cover_x ?? 0)
  const [coverY, setCoverY] = useState(profile.profile_cover_y ?? 0)
  const [coverPositionSaving, setCoverPositionSaving] = useState(false)
  const coverInputRef = useRef<HTMLInputElement | null>(null)

  const [pageBackground, setPageBackground] = useState(
    normalizePageBackground(profile.page_background) ?? '',
  )
  const [pageSaving, setPageSaving] = useState(false)
  const [pageError, setPageError] = useState('')

  const [pattern, setPattern] = useState(normalizePattern(profile.card_pattern) ?? '')
  const [patternSaving, setPatternSaving] = useState(false)
  const [patternError, setPatternError] = useState('')

  const [avatarEmoji, setAvatarEmoji] = useState(normalizeEmoji(profile.avatar_emoji) ?? '')
  const [emojiTheme, setEmojiTheme] = useState<string>(() => {
    const current = normalizeEmoji(profile.avatar_emoji)
    return (
      EMOJI_THEMES.find(
        (theme) => current && (theme.emojis as readonly string[]).includes(current),
      )?.id ?? EMOJI_THEMES[0].id
    )
  })
  const [emojiSaving, setEmojiSaving] = useState(false)
  const [emojiError, setEmojiError] = useState('')

  const initialBirthday = /^(\d{2})-(\d{2})$/.exec(profile.birthday_md ?? '')
  const [month, setMonth] = useState(initialBirthday ? initialBirthday[1] : '')
  const [day, setDay] = useState(initialBirthday ? initialBirthday[2] : '')
  const [birthdaySaving, setBirthdaySaving] = useState(false)
  const [birthdayError, setBirthdayError] = useState('')

  const draftFrame = gradient ? `${color1},${color2}` : color1
  const draftAccent = accentGradient ? `${accentColor1},${accentColor2}` : accentColor1
  const seasonalThemes = resolveSeasonalThemes()
  // Если свой фон не выбран, сезонная сцена включается автоматически.
  const autoTheme = pageBackground ? null : automaticSeasonalTheme()
  const showMain = visibleSection === undefined || visibleSection === 'main'
  const showAppearance = visibleSection === undefined || visibleSection === 'appearance'

  const saveAccent = async (event: FormEvent) => {
    event.preventDefault()
    setAccentError('')
    const value = accentEnabled ? draftAccent : null
    const message = validateAccent(value)
    if (message) {
      setAccentError(message)
      return
    }
    setAccentSaving(true)
    try {
      const updated = await backend.profiles.updateMine({ accent_color: value })
      await refreshProfile()
      onSaved?.(updated)
      toast.success(value ? 'Акцентный цвет сохранён' : 'Акцентный цвет убран')
    } catch (err) {
      setAccentError((err as Error).message)
    } finally {
      setAccentSaving(false)
    }
  }

  const saveCover = async (event: FormEvent) => {
    event.preventDefault()
    setCoverError('')
    if (coverMode === 'image') return
    const value = coverMode === 'none' ? null : cover || null
    const message = validateCover(value)
    if (message) {
      setCoverError(message)
      return
    }
    setCoverSaving(true)
    try {
      // Своя картинка важнее градиента, поэтому перед сохранением градиента
      // (или «Без обложки») удаляем загруженный файл.
      if (profile.profile_cover_url) {
        await backend.profiles.removeCover()
      }
      const updated = await backend.profiles.updateMine({ profile_cover: value })
      await refreshProfile()
      onSaved?.(updated)
      setCoverMode(value ? 'gradient' : 'none')
      toast.success(value ? 'Обложка сохранена' : 'Обложка убрана')
    } catch (err) {
      setCoverError((err as Error).message)
    } finally {
      setCoverSaving(false)
    }
  }

  const saveCoverPosition = async () => {
    setCoverError('')
    setCoverPositionSaving(true)
    try {
      const updated = await backend.profiles.updateMine({
        profile_cover_zoom: coverZoom,
        profile_cover_x: coverX,
        profile_cover_y: coverY,
      })
      await refreshProfile()
      onSaved?.(updated)
      toast.success('Положение обложки сохранено')
    } catch (err) {
      setCoverError((err as Error).message)
    } finally {
      setCoverPositionSaving(false)
    }
  }

  const chooseCoverFile = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    setCoverError('')
    setCoverUploading(true)
    try {
      const prepared = await prepareCover(file)
      const updated = await backend.profiles.uploadCover(prepared)
      await refreshProfile()
      onSaved?.(updated)
      setCoverMode('image')
      toast.success('Своя обложка сохранена')
    } catch (err) {
      setCoverError((err as Error).message)
    } finally {
      setCoverUploading(false)
    }
  }

  const removeCoverImage = async () => {
    setCoverError('')
    setCoverUploading(true)
    try {
      const updated = await backend.profiles.removeCover()
      await refreshProfile()
      onSaved?.(updated)
      const saved = normalizeCover(updated.profile_cover) ?? ''
      setCover(saved)
      setCoverMode(saved ? 'gradient' : 'none')
      toast.success('Своя обложка удалена')
    } catch (err) {
      setCoverError((err as Error).message)
    } finally {
      setCoverUploading(false)
    }
  }

  const savePattern = async (event: FormEvent) => {
    event.preventDefault()
    setPatternError('')
    const value = pattern || null
    const message = validatePattern(value)
    if (message) {
      setPatternError(message)
      return
    }
    setPatternSaving(true)
    try {
      const updated = await backend.profiles.updateMine({ card_pattern: value })
      await refreshProfile()
      onSaved?.(updated)
      toast.success(value ? 'Узор фона сохранён' : 'Узор фона убран')
    } catch (err) {
      setPatternError((err as Error).message)
    } finally {
      setPatternSaving(false)
    }
  }

  const savePageBackground = async (event: FormEvent) => {
    event.preventDefault()
    setPageError('')
    const value = pageBackground || null
    const message = validatePageBackground(value)
    if (message) {
      setPageError(message)
      return
    }
    const seasonal = seasonalThemeOf(value)
    const alreadySaved = seasonalThemeOf(profile.page_background) === seasonal
    if (seasonal && !alreadySaved && !resolveSeasonalThemes()[seasonal]) {
      setPageError('Это сезонное оформление сейчас недоступно')
      return
    }
    setPageSaving(true)
    try {
      const updated = await backend.profiles.updateMine({ page_background: value })
      await refreshProfile()
      onSaved?.(updated)
      toast.success(value ? 'Фон страницы сохранён' : 'Фон страницы убран')
    } catch (err) {
      setPageError((err as Error).message)
    } finally {
      setPageSaving(false)
    }
  }

  const saveEmoji = async (event: FormEvent) => {
    event.preventDefault()
    setEmojiError('')
    const value = avatarEmoji || null
    const message = validateEmoji(value)
    if (message) {
      setEmojiError(message)
      return
    }
    setEmojiSaving(true)
    try {
      const updated = await backend.profiles.updateMine({ avatar_emoji: value })
      await refreshProfile()
      onSaved?.(updated)
      toast.success(value ? 'Эмодзи-аватар сохранён' : 'Эмодзи-аватар убран')
    } catch (err) {
      setEmojiError((err as Error).message)
    } finally {
      setEmojiSaving(false)
    }
  }

  const saveFrame = async (event: FormEvent) => {
    event.preventDefault()
    setFrameError('')
    const value = frameEnabled ? draftFrame : null
    const message = validateFrame(value)
    if (message) {
      setFrameError(message)
      return
    }
    setFrameSaving(true)
    try {
      const updated = await backend.profiles.updateMine({ avatar_frame: value })
      await refreshProfile()
      onSaved?.(updated)
      toast.success(value ? 'Рамка сохранена' : 'Рамка снята')
    } catch (err) {
      setFrameError((err as Error).message)
    } finally {
      setFrameSaving(false)
    }
  }

  const saveBirthday = async (event: FormEvent) => {
    event.preventDefault()
    setBirthdayError('')
    const value = month && day ? `${month}-${day}` : null
    const message = validateBirthday(value)
    if (message) {
      setBirthdayError(message)
      return
    }
    setBirthdaySaving(true)
    try {
      const updated = await backend.profiles.updateMine({ birthday_md: value })
      await refreshProfile()
      onSaved?.(updated)
      toast.success(value ? `День рождения: ${formatBirthday(value)}` : 'День рождения скрыт')
    } catch (err) {
      setBirthdayError((err as Error).message)
    } finally {
      setBirthdaySaving(false)
    }
  }

  const changeMonth = (value: string) => {
    setMonth(value)
    if (value && day && Number(day) > daysInMonth(Number(value))) {
      setDay('')
    }
  }

  const dayOptions = month
    ? Array.from({ length: daysInMonth(Number(month)) }, (_, index) => index + 1)
    : []
  const activeEmojiTheme = EMOJI_THEMES.find((theme) => theme.id === emojiTheme) ?? EMOJI_THEMES[0]

  return (
    <>
      <form className="profile-form" onSubmit={saveCover} hidden={!showAppearance}>
        <div>
          <span className="eyebrow">Оформление</span>
          <h2>Обложка профиля</h2>
          <p className="muted">
            Полоса над аватаром: готовый градиент или своя картинка. Обложку видят все, кто
            открывает профиль; на читаемость имени и контактов она не влияет.
          </p>
        </div>

        <div className="cover-grid" role="group" aria-label="Обложка профиля">
          {COVER_PRESETS.map((preset, index) => {
            const selected =
              coverMode === (preset.value ? 'gradient' : 'none') && cover === preset.value
            return (
              <Fragment key={preset.value || 'none'}>
                <button
                  type="button"
                  className="cover-choice"
                  style={coverStyle(preset.value)}
                  aria-pressed={selected}
                  onClick={() => {
                    setCover(preset.value)
                    setCoverMode(preset.value ? 'gradient' : 'none')
                  }}
                >
                  <span
                    className="cover-choice__preview"
                    aria-hidden="true"
                    style={preset.value ? undefined : { backgroundImage: 'none' }}
                  />
                  <span>{preset.label}</span>
                </button>

                {index === 0 ? (
                  <button
                    type="button"
                    className="cover-choice cover-choice--upload"
                    aria-pressed={coverMode === 'image'}
                    onClick={() => coverInputRef.current?.click()}
                    disabled={coverUploading}
                  >
                    {profile.profile_cover_url ? (
                      <span
                        className="cover-choice__preview"
                        aria-hidden="true"
                        style={{ backgroundImage: `url("${profile.profile_cover_url}")` }}
                      />
                    ) : (
                      <span
                        className="cover-choice__preview cover-choice__preview--empty"
                        aria-hidden="true"
                      >
                        {coverUploading ? (
                          <Loader2 className="spin" size={16} />
                        ) : (
                          <ImagePlus size={16} />
                        )}
                      </span>
                    )}
                    <span>{profile.profile_cover_url ? 'Своя' : 'Своя картинка'}</span>
                  </button>
                ) : null}
              </Fragment>
            )
          })}
        </div>

        <input
          ref={coverInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={chooseCoverFile}
          hidden
        />

        <div className="cover-hint">
          <span className="muted">
            JPG, PNG или WebP до 10 МБ. Картинка обрезается по центру до 1200×480.
          </span>
          {profile.profile_cover_url ? (
            <button
              type="button"
              className="btn btn--ghost btn--sm"
              onClick={removeCoverImage}
              disabled={coverUploading}
            >
              <Trash2 size={14} /> Удалить свою обложку
            </button>
          ) : null}
        </div>

        {profile.profile_cover_url ? (
          <div className="cover-position">
            <div
              className="cover-position__strip"
              style={coverStyle(cover, profile.profile_cover_url, coverZoom, coverX, coverY)}
              aria-hidden="true"
            >
              <span className="profile-cover__image" />
            </div>
            <div className="cover-position__controls">
              <label className="cover-range">
                <span>Масштаб · {coverZoom}%</span>
                <input
                  type="range"
                  min={100}
                  max={250}
                  step={5}
                  value={coverZoom}
                  onChange={(event) => setCoverZoom(Number(event.target.value))}
                  data-testid="cover-zoom"
                />
              </label>
              <label className="cover-range">
                <span>Сдвиг по горизонтали · {coverX}%</span>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  value={coverX}
                  onChange={(event) => setCoverX(Number(event.target.value))}
                  data-testid="cover-offset-x"
                />
              </label>
              <label className="cover-range">
                <span>Сдвиг по вертикали · {coverY}%</span>
                <input
                  type="range"
                  min={-50}
                  max={50}
                  step={1}
                  value={coverY}
                  onChange={(event) => setCoverY(Number(event.target.value))}
                  data-testid="cover-offset-y"
                />
              </label>
            </div>
            <div className="cover-hint">
              <span className="muted">
                Настройте кадр: так обложка будет выглядеть в профиле.
              </span>
              <div className="cover-hint__actions">
                <button
                  type="button"
                  className="btn btn--ghost btn--sm"
                  onClick={() => {
                    setCoverZoom(100)
                    setCoverX(0)
                    setCoverY(0)
                  }}
                  disabled={coverPositionSaving}
                >
                  Сбросить кадр
                </button>
                <button
                  type="button"
                  className="btn btn--primary btn--sm"
                  onClick={saveCoverPosition}
                  disabled={coverPositionSaving}
                  data-testid="save-cover-position"
                >
                  {coverPositionSaving ? (
                    <Loader2 className="spin" size={15} />
                  ) : (
                    <Save size={15} />
                  )}
                  Сохранить кадр
                </button>
              </div>
            </div>
          </div>
        ) : null}

        {coverError ? <ErrorBox>{coverError}</ErrorBox> : null}

        {coverMode === 'image' ? (
          <p className="muted profile-form__note">
            Своя обложка применяется сразу — сохранять её не нужно.
          </p>
        ) : (
          <div className="profile-form__actions">
            <button type="submit" className="btn btn--primary" disabled={coverSaving}>
              {coverSaving ? <Loader2 className="spin" size={16} /> : <Save size={16} />}
              Сохранить обложку
            </button>
          </div>
        )}
      </form>

      <form className="profile-form" onSubmit={saveAccent} hidden={!showAppearance}>
        <div>
          <span className="eyebrow">Оформление</span>
          <h2>Акцентный цвет</h2>
          <p className="muted">
            Цветная полоса в карточке профиля: один цвет или градиент из двух. Акцент виден
            вам, одногруппникам и всем, кто открывает профиль. На журнал и оценки он не влияет.
          </p>
        </div>

        <div
          className={`accent-preview${accentEnabled ? '' : ' accent-preview--none'}`}
          style={accentStyle(accentEnabled ? draftAccent : null)}
        >
          <span className="accent-preview__bar" />
          <span className="accent-preview__label">
            {accentEnabled
              ? 'Так выглядит верх карточки'
              : 'Акцент не выбран — оформление по умолчанию'}
          </span>
        </div>

        <div className="frame-editor__colors">
          <label className="color-well">
            <input
              type="color"
              value={accentColor1}
              onChange={(event) => {
                setAccentColor1(event.target.value)
                setAccentEnabled(true)
              }}
            />
            <span>Цвет 1</span>
          </label>
          <label className="color-well">
            <input
              type="color"
              value={accentColor2}
              disabled={!accentGradient}
              onChange={(event) => {
                setAccentColor2(event.target.value)
                setAccentEnabled(true)
              }}
            />
            <span>Цвет 2</span>
          </label>
          <label className="frame-check">
            <input
              type="checkbox"
              checked={accentGradient}
              onChange={(event) => {
                setAccentGradient(event.target.checked)
                setAccentEnabled(true)
              }}
            />
            Градиент
          </label>
        </div>

        <div className="frame-swatches" role="group" aria-label="Акцентные цвета">
          {ACCENT_PRESETS.map((preset) => (
            <button
              key={preset.value}
              type="button"
              className="frame-swatch"
              style={{ background: preset.value }}
              aria-label={preset.label}
              title={preset.label}
              aria-pressed={accentEnabled && accentColor1.toLowerCase() === preset.value}
              onClick={() => {
                setAccentColor1(preset.value)
                setAccentEnabled(true)
              }}
            />
          ))}
          <button
            type="button"
            className="frame-swatch frame-swatch--none"
            aria-label="Без акцента"
            title="Без акцента"
            aria-pressed={!accentEnabled}
            onClick={() => setAccentEnabled(false)}
          >
            ✕
          </button>
        </div>

        {accentError ? <ErrorBox>{accentError}</ErrorBox> : null}

        <div className="profile-form__actions">
          <button type="submit" className="btn btn--primary" disabled={accentSaving}>
            {accentSaving ? <Loader2 className="spin" size={16} /> : <Save size={16} />}
            Сохранить акцент
          </button>
        </div>
      </form>

      <form className="profile-form" onSubmit={savePattern} hidden={!showAppearance}>
        <div>
          <span className="eyebrow">Оформление</span>
          <h2>Фон карточки</h2>
          <p className="muted">
            Градиент для карточки и панели профиля. Цвет текста подбирается автоматически:
            на светлых фонах он тёмный, на насыщенных — светлый.
          </p>
        </div>

        <div className="pattern-grid" role="group" aria-label="Градиентный фон карточки">
          {PATTERN_PRESETS.map((preset) => (
            <button
              key={preset.value || 'none'}
              type="button"
              className="pattern-choice"
              aria-pressed={pattern === preset.value}
              onClick={() => setPattern(preset.value)}
            >
              {/* Переменные градиента вешаем на превью, а не на кнопку: иначе
                  тёмный образец красил бы подпись «Графит» в белый на светлой теме. */}
              <span
                className="pattern-choice__preview"
                aria-hidden="true"
                style={
                  preset.value
                    ? patternStyle(preset.value)
                    : { backgroundImage: 'none', color: '#14253d' }
                }
              >
                Aa
              </span>
              <span>{preset.label}</span>
            </button>
          ))}
        </div>

        {patternError ? <ErrorBox>{patternError}</ErrorBox> : null}

        <div className="profile-form__actions">
          <button type="submit" className="btn btn--primary" disabled={patternSaving}>
            {patternSaving ? <Loader2 className="spin" size={16} /> : <Save size={16} />}
            Сохранить фон
          </button>
        </div>
      </form>

      <form className="profile-form" onSubmit={savePageBackground} hidden={!showAppearance}>
        <div>
          <span className="eyebrow">Оформление</span>
          <h2>Фон страницы</h2>
          <p className="muted">
            Градиент на фоне всего дневника — виден на журнале, заданиях и в профиле. Карточки
            и текст остаются читаемыми: заголовки подстраивают контраст под фон.
          </p>
        </div>

        <div className="season-section">
          <div className="season-section__head">
            <span className="season-badge">
              <Snowflake size={13} /> Эксклюзив
            </span>
            <p className="muted">
              В сезон оформление включается автоматически, если у вас не выбран свой фон.
              Выбранный сезонный фон останется и после окончания сезона, пока вы не смените
              его вручную.
            </p>
          </div>
          <div className="season-grid" role="group" aria-label="Сезонные оформления">
            {SEASONAL_GRADIENTS.map((preset) => {
              const available = seasonalThemes[preset.season]
              const autoSelected = !pageBackground && autoTheme === preset.value
              const selected = pageBackground === preset.value
              return (
                <button
                  key={preset.value}
                  type="button"
                  className={`season-choice${selected ? ' is-active' : ''}${
                    available ? '' : ' is-locked'
                  }`}
                  aria-pressed={selected}
                  disabled={!available}
                  onClick={() => {
                    setPageBackground(preset.value)
                    setPageError('')
                  }}
                  data-testid={`season-${preset.value}`}
                >
                  <span className="season-choice__preview" aria-hidden="true">
                    <SeasonalScene theme={preset.season} />
                  </span>
                  <span className="season-choice__body">
                    <span className="season-choice__label">{preset.label}</span>
                    <span className="season-choice__note">
                      {available
                        ? `Доступно: ${preset.window}`
                        : selected
                          ? `Сохранено · ${preset.window}`
                          : `Откроется: ${preset.window}`}
                    </span>
                  </span>
                  <span className="season-choice__flag">
                    {selected
                      ? available
                        ? 'Выбрано'
                        : 'Сохранено'
                      : autoSelected
                        ? 'Авто'
                        : available
                          ? 'Эксклюзив'
                          : 'Закрыто'}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        <div className="pattern-grid" role="group" aria-label="Фон всей страницы">
          {PAGE_PRESETS.map((preset) => (
            <button
              key={preset.value || 'none'}
              type="button"
              className="pattern-choice"
              aria-pressed={pageBackground === preset.value}
              onClick={() => setPageBackground(preset.value)}
            >
              <span
                className="pattern-choice__preview pattern-choice__preview--page"
                aria-hidden="true"
                style={
                  preset.value
                    ? patternStyle(preset.value)
                    : autoTheme
                      ? patternStyle(autoTheme)
                      : { backgroundImage: 'none', color: '#14253d' }
                }
              />
              <span>{preset.value === '' && autoTheme ? 'Авто по сезону' : preset.label}</span>
            </button>
          ))}
        </div>

        {pageError ? <ErrorBox>{pageError}</ErrorBox> : null}

        <div className="profile-form__actions">
          <button type="submit" className="btn btn--primary" disabled={pageSaving}>
            {pageSaving ? <Loader2 className="spin" size={16} /> : <Save size={16} />}
            Сохранить фон страницы
          </button>
        </div>
      </form>

      <form className="profile-form" onSubmit={saveEmoji} hidden={!showAppearance}>
        <div>
          <span className="eyebrow">Оформление</span>
          <h2>Эмодзи-аватар</h2>
          <p className="muted">
            Показывает эмодзи вместо инициалов, если фотография не загружена. Если фото есть,
            оно остаётся главным — эмодзи появится после его удаления.
          </p>
        </div>

        <div className="emoji-editor">
          <div className="frame-editor__preview">
            <Avatar
              profile={{
                ...profile,
                avatar_url: null,
                avatar_emoji: avatarEmoji || null,
              }}
              size="lg"
            />
          </div>

          <div className="frame-editor__controls">
            <div className="emoji-themes" role="tablist" aria-label="Темы эмодзи">
              {EMOJI_THEMES.map((theme) => (
                <button
                  key={theme.id}
                  type="button"
                  role="tab"
                  className="emoji-theme"
                  aria-selected={emojiTheme === theme.id}
                  onClick={() => setEmojiTheme(theme.id)}
                >
                  {theme.label}
                </button>
              ))}
            </div>
            <div className="emoji-grid" role="group" aria-label="Эмодзи для аватара">
              {activeEmojiTheme.emojis.map((emoji) => (
                <button
                  key={emoji}
                  type="button"
                  className="emoji-choice"
                  aria-label={`Эмодзи ${emoji}`}
                  aria-pressed={avatarEmoji === emoji}
                  onClick={() => setAvatarEmoji(emoji)}
                >
                  {emoji}
                </button>
              ))}
              <button
                type="button"
                className="emoji-choice emoji-choice--none"
                aria-label="Без эмодзи"
                title="Без эмодзи"
                aria-pressed={!avatarEmoji}
                onClick={() => setAvatarEmoji('')}
              >
                ✕
              </button>
            </div>
          </div>
        </div>

        {emojiError ? <ErrorBox>{emojiError}</ErrorBox> : null}

        <div className="profile-form__actions">
          <button type="submit" className="btn btn--primary" disabled={emojiSaving}>
            {emojiSaving ? <Loader2 className="spin" size={16} /> : <Save size={16} />}
            Сохранить эмодзи
          </button>
        </div>
      </form>

      <form className="profile-form" onSubmit={saveFrame} hidden={!showAppearance}>
        <div>
          <span className="eyebrow">Оформление</span>
          <h2>Рамка аватара</h2>
          <p className="muted">
            Один цвет или градиент из двух. Рамка видна в журнале, списках группы, профилях и
            шапке.
          </p>
        </div>

        <div className="frame-editor">
          <div className="frame-editor__preview">
            <Avatar
              profile={{ ...profile, avatar_frame: frameEnabled ? draftFrame : null }}
              size="lg"
            />
          </div>

          <div className="frame-editor__controls">
            <div className="frame-editor__colors">
              <label className="color-well">
                <input
                  type="color"
                  value={color1}
                  onChange={(event) => {
                    setColor1(event.target.value)
                    setFrameEnabled(true)
                  }}
                />
                <span>Цвет 1</span>
              </label>
              <label className="color-well">
                <input
                  type="color"
                  value={color2}
                  disabled={!gradient}
                  onChange={(event) => {
                    setColor2(event.target.value)
                    setFrameEnabled(true)
                  }}
                />
                <span>Цвет 2</span>
              </label>
              <label className="frame-check">
                <input
                  type="checkbox"
                  checked={gradient}
                  onChange={(event) => {
                    setGradient(event.target.checked)
                    setFrameEnabled(true)
                  }}
                />
                Градиент
              </label>
            </div>

            <div className="frame-swatches">
              {FRAME_PRESETS.map((color) => (
                <button
                  key={color}
                  type="button"
                  className="frame-swatch"
                  style={{ background: color }}
                  aria-label={`Цвет ${color}`}
                  aria-pressed={frameEnabled && color1.toLowerCase() === color}
                  onClick={() => {
                    setColor1(color)
                    setFrameEnabled(true)
                  }}
                />
              ))}
              <button
                type="button"
                className="frame-swatch frame-swatch--none"
                aria-label="Без рамки"
                aria-pressed={!frameEnabled}
                onClick={() => setFrameEnabled(false)}
              >
                ✕
              </button>
            </div>
          </div>
        </div>

        {frameError ? <ErrorBox>{frameError}</ErrorBox> : null}

        <div className="profile-form__actions">
          <button type="submit" className="btn btn--primary" disabled={frameSaving}>
            {frameSaving ? <Loader2 className="spin" size={16} /> : <Save size={16} />}
            Сохранить рамку
          </button>
        </div>
      </form>

      <form className="profile-form" onSubmit={saveBirthday} hidden={!showMain}>
        <div>
          <span className="eyebrow">О вас</span>
          <h2>День рождения</h2>
          <p className="muted">
            Только день и месяц: год не хранится и нигде не показывается. В сам день рождения
            дневник украсится лично для вас.
          </p>
        </div>

        <div className="form-row form-row--two">
          <label className="field">
            <span>Месяц</span>
            <select value={month} onChange={(event) => changeMonth(event.target.value)}>
              <option value="">Не указывать</option>
              {MONTHS_NOM.map((name, index) => (
                <option key={name} value={pad2(index + 1)}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>День</span>
            <select
              value={day}
              disabled={!month}
              onChange={(event) => setDay(event.target.value)}
            >
              <option value="">{month ? '—' : 'сначала месяц'}</option>
              {dayOptions.map((value) => (
                <option key={value} value={pad2(value)}>
                  {value}
                </option>
              ))}
            </select>
          </label>
        </div>

        <small className="field__hint">
          {profile.birthday_md ? (
            <>
              Сейчас в профилях отображается «{formatBirthday(profile.birthday_md)}».
            </>
          ) : (
            <>Например: «3 ноября» — так дата выглядит в профилях.</>
          )}
        </small>

        {birthdayError ? <ErrorBox>{birthdayError}</ErrorBox> : null}

        <div className="profile-form__actions">
          <button type="submit" className="btn btn--primary" disabled={birthdaySaving}>
            {birthdaySaving ? <Loader2 className="spin" size={16} /> : <Save size={16} />}
            Сохранить дату
          </button>
        </div>
      </form>
    </>
  )
}
