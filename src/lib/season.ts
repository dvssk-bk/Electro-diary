/**
 * Сезонные украшения сайта.
 *
 * Снег: с 1 декабря по последний день февраля (28 или 29 — зависит от года).
 * Новогоднее оформление: с 25 декабря 00:00 по 1 января 00:00 — ровно
 * праздничная неделя и новогодняя ночь.
 * Акция «Тайный Санта»: с 1 декабря 00:00 до 31 декабря 00:00 по МСК.
 *
 * Даты проверяются в конце года, поэтому «сезон» пересекает границу лета
 * по календарю, а не по году: 31 декабря — гирлянда, 1 января — гирлянда,
 * 2 февраля — только снег.
 */

import type { SeasonalTheme } from './profile'

/** Снег идёт с 1 декабря по конец февраля включительно. */
export function isSnowSeason(date: Date = new Date()): boolean {
  const month = date.getMonth() // 0 — январь, 11 — декабрь
  if (month === 11 || month === 0) return true
  if (month === 1) {
    // Последний день февраля: new Date(year, 2, 0) — это 28-е или 29-е.
    const lastDayOfFebruary = new Date(date.getFullYear(), 2, 0).getDate()
    return date.getDate() <= lastDayOfFebruary
  }
  return false
}

/** Новогоднее оформление: с 25 декабря по 1 января 00:00 (31 декабря включительно). */
export function isNewYearSeason(date: Date = new Date()): boolean {
  return date.getMonth() === 11 && date.getDate() >= 25
}

/** Московское время: UTC+3, без перехода на летнее время. */
const MSK_OFFSET_MS = 3 * 60 * 60 * 1000

/** Границы акции «Тайный Санта» в миллисекундах (00:00 по МСК). */
export interface SantaCampaignWindow {
  start: number
  end: number
}

/** Год акции по московскому календарю. */
function moscowYear(date: Date): number {
  return new Date(date.getTime() + MSK_OFFSET_MS).getUTCFullYear()
}

/** Окно акции: 1 декабря 00:00 — 31 декабря 00:00 по МСК. */
export function santaCampaignWindow(date: Date = new Date()): SantaCampaignWindow {
  const year = moscowYear(date)
  return {
    start: Date.UTC(year, 11, 1, 0, 0, 0, 0) - MSK_OFFSET_MS,
    end: Date.UTC(year, 11, 31, 0, 0, 0, 0) - MSK_OFFSET_MS,
  }
}

/**
 * Акция «Тайный Санта»: с 1 декабря 00:00 до 31 декабря 00:00 по МСК.
 * Конец не включается, поэтому 31 декабря кнопка уже скрыта.
 */
export function isSantaCampaign(date: Date = new Date()): boolean {
  const { start, end } = santaCampaignWindow(date)
  const time = date.getTime()
  return time >= start && time < end
}

/**
 * Показывать ли акцию: календарь или ручное превью через адрес
 * ?santa=1 (в том числе внутри хеша: #/journal?santa=1).
 */
export function isSantaCampaignVisible(
  date: Date = new Date(),
  href: string = window.location.href,
): boolean {
  const url = new URL(href)
  const fromHash = new URLSearchParams(url.hash.split('?')[1] ?? '').get('santa')
  const override = url.searchParams.get('santa') ?? fromHash
  if (override === '1' || override === 'on') return true
  if (override === '0' || override === 'off') return false
  return isSantaCampaign(date)
}

/**
 * Эксклюзивное зимнее оформление в настройках профиля.
 * Доступно с 1 декабря по последний день февраля включительно.
 */
export function isWinterThemeAvailable(date: Date = new Date()): boolean {
  return isSnowSeason(date)
}

/**
 * Эксклюзивное новогоднее оформление в настройках профиля.
 * Доступно с 25 декабря 00:00 до 1 января 00:00 (сам Новый год уже нет).
 */
export function isNewYearThemeAvailable(date: Date = new Date()): boolean {
  return isNewYearSeason(date)
}

export interface SeasonFlags {
  snow: boolean
  garland: boolean
}

export interface SeasonalThemeFlags {
  winter: boolean
  newyear: boolean
}

/** Доступность сезонных оформлений профиля на текущий момент. */
export function resolveSeasonalThemes(date: Date = new Date()): SeasonalThemeFlags {
  return {
    winter: isWinterThemeAvailable(date),
    newyear: isNewYearThemeAvailable(date),
  }
}

/**
 * Сезонное оформление страницы, которое включается само по календарю.
 * Новогодняя неделя приоритетнее зимней: с 25 декабря по 1 января
 * показываем новогоднюю сцену, в остальные зимние дни — зимнюю.
 * Летом автоматического оформления нет.
 */
export function automaticSeasonalTheme(date: Date = new Date()): SeasonalTheme | null {
  if (isNewYearThemeAvailable(date)) return 'newyear'
  if (isWinterThemeAvailable(date)) return 'winter'
  return null
}

/**
 * Режим украшений с учётом ручного превью через адрес:
 * ?season=snow | newyear | both | off
 *
 * Параметр ищется и в поисковой строке (/?season=both#/), и внутри хеша
 * (#/journal?season=both) — роутер использует HashRouter, поэтому оба
 * варианта встречаются на практике.
 *
 * Без параметра решает календарь. Нужен, чтобы посмотреть оформление
 * в любой день года (например, в ноябре).
 */
export function resolveSeason(href: string = window.location.href): SeasonFlags {
  const url = new URL(href)
  const fromHash = new URLSearchParams(url.hash.split('?')[1] ?? '').get('season')
  const override = url.searchParams.get('season') ?? fromHash
  if (override === 'snow') return { snow: true, garland: false }
  if (override === 'newyear') return { snow: false, garland: true }
  if (override === 'both') return { snow: true, garland: true }
  if (override === 'off') return { snow: false, garland: false }
  return { snow: isSnowSeason(), garland: isNewYearSeason() }
}
