import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { DEFAULT_SETTINGS, hexToTriplet, normalizeSettings, sanitizeFontFamily, settingsToAttrs, settingsToCssVars } from '../src/settings/settings.ts'

test('normalize: defaults, enums, ranges, types', () => {
  assert.deepEqual(normalizeSettings(undefined), DEFAULT_SETTINGS)
  const s = normalizeSettings({ theme: 'midnight', density: 'bogus', fontSize: 99, lineHeight: '1.4', syntaxHighlight: 'no', thinking: 'hidden' })
  assert.equal(s.theme, 'midnight')
  assert.equal(s.density, DEFAULT_SETTINGS.density)
  assert.equal(s.fontSize, 22)
  assert.equal(s.lineHeight, 1.4)
  assert.equal(s.syntaxHighlight, true)
  assert.equal(s.thinking, 'hidden')
})

test('css vars: palette overrides host tokens per mode; auto leaves them', () => {
  const auto = settingsToCssVars({ ...DEFAULT_SETTINGS, theme: 'auto' }, 'dark')
  assert.equal(auto['--qf-bg'], undefined)
  assert.equal(auto['--qf-primary'], undefined)
  const dark = settingsToCssVars({ ...DEFAULT_SETTINGS, theme: 'paper' }, 'dark')
  const light = settingsToCssVars({ ...DEFAULT_SETTINGS, theme: 'paper' }, 'light')
  assert.notEqual(dark['--qf-bg'], light['--qf-bg'])
  assert.match(light['--qf-bg'], /^\d+ \d+ \d+$/)
  assert.equal(light['--qf-primary'], light['--qf-secondary'])
  // Explicit accent wins over the palette accent.
  const acc = settingsToCssVars({ ...DEFAULT_SETTINGS, theme: 'paper', accent: 'custom', accentCustom: '#f00' }, 'light')
  assert.equal(acc['--qf-primary'], '255 0 0')
  // Invalid custom accent: palette accent stays.
  const bad = settingsToCssVars({ ...DEFAULT_SETTINGS, theme: 'paper', accent: 'custom', accentCustom: 'red;}' }, 'light')
  assert.equal(bad['--qf-primary'], light['--qf-primary'])
})

test('css vars: typography, density, width, code theme', () => {
  const v = settingsToCssVars({ ...DEFAULT_SETTINGS, fontFamily: 'custom', fontFamilyCustom: '"Plex"; } body{', fontSize: 15, contentWidth: 'full', codeTheme: 'terminal' }, 'light')
  assert.equal(v['--ac-font'], '"Plex"  body')
  assert.equal(v['--ac-font-size'], '15px')
  assert.equal(v['--ac-max-width'], '100%')
  assert.equal(v['--ac-hl-kw'], undefined)
  assert.equal(v['--qf-font-mono'], v['--ac-mono'])
  const g = settingsToCssVars(DEFAULT_SETTINGS, 'dark')
  assert.match(g['--ac-hl-kw'], /^\d+ \d+ \d+$/)
  assert.notEqual(g['--ac-hl-kw'], settingsToCssVars(DEFAULT_SETTINGS, 'light')['--ac-hl-kw'])
})

test('attrs and helpers', () => {
  assert.deepEqual(settingsToAttrs({ ...DEFAULT_SETTINGS, syntaxHighlight: false })['data-ac-hl'], 'off')
  assert.equal(hexToTriplet('#0a0B0c'), '10 11 12')
  assert.equal(hexToTriplet('abc'), '170 187 204')
  assert.equal(hexToTriplet('nope'), null)
  assert.equal(sanitizeFontFamily('x url(evil) <y>'), 'x evil) y')
})

test('manifest settings schema matches the defaults', () => {
  const m = JSON.parse(readFileSync(new URL('../quadflow-plugin.json', import.meta.url), 'utf8'))
  const props = m.contributes.settings.properties as Record<string, { default: unknown; oneOf?: { const: unknown }[] }>
  assert.deepEqual(Object.keys(props).sort(), Object.keys(DEFAULT_SETTINGS).sort())
  for (const [k, p] of Object.entries(props)) {
    assert.deepEqual(p.default, (DEFAULT_SETTINGS as unknown as Record<string, unknown>)[k], k)
    if (p.oneOf) assert.ok(p.oneOf.some((o) => o.const === p.default), `${k} default is an option`)
  }
})
