import { X509Certificate } from 'node:crypto'
import { readFileSync } from 'node:fs'

const certs = readFileSync(0, 'utf8').match(/-----BEGIN CERTIFICATE-----[\s\S]*?-----END CERTIFICATE-----/g)
const matches = (certs ?? [])
  .map((pem) => new X509Certificate(pem))
  .filter((cert) => cert.subject === 'CN=fomo Local Development')
const [cert] = matches
const now = Date.now()
if (
  matches.length !== 1 ||
  cert.fingerprint.replaceAll(':', '') !== process.argv[2].toUpperCase() ||
  cert.validToDate - cert.validFromDate !== 86_400_000 ||
  now < cert.validFromDate ||
  now >= cert.validToDate
) {
  process.exitCode = 1
}
