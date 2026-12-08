// Pezzi comuni alle Functions di sorpasso su Cloudflare Pages.
// Stesse intestazioni CORS delle funzioni Vercel in api/ (il sito le chiamava da un altro dominio).
export const CORS = {
  'Access-Control-Allow-Credentials': 'true',
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET,OPTIONS,PATCH,DELETE,POST,PUT',
  'Access-Control-Allow-Headers':
    'X-CSRF-Token, X-Requested-With, Accept, Accept-Version, Content-Length, Content-MD5, Content-Type, Date, X-Api-Version, Authorization',
}

export const json = (status, corpo) =>
  new Response(JSON.stringify(corpo), { status, headers: { ...CORS, 'Content-Type': 'application/json; charset=utf-8' } })

export const preflight = () => new Response(null, { status: 200, headers: CORS })

export async function leggiJson(request) {
  try { return await request.json() } catch { return {} }
}

// testo dell'utente dentro l'HTML della mail
export const esc = (s) =>
  String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
