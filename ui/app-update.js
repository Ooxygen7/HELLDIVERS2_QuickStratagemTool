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
    window.hd2AppUpdate = {check, render};
})();
