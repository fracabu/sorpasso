// Cloudflare Pages: modulo di contatto. Stesso comportamento di api/contact.js (Vercel):
// salva la richiesta in contact_requests e manda la notifica alla casella Gmail del sito.
// Differenze: Postgres via HTTP (@neondatabase/serverless), SMTP leggero al posto di nodemailer,
// testo dell'utente escapato nell'HTML della mail.
import { neon } from '@neondatabase/serverless'
import { json, preflight, leggiJson, esc } from '../../cf/comune.js'
import { createTransport } from '../../cf/smtp-leggero.js'

export async function onRequest(context) {
  const { request, env } = context
  if (request.method === 'OPTIONS') return preflight()
  if (request.method !== 'POST') return json(405, { error: 'Method not allowed' })

  try {
    const { name, surname, email, message } = await leggiJson(request)

    if (!name || !email || !message) return json(400, { error: 'Nome, email e messaggio sono obbligatori' })
    if (String(message).length < 10) return json(400, { error: 'Il messaggio deve essere di almeno 10 caratteri' })
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return json(400, { error: 'Email non valida' })

    if (!env.GMAIL_EMAIL || !env.GMAIL_PASS) {
      console.error('[API Contact] Credenziali email mancanti')
      return json(500, { error: 'Configurazione server non valida', details: 'Credenziali email non configurate' })
    }

    try {
      const sql = neon(env.POSTGRES_URL)
      await sql`INSERT INTO contact_requests (name, surname, email, message, created_at, status)
                VALUES (${name}, ${surname || ''}, ${email}, ${message}, NOW(), 'new')`
    } catch (dbError) {
      console.error('[API Contact] ERRORE database:', dbError)
      throw new Error(`Errore database: ${dbError.message}`)
    }

    const trasporto = createTransport({
      host: 'smtp.gmail.com',
      port: 465,
      secure: true,
      auth: { user: env.GMAIL_EMAIL, pass: env.GMAIL_PASS },
      ehlo: 'ilsorpassodilorenzobasile.com',
    })
    try {
      await trasporto.sendMail({
        from: `"Il Sorpasso" <${env.GMAIL_EMAIL}>`,
        to: env.GMAIL_EMAIL,
        replyTo: email,
        subject: `Richiesta da ${name} ${surname || ''}`,
        html: `
        <h2>Nuova Richiesta di Contatto</h2>
        <p><strong>Nome:</strong> ${esc(name)}</p>
        <p><strong>Cognome:</strong> ${esc(surname || 'Non fornito')}</p>
        <p><strong>Email:</strong> ${esc(email)}</p>
        <p><strong>Messaggio:</strong></p>
        <p>${esc(message)}</p>
      `,
      })
    } catch (emailError) {
      console.error('[API Contact] ERRORE invio email:', emailError)
      return json(200, {
        success: true,
        warning: 'Richiesta salvata ma email non inviata',
        message: 'La tua richiesta è stata registrata correttamente',
        emailError: emailError.message,
      })
    } finally {
      context.waitUntil(trasporto.close())
    }

    return json(200, { success: true, message: 'Richiesta inviata con successo' })
  } catch (error) {
    console.error('[API Contact] ERRORE GENERALE:', error)
    return json(500, {
      error: "Errore durante l'invio della richiesta",
      details: error.message || 'Errore sconosciuto',
      type: error.name || 'Error',
    })
  }
}
