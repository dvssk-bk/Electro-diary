import { useEffect, useMemo, useState } from 'react'
import { useEffects } from '../context/EffectsContext'
import { resolveSeason } from '../lib/season'

type FlakeTier = 'far' | 'mid' | 'near'

interface Flake {
  left: number
  size: number
  duration: number
  delay: number
  drift: number
  sway: number
  opacity: number
  blur: number
  tier: FlakeTier
}

interface Sparkle {
  left: number
  top: number
  size: number
  delay: number
  duration: number
}

interface Star {
  left: number
  top: number
  size: number
  delay: number
  duration: number
  color: string
}

interface Confetto {
  left: number
  size: number
  delay: number
  duration: number
  drift: number
  sway: number
  color: string
  rotate: number
  ribbon: boolean
}

/** Лампы гирлянды: цвет и положение вдоль провисающего провода. */
const BULB_COLORS = ['#ff5f6d', '#ffd452', '#4fd18a', '#58a6ff', '#c77dff', '#ffa94d']
const STAR_COLORS = ['#fff6d6', '#ffe082', '#b9e7ff', '#d7c4ff', '#ffffff']
const CONFETTI_COLORS = ['#ffd452', '#ff7b7b', '#7ee0b0', '#7cc4ff', '#c79bff', '#ffb066', '#ffffff']
const SEGMENTS = 16
/** Саги, на которых висят вместо лампы новогодние шары. */
const ORNAMENT_SEGMENTS = [3, 8, 12]
const SNOWFLAKE_SEGMENTS = [1, 6, 10, 14]
const GIFT_SEGMENTS = [5, 13]
/** Сколько снежинок каждого уровня рисуем на большом экране. */
const FLAKE_COUNTS: Record<FlakeTier, number> = { far: 64, mid: 42, near: 20 }
const SPARKLE_COUNT = 22
const STAR_COUNT = 48
const CONFETTI_COUNT = 34

/** Провод: одинаковых провисов по ширине экрана. */
function buildWirePath(): string {
  const width = 1200
  const segmentWidth = width / SEGMENTS
  let path = 'M0 3'
  for (let index = 0; index < SEGMENTS; index++) {
    const startX = index * segmentWidth
    // Контрольная точка ниже линии: самая низкая точка дуги — 26 при viewBox 42.
    path += ` Q ${startX + segmentWidth / 2} 46 ${startX + segmentWidth} 3`
  }
  return path
}

function makeFlakes(counts: Record<FlakeTier, number>): Flake[] {
  const tiers: FlakeTier[] = ['far', 'mid', 'near']
  return tiers.flatMap((tier) =>
    Array.from({ length: counts[tier] }, () => {
      if (tier === 'far') {
        const size = 1.6 + Math.random() * 1.8
        return {
          left: Math.random() * 100,
          size,
          duration: 20 + Math.random() * 16,
          delay: -Math.random() * 36,
          drift: (Math.random() * 2 - 1) * 80,
          sway: (Math.random() * 2 - 1) * 36,
          opacity: 0.45 + Math.random() * 0.3,
          blur: 0.3,
          tier,
        }
      }
      if (tier === 'mid') {
        const size = 3.2 + Math.random() * 3
        return {
          left: Math.random() * 100,
          size,
          duration: 12 + Math.random() * 10,
          delay: -Math.random() * 24,
          drift: (Math.random() * 2 - 1) * 110,
          sway: (Math.random() * 2 - 1) * 52,
          opacity: 0.6 + Math.random() * 0.3,
          blur: 0.5,
          tier,
        }
      }
      const size = 6.5 + Math.random() * 5.5
      return {
        left: Math.random() * 100,
        size,
        duration: 7 + Math.random() * 7,
        delay: -Math.random() * 16,
        drift: (Math.random() * 2 - 1) * 150,
        sway: (Math.random() * 2 - 1) * 70,
        opacity: 0.75 + Math.random() * 0.25,
        blur: 0.9,
        tier,
      }
    }),
  )
}

function makeSparkles(count: number): Sparkle[] {
  return Array.from({ length: count }, () => ({
    left: Math.random() * 100,
    top: Math.random() * 100,
    size: 2 + Math.random() * 4,
    delay: -Math.random() * 6,
    duration: 2.4 + Math.random() * 3.6,
  }))
}

function makeStars(count: number): Star[] {
  return Array.from({ length: count }, () => ({
    left: Math.random() * 100,
    top: Math.random() * 72,
    size: 1.4 + Math.random() * 2.6,
    delay: -Math.random() * 9,
    duration: 2.2 + Math.random() * 4.2,
    color: STAR_COLORS[Math.floor(Math.random() * STAR_COLORS.length)],
  }))
}

