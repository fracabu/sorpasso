// Cloudflare Pages: elenco delle richieste per l'area admin. Stesso comportamento di api/contacts.js (Vercel).
import { neon } from '@neondatabase/serverless'
import { json, preflight } from '../../cf/comune.js'
import { verifica } from '../../cf/jwt.js'

export async function onRequest({ request, env }) {
  if (request.method === 'OPTIONS') return preflight()
  if (request.method !== 'GET') return json(405, { error: 'Method not allowed' })
  try {
    const auth = request.headers.get('authorization') || ''
    if (!auth.startsWith('Bearer ')) return json(401, { error: 'Non autenticato' })
    if (!(await verifica(auth.slice(7), env.JWT_SECRET))) return json(401, { error: 'Token non valido' })

    const sql = neon(env.POSTGRES_URL)
    const rows = await sql`SELECT id, name, surname, email, message, created_at, status FROM contact_requests ORDER BY created_at DESC`
    return json(200, { success: true, contacts: rows })
  } catch (error) {
    console.error('Errore:', error)
    return json(500, { error: 'Errore durante il recupero dei contatti', details: error.message })
  }
}
