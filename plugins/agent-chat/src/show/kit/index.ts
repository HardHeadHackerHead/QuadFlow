/**
 * The page kit's sources as text (bundled with `?raw`; injected by page.ts `buildPageHtml`):
 * forms.css / forms.js for every page, kit.css and the component files for pages that use a
 * `<qf-…>` element. The component files run as one function body (core.js first).
 */
import formsCss from './forms.css?raw'
import formsJs from './forms.js?raw'
import kitCss from './kit.css?raw'
import coreJs from './core.js?raw'
import chartsJs from './charts.js?raw'
import inputsJs from './inputs.js?raw'
import displayJs from './display.js?raw'
import type { PageAssets } from '../page.ts'

/** Drop full-line comments and indentation (smaller pages; the code keeps its meaning). */
const lean = (s: string): string =>
  s
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('//'))
    .join('\n')

export const PAGE_ASSETS: PageAssets = {
  formsCss: lean(formsCss),
  formsJs: lean(formsJs),
  kitCss: lean(kitCss),
  kitJs: lean([coreJs, chartsJs, inputsJs, displayJs].join('\n')),
}
