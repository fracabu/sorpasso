// Invio SMTP leggero per Cloudflare Pages Functions (piano Free: 10 ms di CPU per richiesta).
// Sostituisce nodemailer sul Worker: socket TCP nativo (cloudflare:sockets) con TLS, MIME scritto a mano.
// Stessa interfaccia minima di nodemailer: createTransport(opzioni).sendMail({ from, to, replyTo, bcc, subject, text, html }).
// Copiato da codecraft-studio (cf/smtp-leggero.js). Supporta solo: TLS dall'inizio (porta 465), AUTH PLAIN, testo + HTML in UTF-8.
import { connect } from 'cloudflare:sockets'

const CRLF = '\r\n'
const enc = new TextEncoder()
const dec = new TextDecoder()

class ErroreSmtp extends Error {
  constructor(messaggio, { code, responseCode, command } = {}) {
    super(messaggio)
    this.code = code
    this.responseCode = responseCode
    this.command = command
  }
}

// UTF-8 → base64 (btoa vuole una stringa «binaria»)
function b64(testo) {
  const byte = enc.encode(testo)
  let bin = ''
  for (let i = 0; i < byte.length; i += 0x8000) bin += String.fromCharCode.apply(null, byte.subarray(i, i + 0x8000))
  return btoa(bin)
}

// base64 a righe da 76 caratteri (RFC 2045)
const aRighe = (s) => s.replace(/.{1,76}/g, '$&' + CRLF).trimEnd()

// intestazione con caratteri non ASCII → encoded-word (RFC 2047)
const intestazione = (s) => (/^[\x20-\x7e]*$/.test(s) ? s : `=?UTF-8?B?${b64(s)}?=`)

// «"Nome Cognome" <a@b.it>» → { nome, indirizzo }
function separa(voce) {
  const m = String(voce).match(/^\s*"?([^"<]*?)"?\s*<([^>]+)>\s*$/)
  return m ? { nome: m[1].trim(), indirizzo: m[2].trim() } : { nome: '', indirizzo: String(voce).trim() }
}
const formatta = ({ nome, indirizzo }) => (nome ? `${intestazione(nome)} <${indirizzo}>` : indirizzo)
const elenco = (v) => (v ? (Array.isArray(v) ? v : String(v).split(',')).map((x) => x.trim()).filter(Boolean) : [])

function costruisciMessaggio({ from, to, replyTo, subject, text, html }, dominio) {
  const confine = `=_cc_${crypto.randomUUID()}`
  const id = `<${crypto.randomUUID()}@${dominio}>`
  const righe = [
    `From: ${formatta(separa(from))}`,
    `To: ${elenco(to).map((x) => formatta(separa(x))).join(', ')}`,
    ...(replyTo ? [`Reply-To: ${elenco(replyTo).map((x) => formatta(separa(x))).join(', ')}`] : []),
    `Subject: ${intestazione(subject || '')}`,
    `Date: ${new Date().toUTCString().replace('GMT', '+0000')}`,
    `Message-ID: ${id}`,
    'MIME-Version: 1.0',
  ]
  const parte = (tipo, corpo) => [`--${confine}`, `Content-Type: ${tipo}; charset=utf-8`, 'Content-Transfer-Encoding: base64', '', aRighe(b64(corpo))].join(CRLF)
  if (html && text) {
    righe.push(`Content-Type: multipart/alternative; boundary="${confine}"`, '', parte('text/plain', text), parte('text/html', html), `--${confine}--`)
  } else {
    righe.push(`Content-Type: ${html ? 'text/html' : 'text/plain'}; charset=utf-8`, 'Content-Transfer-Encoding: base64', '', aRighe(b64(html || text || '')))
  }
  // base64 non contiene righe che iniziano con «.»: il dot-stuffing serve solo per sicurezza
  return { dati: righe.join(CRLF).replace(/\r\n\./g, '\r\n..'), id }
}

