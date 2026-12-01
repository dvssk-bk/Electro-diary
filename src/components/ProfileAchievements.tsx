import { useEffect, useMemo, useState } from 'react'
import {
  Award,
  BookOpen,
  Cake,
  CheckCircle2,
  ClipboardCheck,
  Flame,
  Gift,
  Mail,
  Palette,
  Rocket,
  Snowflake,
  Star,
  Trophy,
  UserRound,
} from 'lucide-react'
import { backend } from '../lib/api'
import { automaticSeasonalTheme } from '../lib/season'
import type { Profile } from '../lib/types'

interface ProfileAchievementsProps {
  profile: Profile
}

interface AchievementStats {
  works: number
  reviewed: number
  extra: number
  extraReviewed: number
}

interface Achievement {
  id: string
  title: string
  description: string
  icon: typeof Trophy
  unlocked: boolean
  current: number
  target: number
}

const EMPTY_STATS: AchievementStats = {
  works: 0,
  reviewed: 0,
  extra: 0,
  extraReviewed: 0,
}

function makeAchievement(
  id: string,
  title: string,
  description: string,
  icon: typeof Trophy,
  current: number,
  target = 1,
): Achievement {
  return {
    id,
    title,
    description,
    icon,
    current,
    target,
    unlocked: current >= target,
  }
}

/**
 * Достижения собственного профиля. Часть значков открывается за заполнение
 * профиля и оформления, часть — за реальную активность: сдачи, проверки,
 * дополнительные задания и сезонные оформления.
 */
