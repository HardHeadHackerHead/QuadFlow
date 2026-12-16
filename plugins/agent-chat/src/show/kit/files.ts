/**
 * The page kit's source files, in injection order (index.ts bundles them with `?raw`; the unit
 * tests and the GUI harness read the same files from disk).
 *   FORMS_*: every page (inside the page bridge, page.ts)
 *   KIT_*:   pages that use a <qf-…> element (one function body, core.js first)
 */
export const FORMS_CSS_FILES = ['forms.css', 'layout.css'] as const
export const FORMS_JS_FILES = ['forms.js', 'layout.js', 'steps.js'] as const
export const KIT_CSS_FILES = ['kit.css'] as const
export const KIT_JS_FILES = ['core.js', 'charts.js', 'inputs.js', 'questions.js', 'display.js'] as const

const NL = '\n'

/** Drop full-line comments and indentation (smaller pages; the code keeps its meaning). */
export const lean = (s: string): string =>
  s
    .split(NL)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('//'))
    .join(NL)

/** The page assets from the files' text (`read(name)`), exactly as index.ts builds them. */
export function assetsFrom(read: (name: string) => string): { formsCss: string; formsJs: string; kitCss: string; kitJs: string } {
  const join = (names: readonly string[]) => lean(names.map(read).join(NL))
  return { formsCss: join(FORMS_CSS_FILES), formsJs: join(FORMS_JS_FILES), kitCss: join(KIT_CSS_FILES), kitJs: join(KIT_JS_FILES) }
}
