const hour = 3600
export const nowSeconds = () => Math.floor(Date.now() / 1000)

export function reopens(time: number) {
  const date = new Date(time * 1000)
  const day = date.getUTCDay()
  const hours = date.getUTCHours()
  if ((day === 5 && hours >= 21) || day === 6 || (day === 0 && hours < 22)) {
    return Math.floor(time / 86400) * 86400 + ((7 - day) % 7 * 24 + 22) * hour
  }
  return null
}

export function expiry(now: number, days: number, resolution: number, replay: boolean) {
  const rounded = Math.ceil((now + days * (replay ? 10 : 86400)) / resolution) * resolution
  return replay ? rounded : reopens(rounded) ?? rounded
}
