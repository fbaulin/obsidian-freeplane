// Bundle with esbuild (IIFE) and run in a disposable Obsidian renderer.
import { extractMap, targetAt, validTag } from '../src/mm/indexProjection';
import { parseMmReadOnly } from '../src/mm/xml';
const checks: string[] = [];
function check(name: string, ok: unknown) { if (!ok) throw new Error(name); checks.push(name); }
const xml = `<map><node ID="root" TEXT="root" FOLDED="true"><hook NAME="MapStyle"><map_styles><node ID="style" TEXT="DO_NOT_INDEX #style [[Wrong]]"/></map_styles></hook>
<node ID="a" TEXT="Кириллица 😀 &amp; [[Spec.pdf#page=2|manual]] #lab/optics #lab/optics" TAGS="native/tag&#10;invalid tag&#10;123"><richcontent TYPE="DETAILS" HIDDEN="true"><html><body><p>secret &amp; detail</p><pre><code>#not-a-tag [[CodeOnly]]</code></pre><table><tr><td>left</td><td>right</td></tr></table><p><a href="Control.md#heading">anchor</a></p></body></html></richcontent></node>
<node ID="b" TEXT="same" LINK="#ID_a"/><node ID="duplicate" TEXT="same"/><node ID="duplicate" TEXT="same"/><node TEXT="missing"/><node ID="code" TEXT="&#96;#example [[No]]&#96; ![[Embed]] https://example.org/#fragment"/>
<node ID="cdata"><richcontent TYPE="NODE"><html><body><p><![CDATA[Literal &amp; #literal]]></p></body></html></richcontent></node></node></map>`;
const record = extractMap('Test.mm', xml);
check('No XML or style configuration in prose', !record.text.includes('DO_NOT_INDEX') && !record.text.includes('<html'));
check('Hidden details and tables included', record.text.includes('secret & detail') && /left\nright/.test(record.text));
check('Code is searchable but not links/tags', record.text.includes('#not-a-tag') && !record.links.some(o => /CodeOnly|No$/.test(o.link!)) && !record.tags.some(o => /not-a-tag|example|fragment/.test(o.tag!)));
check('Native assigned tags and duplicates retained', record.tags.filter(o => o.tag === '#lab/optics').length === 2 && record.tags.some(o => o.tag === '#native/tag'));
check('Invalid native tags remain searchable', record.text.includes('invalid tag') && !record.tags.some(o => o.tag === '#123'));
const link = record.links.find(o => o.link === 'Spec.pdf#page=2')!;
check('XML offsets after Cyrillic emoji and entity', xml.slice(link.xmlStart, link.xmlEnd) === '[[Spec.pdf#page=2|manual]]');
check('Projected UTF-16 offsets', record.text.slice(link.start, link.end) === '[[Spec.pdf#page=2|manual]]');
check('XHTML anchor and embed indexed', record.links.some(o => o.link === 'Control.md#heading') && record.links.some(o => o.link === 'Embed' && o.embed));
check('Local node reference excluded', !record.links.some(o => o.link?.startsWith('#')));
check('Exact hit mapping and stale text rejection', targetAt(record, record.text, [[link.start, link.end]])?.id === 'a' && targetAt(record, record.text + 'changed', [[link.start, link.end]]) === null);
check('Duplicate IDs require structural fallback', record.fields.filter(f => f.text === 'same' && !f.id).length === 2);
check('Missing IDs not repaired by parser/index', !record.fields.find(f => f.text === 'missing')?.id && !parseMmReadOnly(xml).querySelector('node[TEXT="missing"]')?.hasAttribute('ID'));
check('CDATA remains literal', record.text.includes('Literal &amp; #literal'));
check('Valid nested Unicode tags', validTag('#оптика/lab') && !validTag('#123') && !validTag('#bad tag'));
let rejected = false; try { extractMap('Bad.mm', '<map><node></map>'); } catch { rejected = true; }
check('Malformed maps rejected independently', rejected && extractMap('Good.mm', '<map><node ID="ok" TEXT="ok"/></map>').fields.length === 1);
(globalThis as any).freeplaneNativeTestResults = checks;