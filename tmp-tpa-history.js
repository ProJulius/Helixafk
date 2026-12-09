const http = require('http')
const fs = require('fs')
const dev = JSON.parse(fs.readFileSync('/home/ivan/updated/data/dev.json', 'utf8'))
const key = dev.keys.find((k) => k.id === 'dev-3').code
let cookie = ''
function req(method, path, body) { return new Promise((resolve, reject) => {
  const data = body ? JSON.stringify(body) : null
  const r = http.request({ host: '127.0.0.1', port: 3000, path, method, headers: { 'user-agent': 'helix-local-repair', 'x-helix-dev': '1', ...(cookie ? { cookie } : {}), ...(data ? { 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } : {}) } }, (res) => {
    let out = ''; res.on('data', (c) => out += c); res.on('end', () => { const set = res.headers['set-cookie'] || []; if (set.length) cookie = set.map((v) => v.split(';')[0]).join('; '); resolve({ status: res.statusCode, body: out }) })
  }); r.on('error', reject); if (data) r.write(data); r.end()
}) }
(async () => {
  await req('POST', '/api/dev/login', { key })
  const r = await req('GET', '/api/dev/state')
  const s = JSON.parse(r.body)
  const re = /tpa|teleport|request|anfrage|gesendet|spieler|online|offline|einladung|accept|deny/i
  for (const line of (s.session && s.session.recent) || []) {
    if (re.test(line.text)) console.log(new Date(line.at).toISOString(), line.authKey, line.text)
  }
})().catch((e) => { console.error(e.message); process.exit(1) })