function makeConfetti(count: number): Confetto[] {
  return Array.from({ length: count }, () => ({
    left: Math.random() * 100,
    size: 3.5 + Math.random() * 4.5,
    delay: -Math.random() * 20,
    duration: 10 + Math.random() * 11,
    drift: (Math.random() * 2 - 1) * 170,
    sway: (Math.random() * 2 - 1) * 90,
    color: CONFETTI_COLORS[Math.floor(Math.random() * CONFETTI_COLORS.length)],
    rotate: Math.random() * 360,
    ribbon: Math.random() < 0.34,
  }))
}

/** Снежинка с шестью лучами — используется на гирлянде. */
function SnowflakeGlyph() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      {[0, 60, 120].map((angle) => (
        <line
          key={angle}
          x1="12"
          y1="2.5"
          x2="12"
          y2="21.5"
          transform={`rotate(${angle} 12 12)`}
        />
      ))}
      {[0, 60, 120, 180, 240, 300].map((angle) => (
        <line
          key={`tick-${angle}`}
          x1="12"
          y1="3.5"
          x2="9.5"
          y2="7"
          transform={`rotate(${angle} 12 12)`}
        />
      ))}
    </svg>
  )
}

/**
 * Сезонный слой поверх всего интерфейса: снег с 1 декабря по конец февраля
 * и новогоднее оформление с 25 декабря по 1 января 00:00. Решение о показе — в
 * src/lib/season.ts; принудительно посмотреть можно через ?season=snow|newyear|both|off.
 *
 * Снег многослойный: дальние мелкие, средние и близкие крупные «боке»-снежинки
 * с разной скоростью и блюром дают глубину. Плюс морозная подсветка краёв,
 * мерцающие искры и фоновая зимняя тонировка через body.has-season-snow.
 *
 * Новогодний слой добавляет северное сияние, звёздное небо, золотое конфетти,
 * гирлянду с шарами, снежинками и подарками и праздничную подсветку шапки.
 */
