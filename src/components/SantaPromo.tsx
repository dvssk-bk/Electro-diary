import { useEffect, useState } from 'react'
import { ArrowUpRight, Gift, HeartHandshake, ShieldCheck, Sparkles } from 'lucide-react'
import { Modal } from './Modal'
import { isSantaCampaignVisible } from '../lib/season'

const SANTA_URL = 'https://dvssk-bk.github.io/Holiday-Swap'

const STEPS = [
  {
    title: 'Расскажите о себе',
    text: 'Цветовая гамма, хобби и характер — всё, что поможет подобрать подарок, который попадёт в сердце.',
  },
  {
    title: 'Выложите предложение',
    text: 'Например: «Готов(а) сделать три подарка по 1 000 ₽». Укажите количество — ровно столько участников смогут отозваться.',
  },
  {
    title: 'Дождитесь магии',
    text: 'Когда все места в предложении заполнятся, откроются контакты вашей пары для связи.',
  },
]

const FEATURES = [
  { icon: ShieldCheck, label: 'Честный обмен' },
  { icon: HeartHandshake, label: 'Контакты только после пары' },
  { icon: Sparkles, label: 'Бесплатно и без спешки' },
]

/**
 * Временная кнопка «Тайный Санта»: видна с 1 декабря по 1 января 00:00.
 * Открывает окно с условиями акции и ссылкой на сайт обмена подарками.
 */
export function SantaPromo() {
  const [open, setOpen] = useState(false)
  const [, setTick] = useState(0)

  // Перепроверяем время, чтобы кнопка исчезла в ближайшую полночь по МСК,
  // даже если страница оставалась открытой.
  useEffect(() => {
    const timer = window.setInterval(() => setTick((value) => value + 1), 30_000)
    return () => window.clearInterval(timer)
  }, [])

  if (!isSantaCampaignVisible()) return null

  return (
    <>
      <button
        type="button"
        className="santa-promo-btn"
        onClick={() => setOpen(true)}
        title="Тайный Санта — новогодний обмен подарками"
        aria-label="Открыть «Тайный Санта»"
        data-testid="santa-promo"
      >
        <Gift size={17} />
        <span>Тайный Санта</span>
      </button>

      <Modal
        open={open}
        onClose={() => setOpen(false)}
        title="Тайный Санта"
        subtitle="Новогодний обмен подарками"
        size="md"
        className="modal--santa"
        footer={
          <>
            <a
              className="santa-cta"
              href={SANTA_URL}
              target="_blank"
              rel="noopener noreferrer"
            >
              Перейти на сайт <ArrowUpRight size={17} />
            </a>
            <button type="button" className="santa-close" onClick={() => setOpen(false)}>
              Позже
            </button>
          </>
        }
      >
        <div className="santa-modal">
          <p className="santa-modal__lead">
            Подарите не вещь, а внимание. Расскажите о себе, предложите подарки и
            найдите тех, с кем хочется обменяться теплом.
          </p>

          <ol className="santa-steps">
            {STEPS.map((step, index) => (
              <li className="santa-step" key={step.title}>
                <span className="santa-step__num">{String(index + 1).padStart(2, '0')}</span>
                <div className="santa-step__body">
                  <strong>{step.title}</strong>
                  <p>{step.text}</p>
                </div>
              </li>
            ))}
          </ol>

          <div className="santa-features">
            {FEATURES.map(({ icon: Icon, label }) => (
              <span className="santa-feature" key={label}>
                <Icon size={15} />
                {label}
              </span>
            ))}
          </div>

          <p className="santa-modal__note">
            Акция действует до 31 декабря. Без случайных людей и обязательств:
            контакты открываются только после того, как пара найдена. Участие
            бесплатное.
          </p>
        </div>
      </Modal>
    </>
  )
}
