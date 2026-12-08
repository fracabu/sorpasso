// Cloudflare Pages: login dell'area admin. Stesso comportamento di api/login.js (Vercel):
// confronto con ADMIN_EMAIL / ADMIN_PASSWORD e token JWT di 7 giorni.
import { json, preflight, leggiJson } from '../../cf/comune.js'
import { firma } from '../../cf/jwt.js'

export async function onRequest({ request, env }) {
  if (request.method === 'OPTIONS') return preflight()
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed' })
  try {
    const { email, password } = await leggiJson(request)
    if (!env.ADMIN_EMAIL || email !== env.ADMIN_EMAIL || password !== env.ADMIN_PASSWORD) {
      return json(401, { error: 'Credenziali non valide' })
    }
    const token = await firma({ email }, env.JWT_SECRET, 7 * 24 * 3600)
    return json(200, { success: true, token, user: { email } })
  } catch (error) {
    console.error('Errore login:', error)
    return json(500, { error: 'Errore durante il login' })
  }
}
