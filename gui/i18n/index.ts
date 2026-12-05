// Tiny i18n runtime for the webview. The extension host posts the translated
// message table and the VS Code display language; until then (and for any id
// a translation lacks) the English source strings are used.
import { createSignal } from "solid-js"
import { en, type MessageId, type Messages } from "./en"

export type { MessageId, Messages }

const [messages, setMessagesSignal] = createSignal<Messages>({})
const [locale, setLocaleSignal] = createSignal<string>(navigator.language || "en")

export function setI18n(next: { locale?: string; messages?: Messages }) {
  if (next.locale) setLocaleSignal(next.locale)
  if (next.messages) setMessagesSignal(next.messages)
  if (next.locale) document.documentElement.lang = next.locale
}

export { locale }

const fill = (s: string, args: unknown[]) => s.replace(/\{(\d+)\}/g, (m, i) => (args[+i] !== undefined ? String(args[+i]) : m))

const lookup = (id: string): string | undefined => messages()[id] ?? (en as Record<string, string>)[id]

/** Translate a message id. Reactive: re-runs when the table changes. */
export function t(id: MessageId, ...args: unknown[]): string {
  return fill(lookup(id) ?? id, args)
}

const pluralCache = new Map<string, Intl.PluralRules>()
const plural = (n: number) => {
  const loc = locale()
  let pr = pluralCache.get(loc)
  if (!pr) {
    try {
      pr = new Intl.PluralRules(loc)
    } catch {
      pr = new Intl.PluralRules("en")
    }
    pluralCache.set(loc, pr)
  }
  return pr.select(n)
}

type PluralBase<K> = K extends `${infer B}.other` ? B : never
export type PluralId = PluralBase<MessageId>

/** Plural-aware translation: picks `<id>.<category>`, falling back to `.other`. */
export function tn(id: PluralId, count: number, ...args: unknown[]): string {
  const msg = lookup(`${id}.${plural(count)}`) ?? lookup(`${id}.other`) ?? id
  return fill(msg, [count, ...args])
}

/** Locale-aware wall-clock time (HH:MM:SS). */
export function fmtClockTime(ts: number): string {
  try {
    return new Date(ts).toLocaleTimeString(locale(), { hour: "2-digit", minute: "2-digit", second: "2-digit" })
  } catch {
    return new Date(ts).toLocaleTimeString("en", { hour: "2-digit", minute: "2-digit", second: "2-digit" })
  }
}
