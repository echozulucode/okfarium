import assert from 'node:assert/strict';
import {chromium} from 'playwright-core';
import {resolve} from 'node:path';
import {existsSync} from 'node:fs';
const edge=process.env.OKFARIUM_READER_BROWSER||'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';
assert.ok(existsSync(edge),'Set OKFARIUM_READER_BROWSER to a Chromium executable');
const browser=await chromium.launch({executablePath:edge,headless:true,args:['--disable-background-networking']});
try{
 const ctx=await browser.newContext({offline:true});
 const page=await ctx.newPage(),errors=[],outbound=[];
 page.on('pageerror',e=>errors.push(String(e)));
 page.on('request',r=>{if(/^https?:/.test(r.url()))outbound.push(r.url())});
 await page.setContent('<div id="reader"><header><div id="readType"></div><div id="readDescription"></div></header><article id="preview"></article><aside id="references"></aside></div>');
 await page.addScriptTag({path:resolve('desktop/ui/reader-vendor.js')});
 await page.addScriptTag({content:"function put(tag,value,host,cls){const el=document.createElement(tag);if(cls)el.className=cls;el.textContent=value;host.append(el);return el} function labelType(){return 'Markdown'} function status(){} function invoke(command,payload){window.called={command,payload};return Promise.resolve()} function open(entry,options){window.opened={entry,options};return Promise.resolve(true)}"});
 await page.addScriptTag({path:resolve('desktop/ui/reader.js')});
 const fixture=[
 '---','type: research','title: Evidence fixture','status: draft',
 'generated: {by: agent, at: "2026-12-20"}','verified: {by: "human:test", at: "2026-12-19"}',
 'sources:',
 '  - {id: lab, resource: "https://example.com/paper", title: "First source", author: "Lab", last_modified: "2026-12-12", usage_count: 3}',
 '  - {id: detail, resource: "https://example.com/paper", title: "Second source"}',
 '  - {id: loc, resource: "doc:abc#L1-L2", title: "Local evidence"}',
 '  - {id: scope, resource: "all sample trials", title: "Trial population"}',
 '  - {id: local, resource: "neighbor.md", title: "Neighbor"}',
 '  - {id: unsafe, resource: "javascript:alert(1)", title: "Unsafe URI"}',
 '  - {id: duplicate, resource: "https://example.com/a"}',
 '  - {id: duplicate, resource: "https://example.com/b"}',
 'usage_window: {from: "2026-11-01", to: "2026-12-01"}',
 'x-research-claims: [{id: synthetic-id, source_id: lab, source_ref: "https://example.com/paper", kind: report-attribution}]',
 '---','','# Evidence fixture','','- claim:synthetic-id - The measured value is 7.[^lab][^detail]',
 '', 'Repeated source.[^lab] and note.[^note]', '', 'Missing citation.[^absent] Duplicate.[^duplicate]',
 '', 'Code: `[^lab]`, escaped \\[^lab], and unknown claim:other stays.',
 '', '~~~md','[^lab]','[^code]: code definition','~~~','',
 '## Sources','','Legacy sources prose and [more](neighbor.md).','',
 '[^lab]: Bench report','[^detail]: Second sample','[^note]: Ordinary note','[^duplicate]: Duplicated source',
 '[^note-orphan]: Unused note with context'
 ].join('\n');
 const render=async raw=>page.evaluate(raw=>renderArticle(raw,{path:'topic/fixture.md',title:'Evidence fixture',repo_id:7,repo:'Synthetic'},{
  byPath:new Map([['topic/fixture.md',{path:'topic/fixture.md',title:'Evidence fixture'}],['topic/neighbor.md',{path:'topic/neighbor.md',title:'Neighbor'}]]),
  byId:new Map()
 }),raw);
 await render(fixture);
 assert.equal(await page.locator('#preview .evidence-citation').count(),6);
 assert.equal(await page.locator('#references .evidence-source').count(),9);
 assert.equal(await page.locator('#preview').getByText('The measured value is 7.',{exact:false}).count(),1);
 assert.ok(!(await page.locator('#preview').innerText()).includes('claim:synthetic-id'));
 assert.match(await page.locator('#preview').innerText(),/Code: \[\^lab\], escaped \[\^lab\]/);
 assert.match(await page.locator('#preview pre').innerText(),/\[\^code\]: code definition/);
 assert.equal(await page.locator('#references #evidence-details').evaluate(e=>e.open),false);
 assert.match(await page.locator('#readerEvidenceSummary').innerText(),/Draft.*Unverified/s);
 assert.match(await page.locator('#evidence-source-1').innerText(),/First source.*Author: Lab.*Usage: 3/s);
 assert.match(await page.locator('#evidence-source-2').innerText(),/Second source/);
 assert.match(await page.locator('#evidence-source-3').innerText(),/not directly openable/);
 assert.match(await page.locator('#evidence-source-4').innerText(),/Scope/);
 assert.equal(await page.locator('#evidence-source-6 a').count(),0);
 await page.locator('#citation-1').click();
 assert.equal(await page.evaluate(()=>document.activeElement.id),'evidence-source-1');
 await page.locator('#evidence-source-1 button').first().click();
 assert.equal(await page.evaluate(()=>document.activeElement.id),'citation-1');
 await page.locator('#citation-5').click();
 assert.equal(await page.locator('#evidence-details').evaluate(e=>e.open),true);
 assert.match(await page.locator('#evidence-unresolved').innerText(),/absent.*No matching source/s);
 assert.match(await page.locator('#evidence-details').innerText(),/Authored kind: report-attribution/);
 await page.locator('#evidence-source-5 a').click();
 assert.equal(await page.evaluate(()=>window.opened.entry.path),'topic/neighbor.md');
 await page.locator('#evidence-source-1 a').click();
 assert.deepEqual(await page.evaluate(()=>window.called),{command:'open_reference',payload:{url:'https://example.com/paper'}});
 assert.match(await page.locator('#references').innerText(),/Legacy sources prose/);
 assert.equal(await page.evaluate(raw=>splitPage(raw)[1],fixture),fixture.slice(fixture.indexOf('\n---\n')+5));
 await render('---\ntype: note\n---\n# Plain\n\nA concept without sources.\n');
 assert.equal(await page.locator('.evidence-source').count(),0);
 assert.match(await page.locator('#preview').innerText(),/A concept without sources/);
 await render('---\ntype: note\ncitations: [{title: "Legacy", url: "https://example.com"}]\n---\nLegacy article.\n');
 assert.match(await page.locator('#references').innerText(),/Legacy/);
 await render('---\ntype: note\nsources: [{id: a, resource: "all samples"}]\nverified: {by: "human:test", at: "2026-12-20"}\n---\nCited.[^a]\n');
 assert.match(await page.locator('#readerEvidenceSummary').innerText(),/Human-reviewed/);
 assert.match(await page.locator('#citation-1').getAttribute('aria-label'),/definition missing/);
 await render('---\ntype: note\nsources: [{id: a, resource: "all samples"}]\nx-research-claims: [{id: x, source_id: a, source_ref: "different"}]\n---\n- claim:x - Uncertain.[^a]\n\n[^a]: Note\n');
 assert.match(await page.locator('#preview').innerText(),/claim:x/);
 await render('---\ntype: note\nsources: [{id: a, resource: "https://example.com", title: "<img src=https://example.com/tracker>"}, {id: hidden, resource: "../.hidden/report.md"}]\n---\nTwo definitions.[^a] Hidden.[^hidden] Ordinary note.[^n]\n\n[^a]: First duplicate\n[^a]: Second duplicate\n[^hidden]: Not accessible\n[^n]: First line\n    Second line\n');
 assert.match(await page.locator('#citation-1').getAttribute('aria-label'),/Unresolved/);
 assert.equal(await page.locator('#preview .unresolved-citation').count(),1);
 assert.equal(await page.locator('#evidence-source-2 a').count(),0);
 assert.equal(await page.locator('#references img').count(),0);
 assert.match(await page.locator('#evidence-note-1').innerText(),/First line.*Second line/s);
 await page.locator('#citation-1').click();
 assert.match(await page.locator('#evidence-unresolved').innerText(),/Several footnote definitions/);
 await render('---\nnot yaml: [unterminated\n---\nArticle survives bad metadata.\n');
 assert.match(await page.locator('#preview').innerText(),/Article survives bad metadata/);
 await render('---\ntype: note\nstatus: deprecated\nstale_after: "2000-01-01"\ngenerated: {at: "2026-12-20"}\nverified: [{by: "process:test", at: "2026-12-20"}, {by: "human:bad-date", at: "2026-02-30"}]\n---\nOld but usable.');
 assert.match(await page.locator('#readerEvidenceSummary').innerText(),/Deprecated.*Machine-confirmed.*Stale/s);
 assert.deepEqual(errors,[]);
 assert.deepEqual(outbound,[]);
 console.log('Reader evidence: synthetic Chromium render, claim/source binding, safe navigation and legacy checks passed.');
}finally{await browser.close()}
