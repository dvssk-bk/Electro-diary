import { useEffects, type EffectsMode } from '../context/EffectsContext'

const OPTIONS: Array<{ value: EffectsMode; label: string; hint: string }> = [
  {
    value: 'optimal',
    label: 'Оптимально',
    hint: 'Все сезонные украшения, снег, гирлянды и плавные анимации.',
  },
  {
    value: 'minimal',
    label: 'Минимально',
    hint: 'Украшения без движения: меньше частиц, без сияния и свечения.',
  },
  {
    value: 'off',
    label: 'ВЫКЛ',
    hint: 'Без украшений, анимаций и переходов — только сам интерфейс.',
  },
]

/** Настройка эффектов страницы для вкладки «Прочее» в профиле. */
export function EffectsSetting() {
  const { mode, setMode } = useEffects()

  return (
    <div className="profile-form profile-form--effects">
      <div>
        <span className="eyebrow">Оформление</span>
        <h2>Эффекты страницы</h2>
        <p className="muted">
          Снег, гирлянды, северное сияние, конфетти, анимации и переходы. Настройка действует на
          всём сайте и сохраняется в этом браузере.
        </p>
      </div>

      <div className="effects-options" role="radiogroup" aria-label="Эффекты страницы">
        {OPTIONS.map((option) => {
          const selected = mode === option.value
          return (
            <button
              key={option.value}
              type="button"
              role="radio"
              aria-checked={selected}
              className="effects-option"
              onClick={() => setMode(option.value)}
              data-testid={`effects-${option.value}`}
            >
              <span className="effects-option__label">{option.label}</span>
              <span className="effects-option__hint">{option.hint}</span>
            </button>
          )
        })}
      </div>
    </div>
  )
}
