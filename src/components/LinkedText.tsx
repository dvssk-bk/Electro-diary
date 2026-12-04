import { Fragment, type ReactNode } from 'react'

/**
 * Ссылка в тексте ответа: http(s)://, www. или адрес с явным доменом
 * (например, `t.me/...`). Хвостовая пунктуация не попадает в адрес.
 */
const LINK_PATTERN =
  /((?:https?:\/\/|www\.)[^\s<>"']+|(?:[a-z0-9-]+\.)+(?:ru|com|net|org|io|me|dev|edu|gov|info|рф)(?:\/[^\s<>"']*)?)/gi

const TRAILING_PUNCTUATION = /[.,;:!?…)\]}»"']+$/

function splitTrailing(raw: string): { link: string; tail: string } {
  const match = raw.match(TRAILING_PUNCTUATION)
  if (!match) return { link: raw, tail: '' }
  return {
    link: raw.slice(0, raw.length - match[0].length),
    tail: match[0],
  }
}

function hrefFor(link: string): string {
  return /^https?:\/\//i.test(link) ? link : `https://${link}`
}

/** Разбивает текст на обычные фрагменты и ссылки. */
export function linkifyText(text: string): ReactNode[] {
  const nodes: ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null

  LINK_PATTERN.lastIndex = 0
  while ((match = LINK_PATTERN.exec(text)) !== null) {
    const { link, tail } = splitTrailing(match[0])
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index))
    }
    if (link) {
      nodes.push(
        <a
          key={`${match.index}-${link}`}
          className="text-link"
          href={hrefFor(link)}
          target="_blank"
          rel="noopener noreferrer"
        >
          {link}
        </a>,
      )
      if (tail) nodes.push(tail)
    } else {
      nodes.push(match[0])
    }
    lastIndex = match.index + match[0].length
  }

  if (lastIndex < text.length) nodes.push(text.slice(lastIndex))
  return nodes.length ? nodes : [text]
}

/** Текст, в котором ссылки открываются в новой вкладке. */
export function LinkedText({ text }: { text: string }) {
  return <>{linkifyText(text).map((node, index) => <Fragment key={index}>{node}</Fragment>)}</>
}
