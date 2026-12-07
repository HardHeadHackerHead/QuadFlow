/**
 * Before scanning: refuse drive roots, home and system folders, and warn about folders without a
 * project marker. Reads the root through `ctx.fs` (`project` scope, `fs:read:project`).
 */

/** The file access the check needs (paths relative to the project root). */
export interface ScanFs {
  stat(path: string): Promise<{ size: number } | null>
}

export interface PathValidationResult {
  safe: boolean
  warnings: string[]
}

// Common project root markers — if none exist, it's probably not a project directory
const PROJECT_MARKERS = [
  // Version control
  '.git', '.hg', '.svn',
  // JavaScript / TypeScript
  'package.json', 'deno.json', 'deno.jsonc',
  // Rust
  'Cargo.toml',
  // Python
  'pyproject.toml', 'setup.py', 'setup.cfg', 'requirements.txt', 'Pipfile',
  // Go
  'go.mod',
  // Java / Kotlin / Scala
  'pom.xml', 'build.gradle', 'build.gradle.kts',
  // C / C++
  'Makefile', 'CMakeLists.txt', 'meson.build',
  // Ruby
  'Gemfile',
  // PHP
  'composer.json',
  // Dart / Flutter
  'pubspec.yaml',
  // Elixir
  'mix.exs',
  // Haskell
  'stack.yaml', 'cabal.project',
  // .NET
  'global.json', 'Directory.Build.props',
  // Tauri
  'tauri.conf.json',
  // Containers
  'Dockerfile', 'docker-compose.yml', 'docker-compose.yaml',
]

export async function validateProjectPath(projectPath: string, fs: ScanFs): Promise<PathValidationResult> {
  const warnings: string[] = []
  const normalized = projectPath.replace(/\\/g, '/').toLowerCase().replace(/\/+$/, '')

  // 1. Drive roots — scanning an entire drive
  if (/^[a-z]:?\/?$/.test(normalized) || normalized === '') {
    warnings.push('This is a drive root. Scanning here would include your entire drive.')
    return { safe: false, warnings }
  }

  // 2. User home directories
  const homePatterns = [
    /^[a-z]:\/users\/[^/]+$/,             // Windows: C:\Users\Name
    /^\/home\/[^/]+$/,                     // Linux: /home/name
    /^\/users\/[^/]+$/,                    // macOS: /Users/Name
    /^\/root$/,                            // Linux root home
  ]
  if (homePatterns.some(p => p.test(normalized))) {
    warnings.push('This appears to be a home directory. Scanning here would include all your personal files and folders.')
    return { safe: false, warnings }
  }

  // 3. System directories
  const systemPaths = [
    /^[a-z]:\/windows/,
    /^[a-z]:\/program files/,
    /^[a-z]:\/programdata/,
    /^\/usr$/,    /^\/etc$/,    /^\/var$/,
    /^\/system/,  /^\/library$/,
    /^\/opt$/,    /^\/bin$/,    /^\/sbin$/,
  ]
  if (systemPaths.some(p => p.test(normalized))) {
    warnings.push('This appears to be a system directory. Scanning here is not recommended.')
    return { safe: false, warnings }
  }

  // 4. Common broad personal folders (Desktop, Documents, Downloads, etc.)
  const segments = normalized.split('/').filter(Boolean)
  const lastSegment = segments[segments.length - 1]
  const broadFolders = [
    'desktop', 'documents', 'downloads', 'pictures', 'music', 'videos',
    'onedrive', 'dropbox', 'google drive', 'icloud drive',
  ]
  if (lastSegment && broadFolders.includes(lastSegment)) {
    warnings.push(`"${lastSegment}" is typically a personal folder containing many unrelated projects and files.`)
  }

  // 5. Check for project markers — if none found, warn
  if (warnings.length === 0) {
    let hasMarker = false
    for (const marker of PROJECT_MARKERS) {
      try {
        if (await fs.stat(marker)) {
          hasMarker = true
          break
        }
      } catch {
        // Marker doesn't exist
      }
    }

    if (!hasMarker) {
      warnings.push('No project files detected (package.json, Cargo.toml, go.mod, etc.). This may not be a project root directory.')
    }
  }

  return { safe: warnings.length === 0, warnings }
}

