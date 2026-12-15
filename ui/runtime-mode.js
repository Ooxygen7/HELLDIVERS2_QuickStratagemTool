(() => {
    const text = {
        zh: { title: '选择运行模式', mdl3: 'MDL3挂载模式', mdl3Desc: '游戏内 HUD · 自动配装', ocr: '外置OCR模式', ocrDesc: '桌面悬浮窗 · 文字识别', error: '无法切换模式，请重试：' },
        en: { title: 'Choose a mode', mdl3: 'MDL3 mode', mdl3Desc: 'In-game HUD · Automatic Data Hub loadout', ocr: 'External OCR mode', ocrDesc: 'Desktop HUD · Screen recognition', error: 'Could not select mode. Retry: ' }
    };
    let pending;
    function normalizeStartupMode(value) {
        return value === 'mdl3' || value === 'ocr' ? value : 'ask';
    }
    function ask(language, onPrompt, error) {
        const t = text[language === 'en' ? 'en' : 'zh'];
        const dialog = document.getElementById('runtime-mode-dialog');
        for (const key of ['title', 'mdl3', 'mdl3Desc', 'ocr', 'ocrDesc']) document.getElementById('runtime-mode-' + key).textContent = t[key];
        const message = document.getElementById('runtime-mode-error');
        message.textContent = error ? t.error + String(error) : '';
        const buttons = [...dialog.querySelectorAll('button[data-mode]')];
        return new Promise(resolve => {
            dialog.oncancel = event => event.preventDefault();
            for (const button of buttons) button.onclick = async () => {
                buttons.forEach(b => b.disabled = true);
                try {
                    await window.electronAPI.selectRuntimeMode(button.dataset.mode);
                    dialog.close();
                    resolve(button.dataset.mode);
                } catch (error) {
                    message.textContent = t.error + String(error);
                    buttons.forEach(b => b.disabled = false);
                }
            };
            dialog.showModal();
            onPrompt();
        });
    }
    function choose(language, preference, onPrompt = () => {}) {
        if (pending) return pending;
        const mode = normalizeStartupMode(preference);
        pending = (async () => {
            if (mode === 'ask') return ask(language, onPrompt);
            try {
                await window.electronAPI.selectRuntimeMode(mode);
                return mode;
            } catch (error) {
                return ask(language, onPrompt, error);
            }
        })();
        return pending;
    }
    function sizeMiniWindow() {
        // Settings and blocking dialogs share the same expanded native window.
        // Collapse only after the last one closes. Serialize native resize calls.
        const panels = [...document.querySelectorAll('.modal-overlay, #release-notes-dialog')];
        let applied, resizing = false;
        async function sync() {
            if (resizing) return;
            resizing = true;
            try {
                for (;;) {
                    const expanded = panels.some(panel => panel.open || panel.classList.contains('active'));
                    if (applied === expanded) break;
                    await window.electronAPI.sizeMdl3Window(expanded);
                    applied = expanded;
                }
            } catch (error) {
                console.error('Cannot size the MDL3 window:', error);
            } finally { resizing = false; }
        }
        const observer = new MutationObserver(sync);
        panels.forEach(panel => observer.observe(panel, {attributes: true, attributeFilter: ['class', 'open']}));
        void sync();
    }
    window.hd2RuntimeMode = Object.freeze({ choose, sizeMiniWindow, normalizeStartupMode });
})();
