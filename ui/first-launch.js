window.showElevationReminder = async function showElevationReminder(language, reveal) {
    try {
        if (await window.electronAPI.takeElevationReminder() !== true) return;
    } catch (error) {
        console.error('Could not check the startup permission reminder:', error);
        return;
    }
    const dialog = document.getElementById('elevation-dialog');
    const proceed = document.getElementById('elevation-continue');
    const exit = document.getElementById('elevation-exit');
    if (language === 'en') {
        document.getElementById('elevation-title').textContent = 'Not running as administrator';
        document.getElementById('elevation-text').textContent = 'The game may miss stratagem inputs. Exit the trigger, right-click its shortcut and choose “Run as administrator”.';
        proceed.textContent = 'Continue';
        exit.textContent = 'Exit';
    }
    return new Promise(resolve => {
        dialog.onclose = resolve;
        proceed.onclick = () => dialog.close();
        dialog.oncancel = event => {
            if (exit.disabled) event.preventDefault();
        };
        exit.onclick = async () => {
            exit.disabled = proceed.disabled = true;
            try {
                await window.electronAPI.close();
            } catch (error) {
                console.error('Could not exit the trigger:', error);
                exit.disabled = proceed.disabled = false;
            }
        };
        dialog.showModal();
        reveal();
        proceed.focus();
    });
};

window.showFirstLaunchNotice = async function showFirstLaunchNotice(language, reveal) {
    if (!await window.electronAPI.beginFirstNotice()) return;
    const dialog = document.getElementById('first-launch-dialog');
    const confirm = document.getElementById('first-launch-confirm');
    const error = document.getElementById('first-launch-error');
    const english = language === 'en';
    if (english) {
        document.getElementById('first-launch-title').textContent = 'Free and open source';
        document.getElementById('first-launch-text').textContent = 'This software is free and open source on GitHub. We have never sold it or charged a fee on any platform. If you paid for it, please take a screenshot of this notice, request a refund immediately, and report the seller.';
    }
    const label = english ? 'OK' : '确定';
    let remaining = 3000;
    let started = null;
    let timer;
    function update() {
        clearTimeout(timer);
        const now = performance.now();
        if (started !== null) remaining = Math.max(0, remaining - (now - started));
        started = null;
        const seconds = Math.ceil(remaining / 1000);
        confirm.disabled = seconds > 0;
        confirm.textContent = seconds === 0 ? label : english ? `OK (${seconds}s)` : `确定（${seconds} 秒）`;
        if (seconds === 0) {
            document.removeEventListener('visibilitychange', update);
            confirm.focus();
        } else if (!document.hidden) {
            started = now;
            timer = setTimeout(update, remaining - (seconds - 1) * 1000);
        }
    }
    return new Promise(resolve => {
        dialog.oncancel = event => event.preventDefault();
        confirm.onclick = async () => {
            if (remaining > 0 || confirm.disabled) return;
            confirm.disabled = true;
            try {
                await window.electronAPI.confirmFirstNotice();
                dialog.close();
                resolve();
            } catch {
                error.textContent = english ? 'Could not save. Please try again.' : '确认状态保存失败，请重试。';
                confirm.disabled = false;
            }
        };
        dialog.showModal();
        reveal();
        document.addEventListener('visibilitychange', update);
        requestAnimationFrame(update);
    });
};
