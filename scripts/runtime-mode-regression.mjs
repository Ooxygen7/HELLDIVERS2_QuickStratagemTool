import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const source = fs.readFileSync(new URL('../ui/runtime-mode.js', import.meta.url), 'utf8');
const native = fs.readFileSync(new URL('../src-tauri/src/hud_bridge.rs', import.meta.url), 'utf8');
assert.doesNotMatch(native, /input::cancel_and_wait\(/,
    'choosing a mode must not invoke the shutdown API that permanently rejects SendInput reservations');
function harness() {
    const elements = new Map();
    const buttons = ['mdl3', 'ocr'].map(mode => ({ dataset: {mode}, disabled: false }));
    let open = false, fail = true;
    const calls = [];
    const dialog = { querySelectorAll: () => buttons, showModal: () => open = true, close: () => open = false };
    const context = vm.createContext({ document: { getElementById: id => {
        if (id === 'runtime-mode-dialog') return dialog;
        if (!elements.has(id)) elements.set(id, {});
        return elements.get(id);
    }}, window: { electronAPI: { selectRuntimeMode: async mode => {
        calls.push(mode);
        if (fail) throw Error('unavailable');
    }}} });
    vm.runInContext(source, context);
    return { api:context.window.hd2RuntimeMode, dialog, buttons, elements, calls, isOpen:()=>open, allow:()=>{fail=false;} };
}
for (const preference of ['ask', undefined, null, true, 0, 'MDL3', 'invalid', {}, []]) {
    const h = harness();
    const {api,dialog,buttons} = h;
    let prompts = 0;
    const pending = api.choose('zh', preference, () => prompts++);
    assert.equal(api.choose('en', 'ocr'), pending, 'one selection per launch');
    assert.equal(h.isOpen(), true);
    assert.deepEqual(h.calls, [], 'asking leaves native mode pending');
    assert.equal(prompts, 1);
    let prevented = false;
    dialog.oncancel({ preventDefault: () => prevented = true });
    assert.equal(prevented, true, 'Escape must not start an implicit mode');
    const button = buttons.find(b => b.dataset.mode === 'mdl3');
    await button.onclick();
    assert.equal(h.isOpen(), true, 'native rejection keeps the choice available');
    assert.ok(buttons.every(b => !b.disabled));
    h.allow();
    await button.onclick();
    assert.equal(await pending, 'mdl3');
    assert.equal(h.isOpen(), false);
}
for (const mode of ['mdl3', 'ocr']) {
    const h = harness();
    h.allow();
    const pending = h.api.choose('en', mode, () => assert.fail('automatic startup opened a prompt'));
    assert.equal(h.api.choose('en', mode), pending);
    assert.equal(await pending, mode);
    assert.deepEqual(h.calls, [mode]);
    assert.equal(h.isOpen(), false);

    const fallback = harness();
    const retry = fallback.api.choose('en', mode);
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(fallback.isOpen(), true);
    assert.match(fallback.elements.get('runtime-mode-error').textContent, /unavailable/);
    fallback.allow();
    const other = mode === 'mdl3' ? 'ocr' : 'mdl3';
    await fallback.buttons.find(button => button.dataset.mode === other).onclick();
    assert.equal(await retry, other);
    assert.deepEqual(fallback.calls, [mode, other]);
}
// A cached announcement can arrive before the first compact resize completes.
{
    let onSettings, finishCollapse, settingsOpen = false;
    const calls = [];
    const context = {
        document: {querySelectorAll: () => [{classList:{contains: () => settingsOpen}}]},
        MutationObserver: class {
            constructor(cb) { onSettings = cb; }
            observe() {}
        },
        requestAnimationFrame: cb => cb(),
        window: {electronAPI:{sizeMdl3Window(expanded, notes) {
            calls.push([expanded, notes]);
            if (calls.length === 1) return new Promise(resolve => { finishCollapse = resolve; });
        }}},
    };
    vm.runInNewContext(source, context);
    const ui = context.window.hd2RuntimeMode;
    await ui.setReleaseNotesVisible(true);
    await ui.setReleaseNotesVisible(false);
    assert.deepEqual(calls, [], 'OCR must never resize');
    ui.sizeMiniWindow();
    await new Promise(resolve => setImmediate(resolve));
    const expanded = ui.setReleaseNotesVisible(true);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(calls, [[false, false]]);
    finishCollapse();
    await expanded;
    assert.deepEqual(calls, [[false, false], [true, true]]);
    settingsOpen = true;
    await onSettings();
    await ui.setReleaseNotesVisible(false);
    assert.deepEqual(calls.at(-1), [true, false], 'settings stay expanded after the announcement closes');
    settingsOpen = false;
    await onSettings();
    assert.deepEqual(calls.at(-1), [false, false]);
}
console.log('Runtime mode choice, release notes sizing, retries and native failure recovery passed.');
