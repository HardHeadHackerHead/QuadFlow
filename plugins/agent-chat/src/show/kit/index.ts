/**
 * The page kit's sources as text (bundled with `?raw`; injected by page.ts `buildPageHtml`):
 * forms.css / layout.css and forms.js / layout.js / steps.js for every page, kit.css and the
 * component files for pages that use a `<qf-…>` element. The component files run as one function
 * body (core.js first). The file order is files.ts (the tests read the same files).
 */
import formsCss from './forms.css?raw'
import layoutCss from './layout.css?raw'
import formsJs from './forms.js?raw'
import layoutJs from './layout.js?raw'
import stepsJs from './steps.js?raw'
import kitCss from './kit.css?raw'
import coreJs from './core.js?raw'
import chartsJs from './charts.js?raw'
import inputsJs from './inputs.js?raw'
import questionsJs from './questions.js?raw'
import displayJs from './display.js?raw'
import type { PageAssets } from '../page.ts'
import { lean } from './files.ts'

export const PAGE_ASSETS: PageAssets = {
  formsCss: lean([formsCss, layoutCss].join('\n')),
  formsJs: lean([formsJs, layoutJs, stepsJs].join('\n')),
  kitCss: lean(kitCss),
  kitJs: lean([coreJs, chartsJs, inputsJs, questionsJs, displayJs].join('\n')),
}
