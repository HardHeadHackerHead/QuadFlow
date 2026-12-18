// `npm run check:schema`: validates src/queries.ts against the live Railway schema. Sends each query unauthenticated: GraphQL validation errors come back before auth errors.
import { readFileSync } from 'node:fs'
const src = readFileSync(new URL('../src/queries.ts', import.meta.url), 'utf8').replace(/export const API_URL[^\n]*\n/, '')
const js = src.replace(/ as const/g, '').replace(/export const/g, 'const') + '\nexport { Q, M }'
const { Q, M } = await import('data:text/javascript,' + encodeURIComponent(js))
let bad = 0
for (const [k, q] of Object.entries({ ...Q, ...M })) {
  const r = await fetch('https://backboard.railway.com/graphql/v2', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query: q }) })
  const j = await r.json()
  const msgs = (j.errors || []).map((e) => e.message)
  const validation = msgs.filter((m) => !/not authorized|unauthorized|authentication|Variable "\$/i.test(m))
  if (validation.length) bad++
  console.log(validation.length ? 'BAD ' : 'ok  ', k, validation.join(' / ').slice(0, 300) || (msgs[0] || '').slice(0, 80))
}
process.exit(bad ? 1 : 0)
