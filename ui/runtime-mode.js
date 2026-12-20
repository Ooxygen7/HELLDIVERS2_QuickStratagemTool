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
    let syncSize, showingNotes = false;
    function sizeMiniWindow() {
        const panels = [...document.querySelectorAll('.modal-overlay')];
        let applied, pendingResize = Promise.resolve();
        // Serialize the initial collapse, settings and release notes. A caller
        // waiting for expansion must also wait for any resize already in flight.
        syncSize = () => {
            pendingResize = pendingResize.then(async () => {
                const panelOpen = panels.some(panel => panel.classList.contains('active'));
                const target = showingNotes ? 'notes' : panelOpen ? 'settings' : 'mini';
                if (target === applied) return;
                await window.electronAPI.sizeMdl3Window(target !== 'mini', target === 'notes');
                applied = target;
            }).catch(error => console.error('Cannot size the MDL3 window:', error));
            return pendingResize;
        };
        const observer = new MutationObserver(syncSize);
        panels.forEach(panel => observer.observe(panel, {attributes: true, attributeFilter: ['class']}));
        void syncSize();
    }
    async function setReleaseNotesVisible(visible) {
        if (!syncSize) return; // OCR keeps its normal window size.
        showingNotes = visible;
        await syncSize();
        if (visible) await new Promise(requestAnimationFrame);
    }
    window.hd2RuntimeMode = Object.freeze({ choose, sizeMiniWindow, setReleaseNotesVisible, normalizeStartupMode });
})();
