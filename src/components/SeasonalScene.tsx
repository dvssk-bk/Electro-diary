import { useMemo } from 'react'

export type SeasonalSceneTheme = 'winter' | 'newyear'

interface SeasonalSceneProps {
  theme: SeasonalSceneTheme
  className?: string
}

/** Детерминированный генератор: сцена не перерисовывается при каждом рендере. */
function makeRandom(seed: number): () => number {
  let state = seed
  return () => {
    state += 0x6d2b79f5
    let value = state
    value = Math.imul(value ^ (value >>> 15), value | 1)
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61)
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296
  }
}

interface Tree {
  x: number
  base: number
  height: number
  width: number
}

function makeTrees(
  random: () => number,
  count: number,
  baseFrom: number,
  baseTo: number,
  heightFrom: number,
  heightTo: number,
  widthFrom: number,
  widthTo: number,
): Tree[] {
  return Array.from({ length: count }, () => {
    const height = heightFrom + random() * (heightTo - heightFrom)
    return {
      x: -40 + random() * 1280,
      base: baseFrom + random() * (baseTo - baseFrom),
      height,
      width: height * (widthFrom + random() * (widthTo - widthFrom)),
    }
  })
}

/** Силуэт ёлочки с зубчатыми ярусами. */
function firPath(tree: Tree): string {
  const { x, base, height, width } = tree
  const tiers = 5
  const crown = base - height
  let path = `M ${x} ${crown}`
  for (let tier = 1; tier <= tiers; tier++) {
    const ratio = tier / tiers
    const y = crown + height * 0.84 * ratio
    const half = (width / 2) * ratio
    path += ` L ${x - half * 0.62} ${y - height * 0.015}`
    path += ` L ${x - half} ${y + height * 0.05}`
    path += ` L ${x - half * 0.5} ${y + height * 0.035}`
    path += ` L ${x - half * 0.18} ${y + height * 0.075}`
    path += ` L ${x + half * 0.18} ${y + height * 0.075}`
    path += ` L ${x + half * 0.5} ${y + height * 0.035}`
    path += ` L ${x + half} ${y + height * 0.05}`
    path += ` L ${x + half * 0.62} ${y - height * 0.015}`
  }
  path += ` L ${x + width * 0.07} ${base} L ${x - width * 0.07} ${base} Z`
  return path
}

function WinterScene() {
  const { far, mid, nearLeft, nearRight, snow, fog, stars } = useMemo(() => {
    const random = makeRandom(20261201)
    return {
      far: makeTrees(random, 22, 470, 530, 140, 240, 0.4, 0.55),
      mid: makeTrees(random, 15, 530, 610, 200, 330, 0.42, 0.56),
      nearLeft: makeTrees(random, 5, 690, 800, 300, 430, 0.5, 0.62).map((tree, index) => ({
        ...tree,
        x: -20 + index * 62,
      })),
      nearRight: makeTrees(random, 5, 690, 800, 300, 430, 0.5, 0.62).map((tree, index) => ({
        ...tree,
        x: 1000 + index * 56,
      })),
      snow: Array.from({ length: 110 }, () => ({
        x: random() * 1200,
        y: random() * 800,
        r: 0.8 + random() * 2.6,
        o: 0.3 + random() * 0.55,
      })),
      fog: Array.from({ length: 5 }, (_, index) => ({
        y: 330 + index * 78 + random() * 30,
        h: 34 + random() * 42,
        o: 0.28 + random() * 0.24,
      })),
      stars: Array.from({ length: 34 }, () => ({
        x: random() * 1200,
        y: 40 + random() * 380,
        r: 0.7 + random() * 1.5,
        o: 0.25 + random() * 0.4,
      })),
    }
  }, [])

  return (
    <svg viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice" role="presentation">
      <defs>
        <linearGradient id="winter-sky" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#f6f8fa" />
          <stop offset="48%" stopColor="#e8edf1" />
          <stop offset="100%" stopColor="#d9e0e6" />
        </linearGradient>
        <linearGradient id="winter-ground" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#f7fafc" />
          <stop offset="100%" stopColor="#e8eef3" />
        </linearGradient>
        <linearGradient id="winter-tree-far" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#c7d0d8" />
          <stop offset="100%" stopColor="#d7dee5" />
        </linearGradient>
        <linearGradient id="winter-tree-mid" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#aab6c0" />
          <stop offset="100%" stopColor="#c3cdd6" />
        </linearGradient>
        <linearGradient id="winter-tree-near" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#8b98a4" />
          <stop offset="100%" stopColor="#aab6c1" />
        </linearGradient>
        <filter id="winter-soft" x="-20%" y="-20%" width="140%" height="140%">
          <feGaussianBlur stdDeviation="9" />
        </filter>
      </defs>

      <rect width="1200" height="800" fill="url(#winter-sky)" />

      {stars.map((star, index) => (
        <circle
          key={`w-star-${index}`}
          cx={star.x}
          cy={star.y}
          r={star.r}
          fill="#ffffff"
          opacity={star.o}
        />
      ))}

      <g opacity="0.55">
        {far.map((tree, index) => (
          <path key={`w-far-${index}`} d={firPath(tree)} fill="url(#winter-tree-far)" opacity="0.6" />
        ))}
      </g>

      <g opacity="0.8">
        {mid.map((tree, index) => (
          <path key={`w-mid-${index}`} d={firPath(tree)} fill="url(#winter-tree-mid)" opacity="0.72" />
        ))}
      </g>

      {fog.map((band, index) => (
        <ellipse
          key={`w-fog-${index}`}
          cx={index % 2 ? 820 : 360}
          cy={band.y}
          rx={620}
          ry={band.h}
          fill="#ffffff"
          opacity={band.o}
          filter="url(#winter-soft)"
        />
      ))}

      <g opacity="0.96">
        {nearLeft.map((tree, index) => (
          <g key={`w-left-${index}`}>
            <path d={firPath(tree)} fill="url(#winter-tree-near)" />
            <path d={firPath(tree)} fill="#ffffff" opacity="0.24" transform={`translate(0 -6) scale(1)`} />
          </g>
        ))}
        {nearRight.map((tree, index) => (
          <g key={`w-right-${index}`}>
            <path d={firPath(tree)} fill="url(#winter-tree-near)" />
            <path d={firPath(tree)} fill="#ffffff" opacity="0.24" transform={`translate(0 -6) scale(1)`} />
          </g>
        ))}
      </g>

      <path
        d="M0 690 C 160 650 300 706 470 684 C 640 662 760 704 920 682 C 1060 663 1140 690 1200 676 L 1200 800 L 0 800 Z"
        fill="url(#winter-ground)"
      />
      <path
        d="M0 742 C 220 714 420 760 640 736 C 860 712 1040 754 1200 734 L 1200 800 L 0 800 Z"
        fill="#ffffff"
        opacity="0.75"
      />

      {snow.map((flake, index) => (
        <circle
          key={`w-snow-${index}`}
          cx={flake.x}
          cy={flake.y}
          r={flake.r}
          fill="#ffffff"
          opacity={flake.o}
        />
      ))}
    </svg>
  )
}

