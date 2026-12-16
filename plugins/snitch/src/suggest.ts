/**
 * Which Snitch groups (and skills) fit a project, from a shallow look at its files: deploy
 * configs point at the cloud skills, a web framework at the audits, mobile app configs at the
 * app store check, screenplay files at film. Pure, tested; the scan itself is in actions.ts.
 */

export interface ProjectScan {
  /** Names in the project root; directories end with `/`. */
  root: string[]
  /** Extra project-relative paths that exist (e.g. `.do/app.yaml`). */
  exists: string[]
  /** `package.json` text, if any. */
  packageJson?: string | null
  /** `app.json` text, if any. */
  appJson?: string | null
  /** Text of the root `*.tf` files. */
  terraform?: string[]
}

export interface Suggestion {
  module: string
  /** Skills to point out (all of the group's skills stay available). */
  skills: string[]
  /** Why, shortest first: `vercel.json`, `React`, … */
  reasons: string[]
}

/** Extra paths the scan checks besides the root listing. */
export const SCAN_PATHS = ['.do/app.yaml', '.do/deploy.template.yaml']

const WEB_DEPS: [string, string][] = [
  ['next', 'Next.js'],
  ['react', 'React'],
  ['vue', 'Vue'],
  ['nuxt', 'Nuxt'],
  ['svelte', 'Svelte'],
  ['@sveltejs/kit', 'SvelteKit'],
  ['astro', 'Astro'],
  ['@angular/core', 'Angular'],
  ['@remix-run/react', 'Remix'],
  ['solid-js', 'Solid'],
  ['preact', 'Preact'],
  ['gatsby', 'Gatsby'],
  ['express', 'Express'],
  ['fastify', 'Fastify'],
  ['hono', 'Hono'],
  ['@builder.io/qwik', 'Qwik'],
]

function deps(pkg: string | null | undefined): Set<string> {
  if (!pkg) return new Set()
  try {
    const o = JSON.parse(pkg) as Record<string, unknown>
    const out = new Set<string>()
    for (const k of ['dependencies', 'devDependencies', 'peerDependencies']) {
      const d = o[k]
      if (d && typeof d === 'object') for (const n of Object.keys(d)) out.add(n)
    }
    return out
  } catch {
    return new Set()
  }
}

export function suggestFor(scan: ProjectScan): Suggestion[] {
  const has = (name: string) => scan.root.some((n) => n.toLowerCase() === name.toLowerCase())
  const exists = (p: string) => scan.exists.includes(p)
  const out: Suggestion[] = []
  const add = (module: string, skill: string | null, reason: string) => {
    let s = out.find((x) => x.module === module)
    if (!s) out.push((s = { module, skills: [], reasons: [] }))
    if (skill && !s.skills.includes(skill)) s.skills.push(skill)
    if (!s.reasons.includes(reason)) s.reasons.push(reason)
  }
  const tf = (scan.terraform ?? []).join('\n')

  // Cloud
  if (has('vercel.json') || has('.vercel/')) add('snitch.cloud', 'snitch-vercel', has('vercel.json') ? 'vercel.json' : '.vercel/')
  if (has('fly.toml')) add('snitch.cloud', 'snitch-flyio', 'fly.toml')
  for (const f of ['railway.json', 'railway.toml']) if (has(f)) add('snitch.cloud', 'snitch-railway', f)
  for (const f of ['wrangler.toml', 'wrangler.json', 'wrangler.jsonc']) if (has(f)) add('snitch.cloud', 'snitch-cloudflare', f)
  for (const f of ['.aws/', 'cdk.json', 'serverless.yml', 'serverless.yaml', 'samconfig.toml']) if (has(f)) add('snitch.cloud', 'snitch-aws', f.replace(/\/$/, '/'))
  if (/provider\s+"aws"/.test(tf)) add('snitch.cloud', 'snitch-aws', 'Terraform AWS provider')
  for (const f of ['azure.yaml', 'azure.yml', 'azure-pipelines.yml', '.azure/']) if (has(f)) add('snitch.cloud', 'snitch-azure', f)
  if (/provider\s+"azurerm"/.test(tf)) add('snitch.cloud', 'snitch-azure', 'Terraform Azure provider')
  for (const p of SCAN_PATHS) if (exists(p)) add('snitch.cloud', 'snitch-digitalocean', p)

  // Audits: a web app
  const d = deps(scan.packageJson)
  const web = WEB_DEPS.filter(([dep]) => d.has(dep)).map(([, name]) => name)
  if (web.length) {
    for (const s of ['snitch-security', 'snitch-ux', 'snitch-ada']) add('snitch.audits', s, web[0])
  }
  // Audits: a mobile app
  let expo = false
  if (scan.appJson) {
    try {
      expo = !!(JSON.parse(scan.appJson) as Record<string, unknown>).expo
    } catch {
      /* not JSON */
    }
  }
  if (expo || d.has('expo') || d.has('react-native')) add('snitch.audits', 'snitch-storeready', 'Expo / React Native app')
  if (has('ios/') || has('android/')) add('snitch.audits', 'snitch-storeready', has('ios/') ? 'ios/' : 'android/')
  if (has('pubspec.yaml') && (has('ios/') || has('android/'))) add('snitch.audits', 'snitch-storeready', 'Flutter app')

  // Film
  const script = scan.root.find((n) => /\.(fountain|fdx)$/i.test(n))
  if (script) add('snitch.film', 'snitch-screenwriter', script)

  const order = ['snitch.audits', 'snitch.writing', 'snitch.film', 'snitch.cloud']
  return out.sort((a, b) => order.indexOf(a.module) - order.indexOf(b.module))
}
