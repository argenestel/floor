export type Mood = 'happy' | 'calm' | 'worried'
const mouths: Record<Mood, string> = {
  happy: 'M34 50q14 14 28 0', calm: 'M37 54h22', worried: 'M36 58q12 -10 24 0',
}

/** The paycheck, as a character with somewhere to stand. */
export function Paycheck({mood}: {mood: Mood}) {
  return <svg className="paycheck" viewBox="0 0 96 96" aria-hidden="true">
    <path d="M34 76v18M62 76v18" stroke="var(--ink)" strokeWidth="6"/>
    <path d="M4 6h74l14 14v58H4z" fill="white"/>
    <path d="M78 6l14 14H78z" fill="var(--sky-deep)"/>
    <path d="M14 20h40" stroke="var(--red)" strokeWidth="6"/>
    <circle cx="35" cy="38" r="4.5" fill="var(--ink)"/><circle cx="61" cy="38" r="4.5" fill="var(--ink)"/>
    <path d={mouths[mood]} fill="none" stroke="var(--ink)" strokeWidth="5" strokeLinecap="round"/>
  </svg>
}