export function SeasonalDecor() {
  const { mode } = useEffects()
  const active = mode !== 'off'
  const { snow, garland } = useMemo(() => resolveSeason(), [])
  const [compact, setCompact] = useState(false)

  useEffect(() => {
    const query = window.matchMedia('(max-width: 640px)')
    const update = () => setCompact(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])

  const counts = useMemo<Record<FlakeTier, number>>(() => {
    if (mode === 'minimal') return compact ? { far: 8, mid: 5, near: 2 } : { far: 18, mid: 10, near: 4 }
    return compact ? { far: 26, mid: 20, near: 10 } : FLAKE_COUNTS
  }, [compact, mode])
  const flakes = useMemo(
    () => (snow && active ? makeFlakes(counts) : []),
    [snow, active, counts],
  )
  const sparkles = useMemo(
    () =>
      snow && active
        ? makeSparkles(
            mode === 'minimal'
              ? compact
                ? 4
                : 6
              : compact
                ? 12
                : SPARKLE_COUNT,
          )
        : [],
    [snow, active, mode, compact],
  )
  const stars = useMemo(
    () =>
      garland && active
        ? makeStars(
            mode === 'minimal'
              ? compact
                ? 8
                : 12
              : compact
                ? 24
                : STAR_COUNT,
          )
        : [],
    [garland, active, mode, compact],
  )
  const confetti = useMemo(
    () =>
      garland && active && mode !== 'minimal'
        ? makeConfetti(compact ? 16 : CONFETTI_COUNT)
        : [],
    [garland, active, mode, compact],
  )
  const wirePath = useMemo(() => buildWirePath(), [])

  useEffect(() => {
    if (!active) return
    if (snow) document.body.classList.add('has-season-snow')
    if (garland) {
      document.body.classList.add('has-season-garland')
      document.body.classList.add('has-season-newyear')
    }
    return () => {
      document.body.classList.remove('has-season-snow')
      document.body.classList.remove('has-season-garland')
      document.body.classList.remove('has-season-newyear')
    }
  }, [snow, garland, active])

  if (!active || (!snow && !garland)) return null

  return (
    <>
      {snow ? (
        <div className="seasonal-snow" aria-hidden="true">
          <div className="seasonal-snow__frost" />
          <div className="seasonal-snow__sparkles">
            {sparkles.map((sparkle, index) => (
              <span
                key={index}
                className="seasonal-sparkle"
                style={
                  {
                    left: `${sparkle.left}%`,
                    top: `${sparkle.top}%`,
                    width: sparkle.size,
                    height: sparkle.size,
                    animationDelay: `${sparkle.delay}s`,
                    animationDuration: `${sparkle.duration}s`,
                  } as React.CSSProperties
                }
              />
            ))}
          </div>
          {flakes.map((flake, index) => (
            <span
              key={index}
              className={`seasonal-flake seasonal-flake--${flake.tier}`}
              style={
                {
                  left: `${flake.left}%`,
                  width: flake.size,
                  height: flake.size,
                  opacity: flake.opacity,
                  filter: `blur(${flake.blur}px)`,
                  animationDuration: `${flake.duration}s`,
                  animationDelay: `${flake.delay}s`,
                  '--flake-drift': `${flake.drift}px`,
                  '--flake-sway': `${flake.sway}px`,
                } as React.CSSProperties
              }
            />
          ))}
          <div className="seasonal-snow__glitter" />
        </div>
      ) : null}

      {garland ? (
        <div className="seasonal-newyear" aria-hidden="true">
          <div className="seasonal-aurora">
            <i className="seasonal-aurora__band seasonal-aurora__band--1" />
            <i className="seasonal-aurora__band seasonal-aurora__band--2" />
            <i className="seasonal-aurora__band seasonal-aurora__band--3" />
          </div>
          <div className="seasonal-stars">
            {stars.map((star, index) => (
              <span
                key={index}
                className="seasonal-night-star"
                style={
                  {
                    left: `${star.left}%`,
                    top: `${star.top}%`,
                    width: star.size,
                    height: star.size,
                    color: star.color,
                    animationDelay: `${star.delay}s`,
                    animationDuration: `${star.duration}s`,
                  } as React.CSSProperties
                }
              />
            ))}
          </div>
          <div className="seasonal-confetti">
            {confetti.map((piece, index) => (
              <span
                key={index}
                className={`seasonal-confetto ${piece.ribbon ? 'seasonal-confetto--ribbon' : ''}`}
                style={
                  {
                    left: `${piece.left}%`,
                    width: piece.ribbon ? piece.size * 0.5 : piece.size,
                    height: piece.ribbon ? piece.size * 2.1 : piece.size,
                    background: piece.color,
                    color: piece.color,
                    animationDelay: `${piece.delay}s`,
                    animationDuration: `${piece.duration}s`,
                    '--confetti-drift': `${piece.drift}px`,
                    '--confetti-sway': `${piece.sway}px`,
                    '--confetti-rotate': `${piece.rotate}deg`,
                  } as React.CSSProperties
                }
              />
            ))}
          </div>
        </div>
      ) : null}

      {garland ? (
        <div className="seasonal-garland" aria-hidden="true">
          <div className="seasonal-garland__glow" />
          <svg className="seasonal-garland__wire" viewBox="0 0 1200 42" preserveAspectRatio="none">
            <path className="seasonal-garland__wire-line" d={wirePath} vectorEffect="non-scaling-stroke" />
          </svg>
          <span className="seasonal-star" />
          {Array.from({ length: SEGMENTS }, (_, index) => {
            const center = ((index + 0.5) / SEGMENTS) * 100
            if (ORNAMENT_SEGMENTS.includes(index)) {
              return (
                <span
                  key={index}
                  className="seasonal-ornament"
                  style={
                    {
                      left: `${center}%`,
                      '--ornament-color':
                        index === 3
                          ? 'linear-gradient(145deg, #ff8a8a, #d62828)'
                          : index === 8
                            ? 'linear-gradient(145deg, #9be7ff, #1f7fa8)'
                            : 'linear-gradient(145deg, #ffe08a, #c98a12)',
                      animationDelay: `${index * 0.4}s`,
                    } as React.CSSProperties
                  }
                >
                  <i className="seasonal-ornament__cap" />
                  <i className="seasonal-ornament__ball" />
                </span>
              )
            }
            if (SNOWFLAKE_SEGMENTS.includes(index)) {
              return (
                <span
                  key={index}
                  className="seasonal-hanging-snowflake"
                  style={{ left: `${center}%`, animationDelay: `${index * 0.3}s` }}
                >
                  <SnowflakeGlyph />
                </span>
              )
            }
            if (GIFT_SEGMENTS.includes(index)) {
              return (
                <span
                  key={index}
                  className="seasonal-gift"
                  style={
                    {
                      left: `${center}%`,
                      animationDelay: `${index * 0.35}s`,
                      '--gift-color': index === 5 ? '#e63946' : '#2f7fbf',
                    } as React.CSSProperties
                  }
                >
                  <i className="seasonal-gift__string" />
                  <i className="seasonal-gift__box" />
                </span>
              )
            }
            return (
              <span
                key={index}
                className="seasonal-bulb"
                style={
                  {
                    left: `${center}%`,
                    color: BULB_COLORS[index % BULB_COLORS.length],
                    animationDelay: `${(index % 8) * 0.26}s`,
                  } as React.CSSProperties
                }
              >
                <i />
              </span>
            )
          })}
          <span className="seasonal-garland__cap seasonal-garland__cap--left" />
          <span className="seasonal-garland__cap seasonal-garland__cap--right" />
        </div>
      ) : null}
    </>
  )
}
