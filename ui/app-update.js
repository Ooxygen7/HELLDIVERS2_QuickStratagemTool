(() => {
    const button = document.getElementById('window-update');
    const fill = document.getElementById('update-circle');
    let state = 'idle', percent = 0, version = '', busy = false;
    function render() {
        const zh = document.documentElement.lang !== 'en';
        button.hidden = state === 'idle';
        button.dataset.state = state;
        button.disabled = state === 'downloading' || state === 'installing';
        const labels = zh
            ? {downloading:'正在下载更新', ready:'安装更新', retry:'重试下载更新', installing:'正在安装更新'}
            : {downloading:'Downloading update', ready:'Install update', retry:'Retry update download', installing:'Installing update'};
        const label = (labels[state] || '') + (state === 'downloading' ? ' · ' + percent + '%' : version ? ' ' + version : '');
        button.title = label;
        button.setAttribute('aria-label',label);
        fill.style.strokeDashoffset = String(100-percent);
    }
    async function check() {
        if (busy) return;
        busy = true;
        let unsubscribe;
        try {
            unsubscribe = await window.electronAPI.onUpdateProgress(value => {
                if (!Number.isFinite(value)) return;
                percent = Math.max(0,Math.min(100,value));
                state = 'downloading';
                render();
            });
            version = await window.electronAPI.checkForUpdates() || '';
            state = version ? 'ready' : 'idle';
        } catch {
            state = state === 'idle' ? 'idle' : 'retry';
        } finally {
            if (unsubscribe) unsubscribe();
            busy = false;
            render();
        }
    }
    button.onclick = async () => {
        if (state === 'retry') return check();
        if (state !== 'ready') return;
        state = 'installing';
        render();
        try {
            await window.flushPendingDataSaves();
            await window.electronAPI.installReadyUpdate();
        } catch (error) {
            state = 'retry';
            render();
            showInlineStatus(String(error), true);
        }
    };
    function renderNotes(body, text) {
        // Release text is untrusted. Format common headings and lists without
        // parsing HTML, creating links, or loading remote images in the WebView.
        body.replaceChildren();
        const lines = text.trim().split(/\r?\n/);
        if (lines.length > 500) {
            body.textContent = text;
            return;
        }
        let list;
        for (const line of lines) {
            const bullet = /^[-*+] +(.+)$/.exec(line);
            if (bullet) {
                if (!list) {
                    list = document.createElement('ul');
                    body.append(list);
                }
                const item = document.createElement('li');
                item.textContent = bullet[1];
                list.append(item);
            } else {
                list = null;
                if (!line.trim()) continue;
                const heading = /^#{1,6} +(.+)$/.exec(line);
                const row = document.createElement(heading ? 'strong' : 'div');
                row.textContent = heading ? heading[1] : line;
                body.append(row);
            }
        }
        body.scrollTop = 0;
    }

    async function waitForPanels() {
        if (document.querySelector('.modal-overlay.active')) {
            await new Promise(resolve => {
                const observer = new MutationObserver(() => {
                    if (document.querySelector('.modal-overlay.active')) return;
                    observer.disconnect();
                    resolve();
                });
                document.querySelectorAll('.modal-overlay').forEach(panel =>
                    observer.observe(panel, {attributes:true, attributeFilter:['class']}));
            });
        }
    }

    async function showReleaseNotes() {
        const notes = await window.electronAPI.pendingReleaseNotes();
        if (!notes?.body?.trim()) return;
        // A legacy upgrade can finish fetching while the user is in settings.
        await waitForPanels();
        try {
            await window.hd2RuntimeMode.setReleaseNotesVisible(true);
            await waitForPanels();
            await presentReleaseNotes(notes);
        } finally {
            await window.hd2RuntimeMode.setReleaseNotesVisible(false);
        }
    }

    async function presentReleaseNotes(notes) {
        const zh = document.documentElement.lang !== 'en';
        const dialog = document.getElementById('release-notes-dialog');
        const close = document.getElementById('release-notes-close');
        document.getElementById('release-notes-title').textContent =
            (zh ? '已更新至 ' : 'Updated to ') + notes.version;
        renderNotes(document.getElementById('release-notes-body'), notes.body);
        close.textContent = zh ? '知道了' : 'Got it';
        close.onclick = () => dialog.close();
        const closed = new Promise(resolve => { dialog.onclose = resolve; });
        dialog.showModal();
        close.focus();
        // Only consume the marker once the dialog is actually open.
        await Promise.allSettled([closed, window.electronAPI.acknowledgeReleaseNotes()]);
    }
    window.hd2AppUpdate = {check, render, showReleaseNotes};
})();
