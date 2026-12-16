/**
 * Plain `<form>` pages without script: the page bridge (page.ts) captures their named fields as
 * the answer, and fills them in again when a saved draft / answer is restored. The helpers are
 * JavaScript source (they run inside the page's frame, injected into its document) — kept as a
 * string so the bundler cannot rename or split them; `formHelpers()` evaluates the same source for
 * the unit tests (`test/show-answer.test.ts`).
 *
 * Capture (`name` → value):
 *   text, textarea, select, number, date, …  the value (a string)
 *   radio                                     the checked one's value, null when none is
 *   one checkbox of a name                    true / false
 *   several checkboxes of a name, or `x[]`    the checked values (an array; key without `[]`)
 *   select multiple                           the selected values (an array)
 *   the same other field name twice           the values (an array)
 *   a kit element's hidden field (data-qf-json) its JSON value (any JSON; null when empty)
 * Skipped: fields without a name, disabled ones, file, password and buttons.
 */

/** Duck type of an `<input>` / `<select>` / `<textarea>` (also what the tests pass). */
export interface FieldLike {
  name: string
  type?: string
  tagName: string
  value: string
  checked?: boolean
  multiple?: boolean
  disabled?: boolean
  options?: ArrayLike<{ value: string; selected: boolean }>
  /** Tests: stands for the `data-qf-json` attribute of a kit element's hidden field. */
  json?: boolean
  hasAttribute?(name: string): boolean
  dispatchEvent?(e: unknown): boolean
}

export const FORM_HELPERS_JS = `
var QF_SKIP={file:1,password:1,submit:1,button:1,reset:1,image:1};
function qfFieldType(f){var t=String(f.tagName||'').toLowerCase();if(t==='select')return f.multiple?'select-multiple':'select';if(t==='textarea')return 'textarea';return String(f.type||'text').toLowerCase()}
function qfIsJson(f){return f.hasAttribute?f.hasAttribute('data-qf-json'):!!f.json}
function qfKey(n){return n.slice(-2)==='[]'?n.slice(0,-2):n}
function qfCapture(fields){
var out={},boxes={},i,f,t,k;
for(i=0;i<fields.length;i++){f=fields[i];if(f.name&&qfFieldType(f)==='checkbox'){k=qfKey(f.name);boxes[k]=(boxes[k]||0)+(f.name.slice(-2)==='[]'?2:1)}}
for(i=0;i<fields.length;i++){f=fields[i];if(!f.name||f.disabled)continue;t=qfFieldType(f);if(QF_SKIP[t])continue;k=qfKey(f.name);
if(qfIsJson(f)){try{out[k]=f.value===''?null:JSON.parse(f.value)}catch(e){out[k]=null}}
else if(t==='checkbox'){if(boxes[k]>1){if(!Array.isArray(out[k]))out[k]=[];if(f.checked)out[k].push(f.value)}else out[k]=!!f.checked}
else if(t==='radio'){if(f.checked)out[k]=f.value;else if(!(k in out))out[k]=null}
else if(t==='select-multiple'){var v=[],o=f.options||[],j;for(j=0;j<o.length;j++)if(o[j].selected)v.push(o[j].value);out[k]=v}
else if(k in out){if(!Array.isArray(out[k]))out[k]=[out[k]];out[k].push(f.value)}
else out[k]=f.value}
return out}
function qfRestore(fields,data){
if(!data||typeof data!=='object'||Array.isArray(data))return 0;
var n=0,seen={},i,f,t,k,v,s;
for(i=0;i<fields.length;i++){f=fields[i];if(!f.name)continue;t=qfFieldType(f);if(QF_SKIP[t])continue;k=qfKey(f.name);if(!Object.prototype.hasOwnProperty.call(data,k))continue;v=data[k];
if(qfIsJson(f)){f.value=v===null||v===undefined?'':JSON.stringify(v);if(f.dispatchEvent&&typeof Event==='function'){try{f.dispatchEvent(new Event('qf:restore'))}catch(e){}}}
else if(t==='checkbox'){f.checked=Array.isArray(v)?v.indexOf(f.value)>=0:(typeof v==='string'?v===f.value:!!v)}
else if(t==='radio'){f.checked=v!==null&&String(v)===f.value}
else if(t==='select-multiple'){var o=f.options||[],j,a=Array.isArray(v)?v.map(String):[String(v)];for(j=0;j<o.length;j++)o[j].selected=a.indexOf(o[j].value)>=0}
else{if(Array.isArray(v)){s=seen[k]||0;seen[k]=s+1;v=v[s]}f.value=v===null||v===undefined?'':typeof v==='string'?v:typeof v==='object'?JSON.stringify(v):String(v)}
n++}
return n}
`

/** The helpers as functions (tests). */
export function formHelpers(): { capture(fields: ArrayLike<FieldLike>): Record<string, unknown>; restore(fields: ArrayLike<FieldLike>, data: unknown): number } {
  // eslint-disable-next-line no-new-func
  const f = new Function(`${FORM_HELPERS_JS}\nreturn { capture: qfCapture, restore: qfRestore }`) as () => ReturnType<typeof formHelpers>
  return f()
}