export function ProfileAchievements({ profile }: ProfileAchievementsProps) {
  const [stats, setStats] = useState<AchievementStats>(EMPTY_STATS)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    setLoading(true)
    setStats(EMPTY_STATS)

    const load = async () => {
      const next: AchievementStats = { ...EMPTY_STATS }

      if (profile.role === 'student') {
        const [submissions, extra] = await Promise.allSettled([
          backend.submissions.mine(),
          backend.extra.mine(),
        ])
        if (submissions.status === 'fulfilled') {
          next.works = submissions.value.length
          next.reviewed = submissions.value.filter((item) => item.grade != null).length
        }
        if (extra.status === 'fulfilled') {
          next.extra = extra.value.length
          next.extraReviewed = extra.value.filter((item) => item.grade != null).length
        }
      } else {
        const [disciplines, extra] = await Promise.allSettled([
          backend.disciplines.list(),
          backend.extra.works(),
        ])
        if (disciplines.status === 'fulfilled') {
          const lists = await Promise.allSettled(
            disciplines.value.map((discipline) => backend.submissions.list(discipline.id)),
          )
          const rows = lists.flatMap((result) => (result.status === 'fulfilled' ? result.value : []))
          next.works = rows.length
          next.reviewed = rows.filter((row) => row.submission.grade != null).length
        }
        if (extra.status === 'fulfilled') {
          next.extra = extra.value.length
          next.extraReviewed = extra.value.filter((item) => item.submission.grade != null).length
        }
      }

      if (!cancelled) {
        setStats(next)
        setLoading(false)
      }
    }

    load().catch(() => {
      if (!cancelled) setLoading(false)
    })

    return () => {
      cancelled = true
    }
  }, [profile.id, profile.role])

  const achievements = useMemo<Achievement[]>(() => {
    const hasAvatar = Boolean(profile.avatar_url || profile.avatar_emoji)
    const hasContact = Boolean(profile.contact_email || profile.phone)
    const hasBio = Boolean(profile.bio?.trim())
    const hasBirthday = Boolean(profile.birthday_md)
    const hasStyle = Boolean(
      profile.avatar_frame ||
        profile.accent_color ||
        profile.card_pattern ||
        profile.profile_cover ||
        profile.profile_cover_url ||
        profile.page_background,
    )
    const hasSeasonalStyle =
      profile.page_background === 'winter' ||
      profile.page_background === 'newyear' ||
      // Автоматическая сезонная тема тоже считается сезонным стилем.
      (!profile.page_background && automaticSeasonalTheme() !== null)

    const common: Achievement[] = [
      makeAchievement(
        'start',
        'Первый шаг',
        'Аккаунт в электронном дневнике создан.',
        Rocket,
        1,
      ),
      makeAchievement(
        'avatar',
        'Лицо профиля',
        'Загрузите фото или выберите эмодзи-аватар.',
        UserRound,
        hasAvatar ? 1 : 0,
      ),
      makeAchievement(
        'contact',
        'На связи',
        'Укажите почту или телефон в контактах.',
        Mail,
        hasContact ? 1 : 0,
      ),
      makeAchievement(
        'bio',
        'О себе',
        'Расскажите о себе в описании профиля.',
        BookOpen,
        hasBio ? 1 : 0,
      ),
      makeAchievement(
        'birthday',
        'День рождения',
        'Добавьте дату, чтобы получать поздравления.',
        Cake,
        hasBirthday ? 1 : 0,
      ),
      makeAchievement(
        'style',
        'Свой стиль',
        'Настройте рамку, акцент, фон или обложку профиля.',
        Palette,
        hasStyle ? 1 : 0,
      ),
      makeAchievement(
        'seasonal',
        'Сезонный стиль',
        'Выберите зимнее или новогоднее оформление страницы.',
        Snowflake,
        hasSeasonalStyle ? 1 : 0,
      ),
      makeAchievement(
        'profile-full',
        'Профиль на все сто',
        'Заполните аватар, контакты, описание и день рождения.',
        Award,
        [hasAvatar, hasContact, hasBio, hasBirthday].filter(Boolean).length,
        4,
      ),
    ]

    if (profile.role === 'student') {
      return [
        ...common,
        makeAchievement(
          'first-work',
          'Первая работа',
          'Сдайте первую работу в журнале.',
          CheckCircle2,
          stats.works,
        ),
        makeAchievement(
          'five-works',
          'В рабочем ритме',
          'Сдайте пять работ.',
          Flame,
          stats.works,
          5,
        ),
        makeAchievement(
          'ten-works',
          'Десятка',
          'Сдайте десять работ.',
          Trophy,
          stats.works,
          10,
        ),
        makeAchievement(
          'first-grade',
          'Проверено!',
          'Получите первую оценку за работу.',
          Star,
          stats.reviewed,
        ),
        makeAchievement(
          'extra-work',
          'Сверх программы',
          'Сдайте дополнительное задание.',
          Gift,
          stats.extra,
        ),
      ]
    }

    return [
      ...common,
      makeAchievement(
        'first-check',
        'Первый отзыв',
        'Проверьте первую работу студента.',
        CheckCircle2,
        Math.max(stats.reviewed, stats.extraReviewed),
      ),
      makeAchievement(
        'ten-checks',
        'Наставник',
        'Проверьте десять работ.',
        ClipboardCheck,
        stats.reviewed,
        10,
      ),
      makeAchievement(
        'twenty-five-checks',
        'Опытный преподаватель',
        'Проверьте двадцать пять работ.',
        Trophy,
        stats.reviewed,
        25,
      ),
      makeAchievement(
        'extra-check',
        'Дополнительный подход',
        'Проверьте работу по дополнительному заданию.',
        Gift,
        stats.extraReviewed,
      ),
    ]
  }, [profile, stats])

  const unlocked = achievements.filter((item) => item.unlocked).length
  const total = achievements.length
  const percent = total ? Math.round((unlocked / total) * 100) : 0
  const level =
    percent >= 90 ? 'Легенда дневника' : percent >= 65 ? 'Активист' : percent >= 35 ? 'Уверенный старт' : 'Новичок'

  return (
    <div className="achievements">
      <header className="achievements__summary">
        <span className="achievements__medal" aria-hidden="true">
          <Trophy size={26} />
        </span>
        <div className="achievements__head">
          <span className="eyebrow">Достижения</span>
          <h2>{level}</h2>
          <p className="muted">
            Открыто {unlocked} из {total} достижений
          </p>
          <div className="achievements__bar" aria-hidden="true">
            <span style={{ width: `${percent}%` }} />
          </div>
        </div>
        <span className="achievements__score">
          {unlocked}
          <small>/{total}</small>
        </span>
      </header>

      <div className="achievements__grid">
        {achievements.map((achievement) => {
          const Icon = achievement.icon
          const progress = achievement.target > 1
            ? Math.min(100, Math.round((achievement.current / achievement.target) * 100))
            : achievement.unlocked
              ? 100
              : 0
          return (
            <article
              key={achievement.id}
              className={`achievement${achievement.unlocked ? ' is-unlocked' : ''}`}
            >
              <span className="achievement__icon" aria-hidden="true">
                <Icon size={20} />
              </span>
              <div className="achievement__body">
                <h3>{achievement.title}</h3>
                <p>{achievement.description}</p>
                {achievement.target > 1 ? (
                  <div className="achievement__progress">
                    <span className="achievement__track" aria-hidden="true">
                      <span style={{ width: `${progress}%` }} />
                    </span>
                    <small>
                      {Math.min(achievement.current, achievement.target)} / {achievement.target}
                    </small>
                  </div>
                ) : null}
              </div>
              <span className="achievement__state">
                {achievement.unlocked ? 'Открыто' : 'Закрыто'}
              </span>
            </article>
          )
        })}
      </div>

      {loading ? <p className="muted achievements__loading">Загружаем статистику…</p> : null}
    </div>
  )
}
