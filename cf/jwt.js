// JWT HS256 con WebCrypto (Cloudflare Pages Functions, piano Free: niente jsonwebtoken).
// Compatibile con i token di jsonwebtoken usati su Vercel: header {"alg":"HS256","typ":"JWT"}, iat/exp in secondi.
const enc = new TextEncoder()

const b64url = (byte) => {
  let bin = ''
  for (const b of byte) bin += String.fromCharCode(b)
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}
const daB64url = (s) => {
  const bin = atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4))
  return Uint8Array.from(bin, (c) => c.charCodeAt(0))
}
const chiave = (segreto) =>
  crypto.subtle.importKey('raw', enc.encode(segreto), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify'])

export async function firma(payload, segreto, durataSecondi) {
  const ora = Math.floor(Date.now() / 1000)
  const testa = b64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })))
  const corpo = b64url(enc.encode(JSON.stringify({ ...payload, iat: ora, exp: ora + durataSecondi })))
  const sig = await crypto.subtle.sign('HMAC', await chiave(segreto), enc.encode(`${testa}.${corpo}`))
  return `${testa}.${corpo}.${b64url(new Uint8Array(sig))}`
}

// Restituisce il payload se il token è valido e non scaduto, altrimenti null.
export async function verifica(token, segreto) {
  const parti = String(token || '').split('.')
  if (parti.length !== 3 || !segreto) return null
  try {
    const testa = JSON.parse(new TextDecoder().decode(daB64url(parti[0])))
    if (testa.alg !== 'HS256') return null
    const ok = await crypto.subtle.verify('HMAC', await chiave(segreto), daB64url(parti[2]), enc.encode(`${parti[0]}.${parti[1]}`))
    if (!ok) return null
    const payload = JSON.parse(new TextDecoder().decode(daB64url(parti[1])))
    if (typeof payload.exp === 'number' && payload.exp < Math.floor(Date.now() / 1000)) return null
    return payload
  } catch {
    return null
  }
}
