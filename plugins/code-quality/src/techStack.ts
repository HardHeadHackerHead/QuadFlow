/**
 * "Built with": read the project's dependency manifests and name the frameworks, libraries and
 * tools in use. Small hand-written parsers (no TOML/YAML dependency): they only need dependency
 * names, not versions.
 */
import type { DependencyGroup, TechItem, TechKind, TechStack } from './types'

// ==================== Manifest parsers ====================

export interface ParsedManifest {
  ecosystem: string
  dependencies: string[]
}

const basename = (p: string) => p.split('/').pop() ?? p

function jsonKeys(text: string, fields: string[]): string[] {
  try {
    const j = JSON.parse(text) as Record<string, unknown>
    return fields.flatMap((f) => (j[f] && typeof j[f] === 'object' ? Object.keys(j[f] as object) : []))
  } catch {
    return []
  }
}

/** Dependency names from a Cargo.toml: `[*dependencies]` tables and `[*dependencies.name]` headers. */
export function parseCargoToml(text: string): string[] {
  const out: string[] = []
  let inDeps = false
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*$/, '').trim()
    if (!line) continue
    const header = /^\[([^\]]+)\]$/.exec(line)
    if (header) {
      const name = header[1].trim()
      const sub = /(?:^|\.)(?:dev-|build-)?dependencies\.([\w-]+)$/.exec(name)
      if (sub) {
        out.push(sub[1])
        inDeps = false
      } else {
        inDeps = /(?:^|\.)(?:dev-|build-)?dependencies$/.test(name)
      }
      continue
    }
    if (inDeps) {
      const m = /^([\w-]+)\s*=/.exec(line)
      if (m) out.push(m[1])
    }
  }
  return out
}