// una conversazione SMTP: legge le risposte (anche su più righe «250-…») e controlla i codici
function conversazione(socket) {
  const scrittore = socket.writable.getWriter()
  const lettore = socket.readable.getReader()
  let buffer = ''

  async function risposta() {
    for (;;) {
      // una risposta finisce con una riga «NNN testo» (spazio dopo il codice)
      const righe = buffer.split(CRLF)
      for (let i = 0; i < righe.length - 1; i++) {
        if (/^\d{3} /.test(righe[i]) || /^\d{3}$/.test(righe[i])) {
          const testo = righe.slice(0, i + 1).join('\n')
          buffer = righe.slice(i + 1).join(CRLF)
          return { codice: Number(righe[i].slice(0, 3)), testo }
        }
      }
      const { value, done } = await lettore.read()
      if (done) throw new ErroreSmtp('Connessione chiusa dal server', { code: 'ECONNECTION' })
      buffer += dec.decode(value, { stream: true })
    }
  }

  async function comando(riga, atteso, nome = riga.split(' ')[0]) {
    if (riga !== null) await scrittore.write(enc.encode(riga + CRLF))
    const r = await risposta()
    if (!atteso.includes(r.codice)) {
      throw new ErroreSmtp(`SMTP ${nome}: ${r.testo}`, { code: r.codice === 535 ? 'EAUTH' : 'EENVELOPE', responseCode: r.codice, command: nome })
    }
    return r
  }

  const chiudi = async () => {
    try { await scrittore.close() } catch {}
    try { await socket.close() } catch {}
  }
  return { comando, chiudi }
}

// Un trasporto tiene aperta UNA connessione per tutte le mail che manda (il modulo ne manda due:
// notifica + conferma): una sola stretta di mano TLS e un solo AUTH, che sono la parte che costa CPU.
// Chi lo crea deve chiamare close() alla fine della richiesta (QUIT e chiusura del socket).
export function createTransport({ host, port = 465, secure = true, auth, ehlo = 'localhost' }) {
  if (!secure) throw new Error('smtp-leggero: è supportato solo TLS dall\'inizio (secure: true, porta 465)')
  let sessione = null // Promise della conversazione già autenticata
  let usata = false

  function apri() {
    return (async () => {
      let socket
      try {
        socket = connect({ hostname: host, port }, { secureTransport: 'on', allowHalfOpen: false })
      } catch (e) {
        throw new ErroreSmtp(`Connessione a ${host}:${port} non riuscita: ${e.message}`, { code: 'ECONNECTION' })
      }
      const s = conversazione(socket)
      try {
        await s.comando(null, [220], 'GREETING')
        await s.comando(`EHLO ${ehlo}`, [250], 'EHLO')
        await s.comando(`AUTH PLAIN ${b64(`\0${auth.user}\0${auth.pass}`)}`, [235], 'AUTH')
      } catch (e) {
        await s.chiudi()
        throw e
      }
      return s
    })()
  }

  async function close() {
    if (!sessione) return
    const p = sessione
    sessione = null
    try {
      const s = await p
      try { await s.comando('QUIT', [221], 'QUIT') } catch {}
      await s.chiudi()
    } catch {}
  }

  async function sendMail(mail) {
    const mittente = separa(mail.from).indirizzo
    const destinatari = [...elenco(mail.to), ...elenco(mail.cc), ...elenco(mail.bcc)].map((x) => separa(x).indirizzo)
    if (!destinatari.length) throw new ErroreSmtp('Nessun destinatario', { code: 'EENVELOPE' })
    const { dati, id } = costruisciMessaggio(mail, mittente.split('@')[1] || 'localhost')

    if (!sessione) { sessione = apri(); usata = false }
    let s
    try {
      s = await sessione
    } catch (e) {
      sessione = null
      throw e
    }
    try {
      // dalla seconda mail in poi si azzera la busta precedente
      if (usata) await s.comando('RSET', [250], 'RSET')
      usata = true
      await s.comando(`MAIL FROM:<${mittente}>`, [250], 'MAIL FROM')
      for (const d of destinatari) await s.comando(`RCPT TO:<${d}>`, [250, 251], 'RCPT TO')
      await s.comando('DATA', [354], 'DATA')
      const fine = await s.comando(`${dati}${CRLF}.`, [250], 'DATA END')
      return { messageId: id, accepted: destinatari, response: fine.testo }
    } catch (e) {
      // dopo un errore la conversazione può essere in uno stato qualsiasi: la si chiude, la prossima mail riapre
      await close()
      throw e
    }
  }

  return { sendMail, close }
}
