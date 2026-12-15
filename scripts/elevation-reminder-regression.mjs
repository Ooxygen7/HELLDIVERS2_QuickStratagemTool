import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const index = fs.readFileSync(new URL('../ui/index.html', import.meta.url), 'utf8');
const source = fs.readFileSync(new URL('../ui/first-launch.js', import.meta.url), 'utf8');
assert.match(index, /await window\.showFirstLaunchNotice\([^;]+\);\s*await window\.showElevationReminder\([^;]+\);\s*const runtimeMode = await window\.hd2RuntimeMode\.choose/);
assert.match(index, /id="elevation-text"[^>]*>[^<]*以管理员身份运行/);

function harness(remind) {
    const dialog = {
        open: false,
        showModal() { this.open = true; },
        close() { this.open = false; this.onclose(); },
    };
    const proceed = {focus() { this.focused = true; }};
    const exit = {};
    const elements = {'elevation-dialog':dialog, 'elevation-continue':proceed, 'elevation-exit':exit,
        'elevation-title':{}, 'elevation-text':{}};
    const api = {takeElevationReminder: remind};
    const window = {electronAPI:api};
    vm.runInNewContext(source, {window, document:{getElementById:id => elements[id]}, console:{error(){}}});
    return {show:window.showElevationReminder, api, dialog, proceed, exit, elements};
}

for (const result of [false, null, 'true', new Error('token unavailable')]) {
    const h = harness(async () => { if (result instanceof Error) throw result; return result; });
    await h.show('zh', () => assert.fail('Only confirmed non-elevated launches should prompt'));
    assert.equal(h.dialog.open, false);
}

for (const language of ['zh', 'en']) {
    const h = harness(async () => true);
    let reveals = 0, started = false;
    const pending = h.show(language, () => ++reveals).then(() => { started = true; });
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(reveals, 1);
    assert.equal(started, false);
    assert(h.dialog.open && h.proceed.focused);
    if (language === 'en') assert.match(h.elements['elevation-text'].textContent, /Run as administrator/);
    h.api.close = async () => { throw Error('Exit failed'); };
    await h.exit.onclick();
    assert(h.dialog.open && !h.exit.disabled && !h.proceed.disabled);
    h.proceed.onclick();
    await pending;
    assert(started && !h.dialog.open);
}
console.log('Startup permission reminder, localization, safe fallback and dialog order passed.');