/** pyproject.toml: PEP 621 `dependencies = [...]` / optional groups, and Poetry tables. */
export function parsePyproject(text: string): string[] {
  const out: string[] = []
  let table = ''
  let inArray = false
  for (const raw of text.split('\n')) {
    const line = raw.replace(/#.*$/, '').trim()
    const header = /^\[([^\]]+)\]$/.exec(line)
    if (header) {
      table = header[1]
      inArray = false
      continue
    }
    const names = (s: string) => {
      for (const m of s.matchAll(/["']([A-Za-z0-9_.-]+)/g)) out.push(m[1])
    }
    if (inArray) {
      names(line)
      if (line.includes(']')) inArray = false
      continue
    }
    if (table === 'project' || table === 'project.optional-dependencies' || table === 'dependency-groups') {
      const m = /^([\w-]+)\s*=\s*\[(.*)$/.exec(line)
      if (m && (table !== 'project' || m[1] === 'dependencies')) {
        names(m[2])
        inArray = !m[2].includes(']')
        continue
      }
    }
    if (/^tool\.poetry\.(?:dev-)?dependencies$|^tool\.poetry\.group\.[\w-]+\.dependencies$/.test(table)) {
      const m = /^([\w.-]+)\s*=/.exec(line)
      if (m && m[1] !== 'python') out.push(m[1])
    }
  }
  return out
}

export function parseRequirements(text: string): string[] {
  return text
    .split('\n')
    .map((l) => l.replace(/#.*$/, '').trim())
    .filter((l) => l && !l.startsWith('-'))
    .map((l) => /^([A-Za-z0-9_.-]+)/.exec(l)?.[1] ?? '')
    .filter(Boolean)
}

export function parseGoMod(text: string): string[] {
  const out: string[] = []
  let inBlock = false
  for (const raw of text.split('\n')) {
    const line = raw.replace(/\/\/.*$/, '').trim()
    if (/^require\s*\($/.test(line)) { inBlock = true; continue }
    if (inBlock && line === ')') { inBlock = false; continue }
    const m = inBlock ? /^(\S+)\s+v/.exec(line) : /^require\s+(\S+)\s+v/.exec(line)
    if (m) out.push(m[1])
  }
  return out
}

/** pubspec.yaml: keys indented under `dependencies:` / `dev_dependencies:`. */
export function parsePubspec(text: string): string[] {
  const out: string[] = []
  let inDeps = false
  for (const raw of text.split('\n')) {
    if (/^\S/.test(raw)) { inDeps = /^(dev_)?dependencies:\s*$/.test(raw); continue }
    const m = inDeps ? /^ {2}([\w-]+):/.exec(raw) : null
    if (m && m[1] !== 'flutter_test') out.push(m[1])
  }
  return out
}

export function parseManifest(path: string, text: string): ParsedManifest | null {
  const name = basename(path)
  switch (name) {
    case 'package.json':
      return { ecosystem: 'npm', dependencies: jsonKeys(text, ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies']) }
    case 'deno.json':
      return { ecosystem: 'deno', dependencies: jsonKeys(text, ['imports']).map((k) => k.replace(/^(npm|jsr):/, '')) }
    case 'composer.json':
      return { ecosystem: 'composer', dependencies: jsonKeys(text, ['require', 'require-dev']).filter((d) => d.includes('/')) }
    case 'Cargo.toml':
      return { ecosystem: 'cargo', dependencies: parseCargoToml(text) }
    case 'pyproject.toml':
      return { ecosystem: 'python', dependencies: parsePyproject(text) }
    case 'requirements.txt':
    case 'requirements-dev.txt':
    case 'Pipfile':
      return { ecosystem: 'python', dependencies: name === 'Pipfile' ? parseCargoToml(text.replace(/\[(dev-)?packages\]/g, '[dependencies]')) : parseRequirements(text) }
    case 'go.mod':
      return { ecosystem: 'go', dependencies: parseGoMod(text) }
    case 'Gemfile':
      return { ecosystem: 'ruby', dependencies: [...text.matchAll(/^\s*gem\s+["']([\w-]+)["']/gm)].map((m) => m[1]) }
    case 'pubspec.yaml':
      return { ecosystem: 'dart', dependencies: parsePubspec(text) }
    case 'pom.xml':
      return { ecosystem: 'maven', dependencies: [...text.matchAll(/<dependency>[\s\S]*?<groupId>([^<]+)<\/groupId>\s*<artifactId>([^<]+)<\/artifactId>/g)].map((m) => `${m[1]}:${m[2]}`) }
    case 'build.gradle':
    case 'build.gradle.kts':
      return { ecosystem: 'gradle', dependencies: [...text.matchAll(/(?:implementation|api|compileOnly|runtimeOnly|testImplementation|kapt|ksp)\s*\(?\s*["']([^:"']+:[^:"']+)/g)].map((m) => m[1]) }
    case 'mix.exs':
      return { ecosystem: 'hex', dependencies: [...text.matchAll(/\{:(\w+),/g)].map((m) => m[1]) }
    case 'Package.swift':
      return { ecosystem: 'swift', dependencies: [...text.matchAll(/\.package\([^)]*url:\s*"[^"]*\/([\w.-]+?)(?:\.git)?"/g)].map((m) => m[1]) }
    case 'setup.py':
      return { ecosystem: 'python', dependencies: [...(/install_requires\s*=\s*\[([\s\S]*?)\]/.exec(text)?.[1] ?? '').matchAll(/["']([A-Za-z0-9_.-]+)/g)].map((m) => m[1]) }
    default:
      if (name.endsWith('.csproj')) {
        return { ecosystem: 'nuget', dependencies: [...text.matchAll(/<PackageReference\s+Include="([^"]+)"/g)].map((m) => m[1]) }
      }
      return null
  }
}

// ==================== Known technologies ====================

type Rule = [match: string, label: string, kind: TechKind]

/**
 * `match` is a package name (`ecosystem:name`), or a prefix ending in `*`. Ecosystems:
 * npm, cargo, python, go, ruby, composer, dart, maven, gradle, nuget, hex, swift, deno.
 */
const RULES: Rule[] = [
  // Desktop / mobile shells
  ['npm:@tauri-apps/*', 'Tauri', 'desktop'], ['cargo:tauri', 'Tauri', 'desktop'],
  ['npm:electron', 'Electron', 'desktop'], ['npm:react-native', 'React Native', 'desktop'],
  ['npm:@capacitor/core', 'Capacitor', 'desktop'], ['dart:flutter', 'Flutter', 'desktop'],
  ['cargo:egui', 'egui', 'desktop'], ['cargo:iced', 'iced', 'desktop'], ['cargo:winit', 'winit', 'desktop'],
  ['python:pyqt5', 'PyQt', 'desktop'], ['python:pyqt6', 'PyQt', 'desktop'], ['python:pyside6', 'PySide', 'desktop'],
  // UI frameworks
  ['npm:react', 'React', 'framework'], ['npm:vue', 'Vue', 'framework'], ['npm:svelte', 'Svelte', 'framework'],
  ['npm:@angular/core', 'Angular', 'framework'], ['npm:solid-js', 'Solid', 'framework'], ['npm:preact', 'Preact', 'framework'],
  ['npm:next', 'Next.js', 'framework'], ['npm:nuxt', 'Nuxt', 'framework'], ['npm:@sveltejs/kit', 'SvelteKit', 'framework'],
  ['npm:astro', 'Astro', 'framework'], ['npm:@remix-run/*', 'Remix', 'framework'], ['npm:gatsby', 'Gatsby', 'framework'],
  ['cargo:leptos', 'Leptos', 'framework'], ['cargo:yew', 'Yew', 'framework'], ['cargo:dioxus', 'Dioxus', 'framework'],
  // UI kits
  ['npm:@radix-ui/*', 'Radix UI', 'ui'], ['npm:@mui/material', 'Material UI', 'ui'], ['npm:@chakra-ui/react', 'Chakra UI', 'ui'],
  ['npm:antd', 'Ant Design', 'ui'], ['npm:@headlessui/react', 'Headless UI', 'ui'], ['npm:lucide-react', 'Lucide icons', 'ui'],
  ['npm:@xterm/xterm', 'xterm.js', 'ui'], ['npm:xterm', 'xterm.js', 'ui'], ['npm:@monaco-editor/*', 'Monaco', 'ui'], ['npm:monaco-editor', 'Monaco', 'ui'],
  ['npm:@codemirror/*', 'CodeMirror', 'ui'], ['npm:react-mosaic-component', 'React Mosaic', 'ui'], ['npm:@dnd-kit/*', 'dnd kit', 'ui'],
  ['npm:framer-motion', 'Framer Motion', 'ui'], ['npm:recharts', 'Recharts', 'ui'], ['npm:d3', 'D3', 'ui'], ['npm:three', 'three.js', 'ui'],
  // State / data fetching
  ['npm:zustand', 'Zustand', 'state'], ['npm:redux', 'Redux', 'state'], ['npm:@reduxjs/toolkit', 'Redux', 'state'],
  ['npm:mobx', 'MobX', 'state'], ['npm:jotai', 'Jotai', 'state'], ['npm:pinia', 'Pinia', 'state'],
  ['npm:@tanstack/react-query', 'TanStack Query', 'state'], ['npm:swr', 'SWR', 'state'], ['npm:@apollo/client', 'Apollo', 'state'],
  // Styling
  ['npm:tailwindcss', 'Tailwind CSS', 'styling'], ['npm:@tailwindcss/*', 'Tailwind CSS', 'styling'], ['npm:sass', 'Sass', 'styling'],
  ['npm:styled-components', 'styled-components', 'styling'], ['npm:@emotion/react', 'Emotion', 'styling'], ['npm:postcss', 'PostCSS', 'styling'],
  // Backend / runtime
  ['npm:express', 'Express', 'backend'], ['npm:fastify', 'Fastify', 'backend'], ['npm:koa', 'Koa', 'backend'], ['npm:hono', 'Hono', 'backend'],
  ['npm:@nestjs/core', 'NestJS', 'backend'], ['npm:socket.io', 'Socket.IO', 'backend'], ['npm:ws', 'ws (WebSocket)', 'backend'],
  ['npm:discord.js', 'discord.js', 'backend'], ['npm:@trpc/server', 'tRPC', 'backend'], ['npm:graphql', 'GraphQL', 'backend'],
  ['cargo:tokio', 'Tokio', 'backend'], ['cargo:axum', 'Axum', 'backend'], ['cargo:actix-web', 'Actix Web', 'backend'],
  ['cargo:rocket', 'Rocket', 'backend'], ['cargo:warp', 'warp', 'backend'], ['cargo:reqwest', 'reqwest', 'backend'],
  ['cargo:hyper', 'hyper', 'backend'], ['cargo:tonic', 'tonic (gRPC)', 'backend'], ['cargo:serde', 'Serde', 'backend'],
  ['cargo:rayon', 'Rayon', 'backend'], ['cargo:tokei', 'tokei', 'backend'], ['cargo:portable-pty', 'portable-pty', 'backend'],
  ['cargo:windows', 'windows-rs (Win32)', 'backend'], ['cargo:notify', 'notify (fs watcher)', 'backend'],
  ['python:django', 'Django', 'backend'], ['python:flask', 'Flask', 'backend'], ['python:fastapi', 'FastAPI', 'backend'],
  ['python:starlette', 'Starlette', 'backend'], ['python:requests', 'Requests', 'backend'], ['python:httpx', 'HTTPX', 'backend'],
  ['python:celery', 'Celery', 'backend'], ['python:pydantic', 'Pydantic', 'backend'],
  ['go:github.com/gin-gonic/gin', 'Gin', 'backend'], ['go:github.com/labstack/echo*', 'Echo', 'backend'],
  ['go:github.com/gofiber/fiber*', 'Fiber', 'backend'], ['go:github.com/go-chi/chi*', 'chi', 'backend'],
  ['ruby:rails', 'Ruby on Rails', 'backend'], ['ruby:sinatra', 'Sinatra', 'backend'],
  ['composer:laravel/framework', 'Laravel', 'backend'], ['composer:symfony/*', 'Symfony', 'backend'],
  ['maven:org.springframework.boot:*', 'Spring Boot', 'backend'], ['gradle:org.springframework.boot:*', 'Spring Boot', 'backend'],
  ['nuget:Microsoft.AspNetCore*', 'ASP.NET Core', 'backend'], ['hex:phoenix', 'Phoenix', 'backend'],
  // Databases / storage
  ['cargo:rusqlite', 'SQLite', 'database'], ['cargo:sqlx', 'SQLx', 'database'], ['cargo:diesel', 'Diesel', 'database'],
  ['cargo:sea-orm', 'SeaORM', 'database'], ['cargo:redis', 'Redis', 'database'], ['cargo:sled', 'sled', 'database'],
  ['npm:prisma', 'Prisma', 'database'], ['npm:@prisma/client', 'Prisma', 'database'], ['npm:drizzle-orm', 'Drizzle', 'database'],
  ['npm:typeorm', 'TypeORM', 'database'], ['npm:mongoose', 'Mongoose', 'database'], ['npm:pg', 'PostgreSQL', 'database'],
  ['npm:better-sqlite3', 'SQLite', 'database'], ['npm:redis', 'Redis', 'database'], ['npm:ioredis', 'Redis', 'database'],
  ['npm:@supabase/supabase-js', 'Supabase', 'database'], ['npm:firebase', 'Firebase', 'database'],
  ['python:sqlalchemy', 'SQLAlchemy', 'database'], ['python:psycopg2', 'PostgreSQL', 'database'], ['python:psycopg', 'PostgreSQL', 'database'],
  ['python:pymongo', 'MongoDB', 'database'], ['go:gorm.io/gorm', 'GORM', 'database'],
  // Build tooling
  ['npm:vite', 'Vite', 'build'], ['npm:webpack', 'webpack', 'build'], ['npm:esbuild', 'esbuild', 'build'],
  ['npm:rollup', 'Rollup', 'build'], ['npm:turbo', 'Turborepo', 'build'], ['npm:@nx/*', 'Nx', 'build'],
  ['npm:typescript', 'TypeScript', 'build'], ['npm:@babel/core', 'Babel', 'build'], ['npm:@swc/core', 'SWC', 'build'],
  ['npm:tsup', 'tsup', 'build'], ['npm:parcel', 'Parcel', 'build'],
  // Testing
  ['npm:vitest', 'Vitest', 'testing'], ['npm:jest', 'Jest', 'testing'], ['npm:playwright', 'Playwright', 'testing'],
  ['npm:@playwright/test', 'Playwright', 'testing'], ['npm:playwright-core', 'Playwright', 'testing'], ['npm:cypress', 'Cypress', 'testing'], ['npm:mocha', 'Mocha', 'testing'],
  ['npm:@testing-library/*', 'Testing Library', 'testing'], ['python:pytest', 'pytest', 'testing'],
  ['cargo:proptest', 'proptest', 'testing'], ['cargo:criterion', 'Criterion', 'testing'], ['cargo:insta', 'insta', 'testing'],
  ['go:github.com/stretchr/testify', 'testify', 'testing'], ['ruby:rspec', 'RSpec', 'testing'],
  // CLI
  ['cargo:clap', 'clap', 'cli'], ['npm:commander', 'Commander', 'cli'], ['npm:yargs', 'yargs', 'cli'],
  ['python:click', 'Click', 'cli'], ['python:typer', 'Typer', 'cli'], ['go:github.com/spf13/cobra', 'Cobra', 'cli'],
  ['cargo:ratatui', 'Ratatui', 'cli'], ['npm:ink', 'Ink', 'cli'],
  // AI / ML
  ['npm:@anthropic-ai/sdk', 'Anthropic SDK', 'ai'], ['npm:openai', 'OpenAI SDK', 'ai'], ['npm:ai', 'Vercel AI SDK', 'ai'],
  ['npm:langchain', 'LangChain', 'ai'], ['python:anthropic', 'Anthropic SDK', 'ai'], ['python:openai', 'OpenAI SDK', 'ai'],
  ['python:torch', 'PyTorch', 'ai'], ['python:tensorflow', 'TensorFlow', 'ai'], ['python:transformers', 'Transformers', 'ai'],
  ['python:numpy', 'NumPy', 'ai'], ['python:pandas', 'pandas', 'ai'], ['python:scikit-learn', 'scikit-learn', 'ai'],
  ['cargo:llama-cpp-2', 'llama.cpp', 'ai'], ['cargo:candle-core', 'Candle', 'ai'], ['cargo:ort', 'ONNX Runtime', 'ai'],
  // Lint / format
  ['npm:eslint', 'ESLint', 'tooling'], ['npm:prettier', 'Prettier', 'tooling'], ['npm:@biomejs/biome', 'Biome', 'tooling'],
  ['python:ruff', 'Ruff', 'tooling'], ['python:black', 'Black', 'tooling'], ['python:mypy', 'mypy', 'tooling'],
  ['cargo:specta', 'specta', 'tooling'], ['cargo:tauri-specta', 'tauri-specta', 'tooling'],
]

const PYTHON_NORMALIZE = (n: string) => n.toLowerCase().replace(/_/g, '-')

function matchRule(ecosystem: string, dep: string): Rule | undefined {
  const key = `${ecosystem}:${ecosystem === 'python' ? PYTHON_NORMALIZE(dep) : dep}`
  return RULES.find(([m]) => (m.endsWith('*') ? key.startsWith(m.slice(0, -1)) : key === m))
}

/** Order kinds appear in. */
export const KIND_ORDER: TechKind[] = ['desktop', 'framework', 'backend', 'ui', 'state', 'styling', 'database', 'ai', 'cli', 'build', 'testing', 'tooling']

export const KIND_LABELS: Record<TechKind, string> = {
  desktop: 'App platform', framework: 'Frameworks', backend: 'Backend & runtime', ui: 'UI libraries',
  state: 'State & data', styling: 'Styling', database: 'Databases', ai: 'AI & data', cli: 'CLI',
  build: 'Build tools', testing: 'Testing', tooling: 'Lint & tooling',
}

/** Build the stack from manifest texts (path → content). Pure, for tests. */
export function buildStack(manifests: { path: string; text: string }[]): TechStack {
  const items = new Map<string, TechItem>()
  const groups = new Map<string, DependencyGroup>()
  for (const { path, text } of manifests) {
    const parsed = parseManifest(path, text)
    if (!parsed) continue
    const group = groups.get(parsed.ecosystem) ?? { ecosystem: parsed.ecosystem, manifests: [], dependencies: [] }
    group.manifests.push(path)
    for (const dep of parsed.dependencies) {
      if (!group.dependencies.includes(dep)) group.dependencies.push(dep)
      const rule = matchRule(parsed.ecosystem, dep)
      if (!rule) continue
      const [, label, kind] = rule
      const item = items.get(label) ?? { label, kind, packages: [], sources: [] }
      if (!item.packages.includes(dep)) item.packages.push(dep)
      if (!item.sources.includes(path)) item.sources.push(path)
      items.set(label, item)
    }
    groups.set(parsed.ecosystem, group)
  }
  const ordered = [...items.values()].sort(
    (a, b) => KIND_ORDER.indexOf(a.kind) - KIND_ORDER.indexOf(b.kind) || b.sources.length - a.sources.length || a.label.localeCompare(b.label),
  )
  const ecosystems = [...groups.values()].map((g) => ({ ...g, dependencies: g.dependencies.sort() }))
  return { items: ordered, ecosystems, dependencyCount: ecosystems.reduce((n, g) => n + g.dependencies.length, 0) }
}

/** Read the manifests with `readText` (project-relative paths) and build the stack. */
export async function detectStack(paths: string[], readText: (p: string) => Promise<string>): Promise<TechStack> {
  const manifests = (
    await Promise.all(paths.map(async (path) => {
      try {
        return { path, text: await readText(path) }
      } catch {
        return null
      }
    }))
  ).filter((m): m is { path: string; text: string } => m !== null)
  return buildStack(manifests)
}