interface Ornament {
  x: number
  y: number
  r: number
  color: 'red' | 'white' | 'teal' | 'gold'
}

interface Bulb {
  x: number
  y: number
}

interface NeedleSpray {
  x: number
  y: number
  angle: number
  length: number
  side: number
}

const ORNAMENT_LOOKS: Record<
  Ornament['color'],
  { light: string; dark: string }
> = {
  red: { light: '#ff8a8a', dark: '#a30f12' },
  white: { light: '#ffffff', dark: '#cfd8e2' },
  teal: { light: '#9ff0e2', dark: '#0f7a70' },
  gold: { light: '#fff0a8', dark: '#c98a12' },
}

function NewYearScene() {
  const { spraysTop, spraysBottom, bulbs, ornamentsTop, ornamentsBottom, stars, sparkles } =
    useMemo(() => {
      const random = makeRandom(20270101)
      const colors: Ornament['color'][] = ['red', 'white', 'teal', 'gold']

      const makeSprays = (top: boolean): NeedleSpray[] =>
        Array.from({ length: 52 }, (_, index) => {
          const x = -20 + index * 24 + random() * 12
          return {
            x,
            y: top ? 6 + random() * 46 : 794 - random() * 48,
            angle: top ? 72 + random() * 40 : -108 + random() * 40,
            length: 42 + random() * 74,
            side: random() < 0.5 ? -1 : 1,
          }
        })

      const makeOrnaments = (top: boolean): Ornament[] =>
        Array.from({ length: 7 }, (_, index) => ({
          x: 70 + index * 178 + random() * 40,
          y: top ? 108 + random() * 80 : 690 - random() * 70,
          r: 13 + random() * 9,
          color: colors[Math.floor(random() * colors.length)],
        }))

      return {
        spraysTop: makeSprays(true),
        spraysBottom: makeSprays(false),
        bulbs: Array.from({ length: 15 }, (_, index) => ({
          x: 30 + index * 82,
          y: 46 + Math.sin((index / 15) * Math.PI * 4) * 18 + random() * 8,
        })),
        ornamentsTop: makeOrnaments(true),
        ornamentsBottom: makeOrnaments(false),
        stars: Array.from({ length: 130 }, () => ({
          x: random() * 1200,
          y: 100 + random() * 600,
          r: 0.6 + random() * 1.7,
          o: 0.18 + random() * 0.6,
        })),
        sparkles: Array.from({ length: 26 }, () => ({
          x: random() * 1200,
          y: 130 + random() * 540,
          r: 2 + random() * 3.4,
          o: 0.4 + random() * 0.5,
          delay: random() * 4,
        })),
      }
    }, [])

  const renderSpray = (spray: NeedleSpray, index: number) => (
    <g key={index} transform={`translate(${spray.x} ${spray.y}) rotate(${spray.angle})`}>
      <path
        d={`M 0 0 Q ${spray.length * 0.5} 6 ${spray.length} 0`}
        stroke="#2b6d37"
        strokeWidth="3"
        fill="none"
        strokeLinecap="round"
      />
      {Array.from({ length: 6 }, (_, needle) => {
        const position = spray.length * (0.16 + needle * 0.14)
        const direction = needle % 2 ? spray.side : -spray.side
        return (
          <line
            key={needle}
            x1={position}
            y1={0}
            x2={position + 10 + needle}
            y2={direction * (14 + needle * 2.4)}
            stroke={needle % 2 ? '#3f8a49' : '#24602e'}
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        )
      })}
      <circle cx={spray.length * 0.22} cy={-3} r={1.8} fill="#79c987" opacity="0.8" />
    </g>
  )

  return (
    <svg viewBox="0 0 1200 800" preserveAspectRatio="xMidYMid slice" role="presentation">
      <defs>
        <radialGradient id="ny-red" cx="50%" cy="42%" r="78%">
          <stop offset="0%" stopColor="#b32121" />
          <stop offset="48%" stopColor="#8a1414" />
          <stop offset="100%" stopColor="#4d0707" />
        </radialGradient>
        <linearGradient id="ny-green" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#0f3b1a" />
          <stop offset="60%" stopColor="#1f5f2c" />
          <stop offset="100%" stopColor="#2f7c3d" />
        </linearGradient>
        <radialGradient id="ny-bulb" cx="40%" cy="35%" r="65%">
          <stop offset="0%" stopColor="#fffbe0" />
          <stop offset="45%" stopColor="#ffd452" />
          <stop offset="100%" stopColor="#f0a51c" />
        </radialGradient>
        <radialGradient id="ny-ball-white" cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#ffffff" />
          <stop offset="70%" stopColor="#e3e9f0" />
          <stop offset="100%" stopColor="#b7c3d1" />
        </radialGradient>
        <radialGradient id="ny-ball-red" cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#ff9a9a" />
          <stop offset="60%" stopColor="#d61f24" />
          <stop offset="100%" stopColor="#8e0b0e" />
        </radialGradient>
        <radialGradient id="ny-ball-teal" cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#b6fff1" />
          <stop offset="60%" stopColor="#1a9a8c" />
          <stop offset="100%" stopColor="#0b5c55" />
        </radialGradient>
        <radialGradient id="ny-ball-gold" cx="35%" cy="30%" r="70%">
          <stop offset="0%" stopColor="#fff6c7" />
          <stop offset="60%" stopColor="#e7b53a" />
          <stop offset="100%" stopColor="#9a6a08" />
        </radialGradient>
        <filter id="ny-glow" x="-80%" y="-80%" width="260%" height="260%">
          <feGaussianBlur stdDeviation="7" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
      </defs>

      <rect width="1200" height="800" fill="url(#ny-red)" />
      <ellipse cx="600" cy="380" rx="520" ry="330" fill="#e03636" opacity="0.16" />

      {stars.map((star, index) => (
        <circle
          key={`ny-star-${index}`}
          cx={star.x}
          cy={star.y}
          r={star.r}
          fill={index % 4 === 0 ? '#ffe9a8' : '#ffd2d2'}
          opacity={star.o}
        />
      ))}

      {sparkles.map((sparkle, index) => (
        <g
          key={`ny-sparkle-${index}`}
          className="seasonal-scene__sparkle"
          style={{ animationDelay: `${sparkle.delay}s` }}
          opacity={sparkle.o}
        >
          <path
            d={`M ${sparkle.x} ${sparkle.y - sparkle.r} L ${sparkle.x + sparkle.r * 0.4} ${
              sparkle.y - sparkle.r * 0.4
            } L ${sparkle.x + sparkle.r} ${sparkle.y} L ${sparkle.x + sparkle.r * 0.4} ${
              sparkle.y + sparkle.r * 0.4
            } L ${sparkle.x} ${sparkle.y + sparkle.r} L ${sparkle.x - sparkle.r * 0.4} ${
              sparkle.y + sparkle.r * 0.4
            } L ${sparkle.x - sparkle.r} ${sparkle.y} L ${sparkle.x - sparkle.r * 0.4} ${
              sparkle.y - sparkle.r * 0.4
            } Z`}
            fill="#ffe9a8"
          />
        </g>
      ))}

      {/* Верхняя хвойная гирлянда. */}
      <path
        d="M0 0 H1200 V64 C1120 108 1050 58 960 96 C870 134 800 78 710 108 C620 138 560 82 470 112 C380 142 320 84 230 110 C150 134 70 92 0 112 Z"
        fill="url(#ny-green)"
      />
      {spraysTop.map(renderSpray)}
      {Array.from({ length: 18 }, (_, index) => (
        <ellipse
          key={`ny-top-highlight-${index}`}
          cx={40 + index * 68}
          cy={30 + (index % 3) * 14}
          rx={22}
          ry={5}
          fill="#79c987"
          opacity="0.28"
          transform={`rotate(${index % 2 ? -18 : 16} ${40 + index * 68} ${30 + (index % 3) * 14})`}
        />
      ))}

      {/* Нижняя хвойная гирлянда. */}
      <path
        d="M0 800 H1200 V736 C1120 692 1050 742 960 704 C870 666 800 722 710 692 C620 662 560 718 470 688 C380 658 320 716 230 690 C150 666 70 708 0 688 Z"
        fill="url(#ny-green)"
      />
      {spraysBottom.map(renderSpray)}
      {Array.from({ length: 18 }, (_, index) => (
        <ellipse
          key={`ny-bottom-highlight-${index}`}
          cx={40 + index * 68}
          cy={770 - (index % 3) * 14}
          rx={22}
          ry={5}
          fill="#79c987"
          opacity="0.26"
          transform={`rotate(${index % 2 ? 16 : -16} ${40 + index * 68} ${770 - (index % 3) * 14})`}
        />
      ))}

      {/* Золотая нить с лампочками. */}
      <path
        d="M0 38 C 150 92 300 18 450 56 C 600 94 750 24 900 54 C 1030 80 1130 30 1200 44"
        fill="none"
        stroke="#f4cf78"
        strokeWidth="2.2"
        opacity="0.9"
        strokeLinecap="round"
      />
      {bulbs.map((bulb, index) => (
        <g key={`ny-bulb-${index}`}>
          <line x1={bulb.x} y1={bulb.y - 14} x2={bulb.x} y2={bulb.y} stroke="#f4cf78" strokeWidth="1.4" />
          <circle
            className="seasonal-scene__bulb"
            style={{ animationDelay: `${(index % 5) * 0.3}s` }}
            cx={bulb.x}
            cy={bulb.y}
            r={6.5}
            fill="url(#ny-bulb)"
            filter="url(#ny-glow)"
          />
        </g>
      ))}

      {[...ornamentsTop, ...ornamentsBottom].map((ornament, index) => {
        const look = ORNAMENT_LOOKS[ornament.color]
        const capY = ornament.y - ornament.r - 8
        return (
          <g key={`ny-ornament-${index}`}>
            <line
              x1={ornament.x}
              y1={capY - 10}
              x2={ornament.x}
              y2={capY}
              stroke="#f4cf78"
              strokeWidth="1.4"
            />
            <rect
              x={ornament.x - 4}
              y={capY}
              width={8}
              height={6}
              rx={2}
              fill="#e7b53a"
            />
            <circle
              cx={ornament.x}
              cy={ornament.y}
              r={ornament.r}
              fill={
                ornament.color === 'red'
                  ? 'url(#ny-ball-red)'
                  : ornament.color === 'teal'
                    ? 'url(#ny-ball-teal)'
                    : ornament.color === 'gold'
                      ? 'url(#ny-ball-gold)'
                      : 'url(#ny-ball-white)'
              }
              stroke={look.dark}
              strokeWidth="1.2"
            />
            <ellipse
              cx={ornament.x - ornament.r * 0.3}
              cy={ornament.y - ornament.r * 0.35}
              rx={ornament.r * 0.32}
              ry={ornament.r * 0.5}
              fill={look.light}
              opacity="0.75"
              transform={`rotate(-24 ${ornament.x - ornament.r * 0.3} ${
                ornament.y - ornament.r * 0.35
              })`}
            />
          </g>
        )
      })}
    </svg>
  )
}

/**
 * Нарисованное вручную сезонное оформление страницы: туманный зимний лес
 * (зимняя тема) или красная новогодняя сцена с хвоей, шарами и гирляндой.
 * Используется как фон всего дневника и как превью в настройках оформления.
 */
export function SeasonalScene({ theme, className }: SeasonalSceneProps) {
  return (
    <div
      className={`seasonal-scene seasonal-scene--${theme}${className ? ` ${className}` : ''}`}
      aria-hidden="true"
    >
      {theme === 'winter' ? <WinterScene /> : <NewYearScene />}
    </div>
  )
}
