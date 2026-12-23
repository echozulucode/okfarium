import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { cp, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join, resolve, toNamespacedPath } from 'node:path';
import { tmpdir } from 'node:os';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import net from 'node:net';

const exe = resolve(process.argv[2] || 'desktop/src-tauri/target/debug/okfarium-desktop.exe');
const home = await mkdtemp(join(tmpdir(), 'okfarium-restore-'));
const profile = join(home, 'settings');
const registry = join(profile, 'bundles.json');
const fixture = join(home, 'Saved bench notes');
const gone = join(home, 'Disconnected bundle');
const workshop = join(home, 'Workshop notes');
const temporary = join(home, 'Temporary folder');
const backup = join(home, 'Saved bench notes offline');
const fixtureFile = join(fixture, 'index.md');
const roots = async () => JSON.parse(await readFile(registry, 'utf8')).roots;
let app, browser;
async function nativeMenu(action) {
  const driver = spawn('powershell.exe', ['-NoProfile','-Sta','-File',resolve('tests/native-bundle-menu.ps1'),
    '-AppProcess',String(app.pid),'-Action',action], { windowsHide:true, stdio:['ignore','pipe','pipe'] });
  let output='';
  driver.stdout.on('data', chunk=>{output+=chunk;});
  driver.stderr.on('data', chunk=>{output+=chunk;});
  const [code] = await once(driver,'close');
  assert.equal(code,0,output);
  assert.match(output,/PASS: Remove from library/);
}
async function stop() {
  if (browser) { await browser.close().catch(()=>{}); browser = null; }
  if (app && app.exitCode === null && app.signalCode === null) {
    const ended = once(app, 'exit');
    app.kill();
    await ended;
  }
  app = null;
}
async function launch(binary, args = []) {
  const listener = net.createServer().listen(0, '127.0.0.1');
  await once(listener, 'listening');
  const { port } = listener.address();
  await new Promise((accept, reject) => listener.close(error => error ? reject(error) : accept()));
  app = spawn(binary, args, {
    cwd: home, windowsHide: true, stdio: 'ignore',
    env: { ...process.env, OKFARIUM_UPDATE_DISABLED:"1",OKFARIUM_CONFIG_HOME: profile, OKFARIUM_NO_INDEX: '1',
      WEBVIEW2_USER_DATA_FOLDER: join(home, 'webview'),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: '--remote-debugging-port='+port+' --remote-debugging-address=127.0.0.1 --disable-background-networking' }
  });
  for (let i = 0; i < 40; ++i) {
    try { browser = await chromium.connectOverCDP('http://127.0.0.1:' + port, { timeout: 500 }); break; }
    catch { await new Promise(resolve => setTimeout(resolve, 250)); }
  }
  assert.ok(browser, 'WebView2 did not start.');
  const context = browser.contexts()[0];
  await context.setOffline(true);
  const page = context.pages()[0] || await context.waitForEvent('page');
  page.setDefaultTimeout(10000);
  await page.locator('#add:enabled').waitFor();
  return page;
}
try {
  await mkdir(profile);
  await cp('examples/bench-notes', fixture, { recursive:true });
  await mkdir(temporary);
  await mkdir(workshop);
  await writeFile(join(workshop, 'index.md'), '# Workshop Notes\n');
  await writeFile(join(temporary, 'index.md'), '# Session only\n');
  const original = await readFile(fixtureFile, 'utf8');
  // Seed the profile independently. The native Add command's write path is tested in Rust.
  const originalRoots = [fixture, gone].map(toNamespacedPath);
  await writeFile(registry, JSON.stringify({version:1, roots:[...originalRoots,toNamespacedPath(workshop)]}));
  if (process.argv[3]) {
    const rawRegistry = await readFile(registry);
    for (const binary of [resolve(process.argv[3]), exe]) {
      const page = await launch(binary);
      await page.locator('#repos').getByRole('button', {name:/^Bench Notes/}).click();
      await page.locator('#results .card-title').filter({hasText:/^Cold Start$/}).waitFor();
      assert.deepEqual(await readFile(registry), rawRegistry);
      assert.equal(await readFile(fixtureFile, 'utf8'), original);
      await stop();
    }
    console.log('PASS: Both versioned Desktop payloads reopened the same fixture and left registry and source bytes unchanged. Setup was not run.');
  } else {
    const p = await launch(exe, ['--open-bundle', temporary]);
    await p.locator('#repos').getByRole('button', {name:/^Bench Notes/}).waitFor();
    await p.locator('#repos').getByRole('button', {name:/^Session only/}).waitFor();
    await p.getByText('Folder unavailable', {exact:true}).waitFor();
    assert.deepEqual(await roots(), [...originalRoots,toNamespacedPath(workshop)]);

    // The selected row and the right-clicked row are intentionally different.
    const selected=p.locator('#repos').getByRole('button', {name:/^Bench Notes/});
    const workshopRow=p.locator('#repos').getByRole('button', {name:/^Workshop Notes/});
    await selected.click();
    assert.equal(await selected.getAttribute('aria-pressed'),'true');
    assert.equal(await p.locator('#repos').getByRole('button',{name:/^All bundles/})
    .evaluate(el=>!el.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true}))),true);
    await workshopRow.click({button:'right'});
    await nativeMenu('Dismiss');
    await p.waitForFunction(()=>!openingBundleMenu);
    assert.equal(await workshopRow.count(),1);
    assert.deepEqual(await roots(),[...originalRoots,toNamespacedPath(workshop)]);
    await workshopRow.focus();
    await p.keyboard.press('Shift+F10');
    await nativeMenu('Dismiss');
    await p.waitForFunction(()=>!openingBundleMenu);
    await workshopRow.click({button:'right'});
    await nativeMenu('Choose');
    await workshopRow.waitFor({state:'detached'});
    assert.equal(await selected.getAttribute('aria-pressed'),'true');
    assert.equal(await readFile(join(workshop,'index.md'),'utf8'),'# Workshop Notes\n');
    assert.deepEqual(await roots(), originalRoots);
    await stop();

    await rename(fixture, backup);
    const missing = await launch(exe);
    await missing.getByRole('button', {name:'Forget unavailable bundle Saved bench notes'}).waitFor();
    assert.deepEqual(await roots(), originalRoots);
    assert.equal(await missing.locator('#repos').getByRole('button', {name:/^Session only/}).count(),0);
    await stop();

    await rename(backup, fixture);
    // A changed install location uses the same per-user settings, not the executable directory.
    const relocated = join(home, 'different installation', 'okfarium-desktop.exe');
    await mkdir(join(home, 'different installation'));
    await cp(exe, relocated);
    const restored = await launch(relocated);
    await restored.getByRole('button', {name:'Forget unavailable bundle Disconnected bundle'}).click({button:'right'});
    await nativeMenu('Choose');
    await restored.getByRole('button', {name:'Forget unavailable bundle Disconnected bundle'}).waitFor({state:'detached'});
    assert.deepEqual(await roots(), [toNamespacedPath(fixture)]);
    await restored.locator('#repos').getByRole('button', {name:/^Bench Notes/}).click();
    await restored.getByRole('button', {name:'Forget selected bundle'}).click();
    await restored.getByText('No bundles yet', {exact:true}).waitFor();
    assert.deepEqual(await roots(), []);
    assert.equal(await readFile(fixtureFile, 'utf8'), original);
    console.log('PASS: Windows native bundle menu dismisses safely, removes the targeted saved or unavailable bundle, preserves the selection and source files, and stays removed across relaunch. The Forget button and session-only behavior also passed.');
  }
} finally {
  await stop();
  await rm(home, {recursive:true, force:true, maxRetries:5}).catch(error=>console.warn(error.message));
}
