// User-initiated installation; the startup check never downloads an installer.
(() => {
  const $ = id => document.getElementById(id);
  const invoke = (cmd) => window.__TAURI__.core.invoke(cmd);
  let phase = 'idle', available = null, enabled = false, checked = false;
  const check = $('checkUpdates'), install = $('installUpdate'), status = $('updateStatus'), notes = $('updateNotes'), badge = $('updateBadge');
  function render(message) {
    status.textContent = message;
    check.disabled = !enabled || ['checking','installing'].includes(phase);
    install.hidden = phase !== 'available';
    badge.hidden = phase !== 'available';
    notes.hidden = !available?.notes || phase !== 'available';
    notes.textContent = available?.notes || '';
  }
  async function checkNow(automatic = false) {
    if (!enabled || ['checking','installing'].includes(phase)) return;
    checked = true; phase = 'checking'; available = null; render('Checking for updates…');
    try {
      available = await invoke('check_for_updates');
      phase = available ? 'available' : 'idle';
      render(available ? 'Version ' + available.version + ' is available.' : 'You are up to date.');
    } catch (e) {
      phase = 'idle';
      render(automatic ? 'Could not check automatically. You can try again.' : String(e));
    }
  }
  check.onclick = () => void checkNow();
  install.onclick = async () => {
    if (phase !== 'available' || !available) return;

    phase = 'installing'; render('Downloading and verifying the signed update…');
    try {
      if (await invoke('install_update') === false) {
        phase = 'available'; render('Version ' + available.version + ' is available.');
      }
    } catch (e) {
      phase = 'idle'; available = null; render(String(e));
    }
  };
  window.__TAURI__.event.listen('update-progress', ({payload}) => {
    if (phase === 'installing' && Number.isFinite(payload)) render('Downloading signed update… ' + payload + '%');
  }).catch(() => {});
  void (async () => {
    try {
      const reason = await invoke('update_availability');
      enabled = !reason;
      render(reason || 'Check for the latest stable release.');
      if (enabled) setTimeout(() => { if (!checked) void checkNow(true); }, 1500);
    } catch { render('Update checks are unavailable.'); }
  })();
})();
