const invoke = window.__TAURI__?.core?.invoke || (async () => null);

let currentPage = 'dashboard';
let channels = [];
let masterVolume = 1.0;
let micProcessing = null;
let devices = [];
let sessions = [];
let presets = [];
let mixerState = null;
let activePreset = null;
let meterAnimFrame = null;
let pipelineRunning = false;
let pipelineStatus = { running: false, input_level: 0, output_level: 0, gain_reduction: 0 };
let appRoutes = {}; // pid -> channel assignment
let micMuted = false;
let miniMode = false;

const channelIcons = {
  mic: '🎙', system: '🖥', game: '🎮',
  chat: '💬', music: '🎵', browser: '🌐'
};

// Init
window.addEventListener('DOMContentLoaded', async () => {
  setupNav();
  setupTitlebar();
  await loadData();
  renderPage();
  startMeters();
  setupHotkeys();
  // Auto-load saved settings
  await invoke('load_settings');
  await loadData();
  renderPage();
});

function setupHotkeys() {
  document.addEventListener('keydown', async (e) => {
    // Ctrl+M = toggle mic mute
    if (e.ctrlKey && e.key === 'm') {
      e.preventDefault();
      micMuted = await invoke('toggle_mic_mute') || false;
      renderPage();
      showToast(micMuted ? '🔇 Mic Muted' : '🎙 Mic Live');
    }
    // Ctrl+Shift+M = toggle mini mode
    if (e.ctrlKey && e.shiftKey && e.key === 'M') {
      e.preventDefault();
      toggleMiniMode();
    }
    // Ctrl+S = save settings
    if (e.ctrlKey && e.key === 's') {
      e.preventDefault();
      await invoke('save_settings');
      showToast('Settings saved');
    }
  });
}

function showToast(msg) {
  let toast = document.getElementById('vain-toast');
  if (!toast) {
    toast = document.createElement('div');
    toast.id = 'vain-toast';
    toast.className = 'toast';
    document.body.appendChild(toast);
  }
  toast.textContent = msg;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2000);
}

function toggleMiniMode() {
  miniMode = !miniMode;
  document.getElementById('app').classList.toggle('mini-mode', miniMode);
}

function setupTitlebar() {
  document.getElementById('btn-min').addEventListener('click', () => invoke('minimize_window'));
  document.getElementById('btn-max').addEventListener('click', () => invoke('maximize_window'));
  document.getElementById('btn-close').addEventListener('click', () => invoke('close_window'));
}

function setupNav() {
  document.querySelectorAll('.nav-btn').forEach(btn => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.nav-btn').forEach(b => b.classList.remove('active'));
      btn.classList.add('active');
      currentPage = btn.dataset.page;
      renderPage();
    });
  });
}

async function loadData() {
  try {
    channels = await invoke('get_channels') || [];
    masterVolume = await invoke('get_master_volume') ?? 1.0;
    micProcessing = await invoke('get_mic_processing') || null;
    devices = await invoke('get_devices') || [];
    sessions = await invoke('get_audio_sessions') || [];
    presets = await invoke('get_presets') || [];
    mixerState = await invoke('get_mixer_state') || null;
  } catch (e) {
    console.warn('Load error:', e);
  }
}

function renderPage() {
  const el = document.getElementById('content');
  const renderers = {
    dashboard: renderDashboard,
    mixer: renderMixer,
    microphone: renderMicrophone,
    equalizer: renderEqualizer,
    apps: renderApps,
    devices: renderDevices,
    presets: renderPresets,
    settings: renderSettings,
  };
  el.innerHTML = (renderers[currentPage] || renderDashboard)();
  attachPageEvents();
}

// ─── DASHBOARD ───
function renderDashboard() {
  const activeChannels = channels.filter(c => !c.muted).length;
  const inputDevices = devices.filter(d => d.device_type === 'input').length;
  const outputDevices = devices.filter(d => d.device_type === 'output').length;

  return `
    <div class="stats-row">
      <div class="stat-card">
        <div class="stat-label">Master Volume</div>
        <div class="stat-value accent">${Math.round(masterVolume * 100)}%</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Active Channels</div>
        <div class="stat-value">${activeChannels}/${channels.length}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Input Devices</div>
        <div class="stat-value">${inputDevices}</div>
      </div>
      <div class="stat-card">
        <div class="stat-label">Output Devices</div>
        <div class="stat-value">${outputDevices}</div>
      </div>
    </div>

    <div class="master-strip">
      <div class="master-label">Master</div>
      <input type="range" class="master-slider" min="0" max="100" value="${Math.round(masterVolume * 100)}" data-action="master-volume">
      <div class="master-value" id="master-val">${Math.round(masterVolume * 100)}%</div>
    </div>

    <div class="page-subtitle">Audio Channels</div>
    <div class="channels-grid">
      ${channels.map(ch => renderChannelStrip(ch)).join('')}
    </div>

    <div style="margin-top:20px">
      <div class="page-subtitle">Running Applications</div>
      <div class="card">
        ${sessions.length === 0 ? '<div class="empty-state">No audio sessions detected</div>' :
          sessions.slice(0, 8).map(s => `
            <div class="app-row">
              <div class="app-icon">▶</div>
              <div class="app-name">${escHtml(s.display_name || s.name)}</div>
              <div class="app-volume-value">${Math.round(s.volume * 100)}%</div>
            </div>
          `).join('')}
      </div>
    </div>
  `;
}

function renderChannelStrip(ch) {
  const vol = Math.round(ch.volume * 100);
  const icon = channelIcons[ch.id] || '🔊';
  return `
    <div class="channel-strip ${ch.muted ? '' : 'active'}" data-channel="${ch.id}">
      <div class="channel-icon">${icon}</div>
      <div class="channel-name">${escHtml(ch.name)}</div>
      <div class="meter-container">
        <div class="meter-bar-wrap"><div class="meter-bar" id="meter-l-${ch.id}" style="height:${randomMeter()}%"></div></div>
        <div class="meter-bar-wrap"><div class="meter-bar" id="meter-r-${ch.id}" style="height:${randomMeter()}%"></div></div>
      </div>
      <div class="volume-slider-wrap">
        <div class="volume-value" id="vol-label-${ch.id}">${vol}</div>
        <input type="range" min="0" max="100" value="${vol}" data-action="channel-volume" data-id="${ch.id}">
      </div>
      <div class="channel-controls">
        <button class="ctrl-btn ${ch.muted ? 'muted' : ''}" data-action="mute" data-id="${ch.id}">M</button>
        <button class="ctrl-btn ${ch.solo ? 'soloed' : ''}" data-action="solo" data-id="${ch.id}">S</button>
      </div>
    </div>
  `;
}

// ─── MIXER ───
function renderMixer() {
  const outputs = ['Speakers', 'Headphones', 'Stream Out', 'Recording'];
  const sources = channels.map(c => c.name);

  return `
    <div class="page-title">Mixer & Routing</div>
    <div class="master-strip">
      <div class="master-label">Master</div>
      <input type="range" class="master-slider" min="0" max="100" value="${Math.round(masterVolume * 100)}" data-action="master-volume">
      <div class="master-value" id="master-val">${Math.round(masterVolume * 100)}%</div>
    </div>

    <div class="page-subtitle">Channel Strips</div>
    <div class="channels-grid">
      ${channels.map(ch => renderChannelStrip(ch)).join('')}
    </div>

    <div style="margin-top:20px">
      <div class="page-subtitle">Routing Matrix</div>
      <div class="card" style="overflow-x:auto">
        <table class="matrix-table">
          <thead>
            <tr><th></th>${outputs.map(o => `<th>${o}</th>`).join('')}</tr>
          </thead>
          <tbody>
            ${sources.map((s, si) => `
              <tr>
                <td style="text-align:left;font-weight:500">${s}</td>
                ${outputs.map((_, oi) => {
                  const connected = (oi === 0) || (si === 0 && oi === 2);
                  return `<td><span class="matrix-dot ${connected ? 'connected' : ''}" data-src="${si}" data-out="${oi}"></span></td>`;
                }).join('')}
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    </div>
  `;
}

// ─── MICROPHONE ───
function renderMicrophone() {
  if (!micProcessing) return '<div class="empty-state">Loading...</div>';
  const ng = micProcessing.noise_gate;
  const comp = micProcessing.compressor;
  const lim = micProcessing.limiter;
  const de = micProcessing.de_esser;

  const inputDevices = devices.filter(d => d.device_type === 'input');
  const outputDevices = devices.filter(d => d.device_type === 'output');

  return `
    <div class="page-title">Microphone Processing</div>

    <div class="card pipeline-control">
      <div style="display:flex;align-items:center;justify-content:space-between;margin-bottom:12px">
        <div style="display:flex;align-items:center;gap:12px">
          <button class="btn ${pipelineRunning ? 'btn-danger' : 'btn-primary'}" data-action="toggle-pipeline" style="min-width:120px">
            ${pipelineRunning ? '⏹ Stop' : '▶ Start'} Processing
          </button>
          <span class="pipeline-status ${pipelineRunning ? 'active' : ''}" id="pipeline-indicator">
            ${pipelineRunning ? 'LIVE' : 'OFF'}
          </span>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:12px">
        <div>
          <div class="param-label">Input Device</div>
          <select class="device-select" data-action="select-input-device">
            ${inputDevices.map(d => `<option value="${escHtml(d.name)}" ${d.is_default ? 'selected' : ''}>${escHtml(d.name)}</option>`).join('')}
          </select>
        </div>
        <div>
          <div class="param-label">Output Device</div>
          <select class="device-select" data-action="select-output-device">
            ${outputDevices.map(d => `<option value="${escHtml(d.name)}" ${d.is_default ? 'selected' : ''}>${escHtml(d.name)}</option>`).join('')}
          </select>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1fr auto 1fr;gap:12px;align-items:end;margin-bottom:12px">
        <div>
          <div class="param-label">Pre-Gain</div>
          <div style="display:flex;align-items:center;gap:8px">
            <input type="range" min="-20" max="20" value="${micProcessing.pre_gain || 0}" step="0.5"
              data-action="mic-param" data-effect="pre_gain" data-param="value" data-unit="dB" style="flex:1">
            <span class="param-value-display" id="pv-pre_gain-value">${micProcessing.pre_gain || 0} dB</span>
          </div>
        </div>
        <div style="text-align:center">
          <button class="btn ${micProcessing.monitor ? 'btn-primary' : ''}" data-action="toggle-monitor" style="min-width:100px">
            ${micProcessing.monitor ? '🔊 Monitor ON' : '🔇 Monitor OFF'}
          </button>
        </div>
        <div>
          <button class="btn ${micMuted ? 'btn-danger' : ''}" data-action="quick-mic-mute" style="width:100%">
            ${micMuted ? '🔇 MIC MUTED' : '🎙 MIC LIVE'}
          </button>
        </div>
      </div>

      <div style="display:grid;grid-template-columns:1fr 1fr;gap:16px">
        <div>
          <div class="param-label">Input Level</div>
          <div class="level-meter"><div class="level-fill input-level" id="input-level-bar" style="width:${Math.round(pipelineStatus.input_level * 100)}%"></div></div>
        </div>
        <div>
          <div class="param-label">Output Level</div>
          <div class="level-meter"><div class="level-fill output-level" id="output-level-bar" style="width:${Math.round(pipelineStatus.output_level * 100)}%"></div></div>
        </div>
      </div>
    </div>

    <div class="spectrum-wrap">
      <canvas class="spectrum-canvas" id="mic-spectrum"></canvas>
    </div>

    <div class="page-subtitle" style="margin-top:16px">Voice Presets</div>
    <div class="card" style="margin-bottom:16px">
      <div style="display:grid;grid-template-columns:repeat(4,1fr);gap:10px">
        <button class="preset-btn" data-action="voice-preset" data-preset="reset">
          <div class="preset-icon">🎙</div><div class="preset-name">Clean</div>
        </button>
        <button class="preset-btn" data-action="voice-preset" data-preset="deep">
          <div class="preset-icon">🔊</div><div class="preset-name">Deep</div>
        </button>
        <button class="preset-btn" data-action="voice-preset" data-preset="chipmunk">
          <div class="preset-icon">🐿</div><div class="preset-name">Chipmunk</div>
        </button>
        <button class="preset-btn" data-action="voice-preset" data-preset="robot">
          <div class="preset-icon">🤖</div><div class="preset-name">Robot</div>
        </button>
        <button class="preset-btn" data-action="voice-preset" data-preset="radio">
          <div class="preset-icon">📻</div><div class="preset-name">Radio</div>
        </button>
        <button class="preset-btn" data-action="voice-preset" data-preset="cave">
          <div class="preset-icon">🏔</div><div class="preset-name">Cave</div>
        </button>
        <button class="preset-btn" data-action="voice-preset" data-preset="telephone">
          <div class="preset-icon">📞</div><div class="preset-name">Phone</div>
        </button>
        <button class="preset-btn" data-action="voice-preset" data-preset="monster">
          <div class="preset-icon">👹</div><div class="preset-name">Monster</div>
        </button>
      </div>
    </div>

    <div class="page-subtitle">Simple Controls</div>
    <div class="card" style="margin-bottom:16px">
      <div class="simple-control">
        <div class="simple-label">🎚 Volume</div>
        <input type="range" min="-20" max="20" value="${micProcessing.pre_gain || 0}" step="1"
          data-action="mic-param" data-effect="pre_gain" data-param="value" data-unit="dB" class="simple-slider">
        <span class="simple-value" id="pv-pre_gain-value">${micProcessing.pre_gain || 0} dB</span>
      </div>
      <div class="simple-control">
        <div class="simple-label">🎵 Pitch</div>
        <input type="range" min="-12" max="12" value="${micProcessing.pitch?.semitones || 0}" step="1"
          data-action="simple-pitch" class="simple-slider">
        <span class="simple-value" id="simple-pitch-val">${micProcessing.pitch?.semitones || 0} st</span>
      </div>
      <div class="simple-control">
        <div class="simple-label">🔈 Bass</div>
        <input type="range" min="0" max="100" value="${Math.round((micProcessing.compressor?.makeup_gain || 4) / 24 * 100)}" step="1"
          data-action="simple-bass" class="simple-slider">
        <span class="simple-value" id="simple-bass-val">${Math.round((micProcessing.compressor?.makeup_gain || 4) / 24 * 100)}%</span>
      </div>
      <div class="simple-control">
        <div class="simple-label">🔉 Reverb</div>
        <input type="range" min="0" max="100" value="${Math.round((micProcessing.reverb?.mix || 0) * 100)}" step="1"
          data-action="simple-reverb" class="simple-slider">
        <span class="simple-value" id="simple-reverb-val">${Math.round((micProcessing.reverb?.mix || 0) * 100)}%</span>
      </div>
      <div class="simple-control">
        <div class="simple-label">🔁 Echo</div>
        <input type="range" min="0" max="100" value="${Math.round((micProcessing.echo?.mix || 0) * 100)}" step="1"
          data-action="simple-echo" class="simple-slider">
        <span class="simple-value" id="simple-echo-val">${Math.round((micProcessing.echo?.mix || 0) * 100)}%</span>
      </div>
      <div class="simple-control">
        <div class="simple-label">🚪 Noise Gate</div>
        <div class="toggle ${ng.enabled ? 'on' : ''}" data-action="toggle-effect" data-effect="noise_gate" style="margin-left:auto"></div>
      </div>
    </div>

    <div style="text-align:center;margin-bottom:16px">
      <button class="btn" data-action="toggle-advanced" style="font-size:11px;padding:6px 16px;opacity:0.7">
        ⚙ Advanced Settings
      </button>
    </div>

    <div id="advanced-section" style="display:none">
      <div class="effect-block">
        <div class="effect-header">
          <div class="effect-title">Noise Gate</div>
          <div class="toggle ${ng.enabled ? 'on' : ''}" data-action="toggle-effect" data-effect="noise_gate"></div>
        </div>
        <div class="param-grid">
          ${paramSlider('Threshold', ng.threshold, -80, 0, 'dB', 'noise_gate', 'threshold')}
          ${paramSlider('Attack', ng.attack_ms, 0.1, 50, 'ms', 'noise_gate', 'attack_ms')}
          ${paramSlider('Release', ng.release_ms, 5, 500, 'ms', 'noise_gate', 'release_ms')}
          ${paramSlider('Hold', ng.hold_ms, 1, 200, 'ms', 'noise_gate', 'hold_ms')}
        </div>
      </div>
      <div class="effect-block">
        <div class="effect-header">
          <div class="effect-title">Compressor</div>
          <div class="toggle ${comp.enabled ? 'on' : ''}" data-action="toggle-effect" data-effect="compressor"></div>
        </div>
        <div class="param-grid">
          ${paramSlider('Threshold', comp.threshold, -60, 0, 'dB', 'compressor', 'threshold')}
          ${paramSlider('Ratio', comp.ratio, 1, 20, ':1', 'compressor', 'ratio')}
          ${paramSlider('Attack', comp.attack_ms, 0.1, 100, 'ms', 'compressor', 'attack_ms')}
          ${paramSlider('Release', comp.release_ms, 10, 1000, 'ms', 'compressor', 'release_ms')}
          ${paramSlider('Knee', comp.knee, 0, 20, 'dB', 'compressor', 'knee')}
          ${paramSlider('Makeup', comp.makeup_gain, 0, 24, 'dB', 'compressor', 'makeup_gain')}
        </div>
      </div>
      <div class="effect-block">
        <div class="effect-header">
          <div class="effect-title">Limiter</div>
          <div class="toggle ${lim.enabled ? 'on' : ''}" data-action="toggle-effect" data-effect="limiter"></div>
        </div>
        <div class="param-grid">
          ${paramSlider('Threshold', lim.threshold, -20, 0, 'dB', 'limiter', 'threshold')}
          ${paramSlider('Release', lim.release_ms, 5, 500, 'ms', 'limiter', 'release_ms')}
        </div>
      </div>
      <div class="effect-block">
        <div class="effect-header">
          <div class="effect-title">De-Esser</div>
          <div class="toggle ${de.enabled ? 'on' : ''}" data-action="toggle-effect" data-effect="de_esser"></div>
        </div>
        <div class="param-grid">
          ${paramSlider('Threshold', de.threshold, -40, 0, 'dB', 'de_esser', 'threshold')}
          ${paramSlider('Frequency', de.frequency, 2000, 12000, 'Hz', 'de_esser', 'frequency')}
        </div>
      </div>
      <div class="effect-block">
        <div class="effect-header">
          <div class="effect-title">Pitch Shifter</div>
          <div class="toggle ${(micProcessing.pitch?.enabled) ? 'on' : ''}" data-action="toggle-effect" data-effect="pitch"></div>
        </div>
        <div class="param-grid">
          ${paramSlider('Semitones', micProcessing.pitch?.semitones || 0, -12, 12, 'st', 'pitch', 'semitones')}
          ${paramSlider('Mix', (micProcessing.pitch?.mix || 1) * 100, 0, 100, '%', 'pitch', 'mix')}
        </div>
      </div>
      <div class="effect-block">
        <div class="effect-header">
          <div class="effect-title">Reverb</div>
          <div class="toggle ${(micProcessing.reverb?.enabled) ? 'on' : ''}" data-action="toggle-effect" data-effect="reverb"></div>
        </div>
        <div class="param-grid">
          ${paramSlider('Decay', (micProcessing.reverb?.decay || 0.5) * 100, 0, 100, '%', 'reverb', 'decay')}
          ${paramSlider('Mix', (micProcessing.reverb?.mix || 0.2) * 100, 0, 100, '%', 'reverb', 'mix')}
        </div>
      </div>
      <div class="effect-block">
        <div class="effect-header">
          <div class="effect-title">Echo / Delay</div>
          <div class="toggle ${(micProcessing.echo?.enabled) ? 'on' : ''}" data-action="toggle-effect" data-effect="echo"></div>
        </div>
        <div class="param-grid">
          ${paramSlider('Delay', micProcessing.echo?.delay_ms || 250, 10, 1000, 'ms', 'echo', 'delay_ms')}
          ${paramSlider('Feedback', (micProcessing.echo?.feedback || 0.3) * 100, 0, 95, '%', 'echo', 'feedback')}
          ${paramSlider('Mix', (micProcessing.echo?.mix || 0.2) * 100, 0, 100, '%', 'echo', 'mix')}
        </div>
      </div>
    </div>

    <div class="page-subtitle" style="margin-top:16px">Mic Test</div>
    <div class="card mic-test-card">
      <div style="display:flex;align-items:center;gap:16px">
        <button class="btn ${pipelineRunning ? 'btn-danger' : 'btn-primary'}" data-action="toggle-mic-test" style="min-width:160px;font-size:14px;padding:12px 20px">
          ${pipelineRunning ? '⏹ Stop Test' : '🎙 Test My Mic'}
        </button>
        <div>
          <div style="font-weight:600;font-size:13px">${pipelineRunning ? 'Listening...' : 'Click to hear your voice'}</div>
          <div style="font-size:11px;color:var(--text-muted)">Routes your mic through the full processing chain</div>
        </div>
      </div>
      ${pipelineRunning ? `
        <div style="margin-top:12px;display:grid;grid-template-columns:1fr 1fr;gap:16px">
          <div>
            <div class="param-label">Input</div>
            <div class="level-meter"><div class="level-fill input-level" id="test-input-bar" style="width:0%"></div></div>
          </div>
          <div>
            <div class="param-label">Output</div>
            <div class="level-meter"><div class="level-fill output-level" id="test-output-bar" style="width:0%"></div></div>
          </div>
        </div>
      ` : ''}
    </div>
  `;
}

function paramSlider(label, value, min, max, unit, effect, param) {
  const pct = ((value - min) / (max - min)) * 100;
  return `
    <div class="param-item">
      <div class="param-label">${label}</div>
      <div class="param-value-display" id="pv-${effect}-${param}">${Math.round(value * 10) / 10} ${unit}</div>
      <input type="range" min="${min}" max="${max}" value="${value}" step="${(max - min) / 200}"
        data-action="mic-param" data-effect="${effect}" data-param="${param}" data-unit="${unit}">
    </div>
  `;
}

// ─── EQUALIZER ───
function renderEqualizer() {
  if (!micProcessing) return '';
  const eq = micProcessing.eq;

  return `
    <div class="page-title">Equalizer</div>

    <div class="effect-block">
      <div class="effect-header">
        <div class="effect-title">Parametric EQ</div>
        <div class="toggle ${eq.enabled ? 'on' : ''}" data-action="toggle-effect" data-effect="eq"></div>
      </div>
      <div class="eq-canvas-wrap">
        <canvas class="eq-canvas" id="eq-canvas"></canvas>
      </div>

      <div class="param-grid" style="margin-bottom:16px">
        ${paramSlider('High Pass', eq.high_pass, 20, 500, 'Hz', 'eq', 'high_pass')}
        ${paramSlider('Low Pass', eq.low_pass, 1000, 20000, 'Hz', 'eq', 'low_pass')}
      </div>

      <div class="page-subtitle">Bands</div>
      ${eq.bands.map((band, i) => `
        <div class="card" style="margin-bottom:8px">
          <div style="display:flex;align-items:center;gap:8px;margin-bottom:8px">
            <span style="font-weight:600;font-size:12px">Band ${i + 1}</span>
            <span class="app-channel">${band.band_type}</span>
          </div>
          <div class="param-grid">
            <div class="param-item">
              <div class="param-label">Frequency</div>
              <div class="param-value-display">${band.frequency} Hz</div>
              <input type="range" min="20" max="20000" value="${band.frequency}" data-action="eq-band" data-band="${i}" data-param="frequency">
            </div>
            <div class="param-item">
              <div class="param-label">Gain</div>
              <div class="param-value-display">${band.gain} dB</div>
              <input type="range" min="-24" max="24" value="${band.gain}" step="0.5" data-action="eq-band" data-band="${i}" data-param="gain">
            </div>
            <div class="param-item">
              <div class="param-label">Q Factor</div>
              <div class="param-value-display">${band.q}</div>
              <input type="range" min="0.1" max="10" value="${band.q}" step="0.1" data-action="eq-band" data-band="${i}" data-param="q">
            </div>
          </div>
        </div>
      `).join('')}
    </div>
  `;
}

// ─── APPS ───
function renderApps() {
  const outputDevices = devices.filter(d => d.device_type === 'output');
  const routeOptions = ['Default', 'Game', 'Chat', 'Music', 'Stream'];

  return `
    <div class="page-title">Application Audio</div>

    <div class="card" style="margin-bottom:16px">
      <div class="card-title" style="margin-bottom:8px">Audio Routing</div>
      <div style="color:var(--text-muted);font-size:12px;margin-bottom:12px">
        Assign each application to a channel for separate input/output control — like SteelSeries Sonar and Voicemeeter.
      </div>
      <div style="display:grid;grid-template-columns:repeat(auto-fit, minmax(200px, 1fr));gap:8px;margin-bottom:12px">
        ${routeOptions.map(r => `
          <div class="route-channel-card" data-route="${r}">
            <div style="font-weight:600;font-size:13px">${r}</div>
            <div style="font-size:11px;color:var(--text-muted)">
              Output: ${r === 'Default' ? 'System Default' : (outputDevices[0]?.name || 'Default')}
            </div>
            <div style="font-size:11px;color:var(--accent)" id="route-count-${r}">
              ${sessions.filter(s => (appRoutes[s.pid] || 'Default') === r).length} apps
            </div>
          </div>
        `).join('')}
      </div>
    </div>

    <div class="page-subtitle">Per-Application Volume & Routing</div>
    <div class="card">
      ${sessions.length === 0
        ? '<div class="empty-state">No audio sessions detected.<br>Play some audio to see applications here.</div>'
        : sessions.map(s => {
          const currentRoute = appRoutes[s.pid] || 'Default';
          return `
            <div class="app-row">
              <div class="app-icon">▶</div>
              <div class="app-name">${escHtml(s.display_name || s.name)}</div>
              <input type="range" class="app-volume-slider" min="0" max="100" value="${Math.round(s.volume * 100)}"
                data-action="app-volume" data-pid="${s.pid}">
              <div class="app-volume-value" id="app-vol-${s.pid}">${Math.round(s.volume * 100)}%</div>
              <select class="route-select" data-action="app-route" data-pid="${s.pid}">
                ${routeOptions.map(r => `<option value="${r}" ${currentRoute === r ? 'selected' : ''}>${r}</option>`).join('')}
              </select>
            </div>
          `;
        }).join('')}
    </div>
    <div style="margin-top:12px">
      <button class="btn" data-action="refresh-sessions">Refresh Sessions</button>
    </div>
  `;
}

// ─── DEVICES ───
function renderDevices() {
  const inputs = devices.filter(d => d.device_type === 'input');
  const outputs = devices.filter(d => d.device_type === 'output');

  return `
    <div class="page-title">Audio Devices</div>

    <div class="page-subtitle">Input Devices</div>
    ${inputs.length === 0 ? '<div class="card"><div class="empty-state">No input devices found</div></div>' :
      inputs.map(d => renderDeviceCard(d)).join('')}

    <div style="margin-top:16px">
      <div class="page-subtitle">Output Devices</div>
      ${outputs.length === 0 ? '<div class="card"><div class="empty-state">No output devices found</div></div>' :
        outputs.map(d => renderDeviceCard(d)).join('')}
    </div>

    <div style="margin-top:16px">
      <button class="btn" data-action="refresh-devices">Refresh Devices</button>
    </div>
  `;
}

function renderDeviceCard(d) {
  const isInput = d.device_type === 'input';
  return `
    <div class="device-card ${d.is_default ? 'default' : ''}">
      <div class="device-type-icon">${isInput ? '🎙' : '🔊'}</div>
      <div class="device-info">
        <div class="device-name">${escHtml(d.name)}</div>
        <div class="device-detail">${d.channels}ch · ${d.sample_rates.join(', ')} Hz</div>
      </div>
      ${d.is_default ? '<span class="badge badge-default">Default</span>' : ''}
      <span class="badge ${isInput ? 'badge-input' : 'badge-output'}">${d.device_type}</span>
    </div>
  `;
}

// ─── PRESETS ───
function renderPresets() {
  return `
    <div class="page-title">Presets</div>
    <div class="page-subtitle">Audio Profiles</div>
    <div class="presets-grid">
      ${presets.map(p => `
        <div class="preset-card ${activePreset === p.id ? 'active' : ''}" data-action="load-preset" data-id="${p.id}">
          <div class="preset-name">${escHtml(p.name)}</div>
          <div class="preset-category">${escHtml(p.category)}</div>
        </div>
      `).join('')}
    </div>
  `;
}

// ─── SETTINGS ───
function renderSettings() {
  return `
    <div class="page-title">Settings</div>

    <div class="card">
      <div class="card-title" style="margin-bottom:12px">Audio Engine</div>
      <div class="setting-row">
        <div>
          <div class="setting-label">Sample Rate</div>
          <div class="setting-desc">Audio processing sample rate</div>
        </div>
        <select>
          <option>44100 Hz</option>
          <option selected>48000 Hz</option>
          <option>96000 Hz</option>
        </select>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-label">Buffer Size</div>
          <div class="setting-desc">Lower = less latency, more CPU</div>
        </div>
        <select>
          <option>64 samples</option>
          <option>128 samples</option>
          <option selected>256 samples</option>
          <option>512 samples</option>
        </select>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-label">Audio API</div>
          <div class="setting-desc">Windows audio backend</div>
        </div>
        <select>
          <option selected>WASAPI Shared</option>
          <option>WASAPI Exclusive</option>
        </select>
      </div>
    </div>

    <div class="card" style="margin-top:12px">
      <div class="card-title" style="margin-bottom:12px">Appearance</div>
      <div class="setting-row">
        <div>
          <div class="setting-label">Theme</div>
          <div class="setting-desc">Application color scheme</div>
        </div>
        <select>
          <option selected>Dark</option>
          <option>Midnight</option>
          <option>AMOLED</option>
        </select>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-label">Accent Color</div>
          <div class="setting-desc">Primary accent color</div>
        </div>
        <select>
          <option selected>Violet</option>
          <option>Blue</option>
          <option>Cyan</option>
          <option>Green</option>
        </select>
      </div>
    </div>

    <div class="card" style="margin-top:12px">
      <div class="card-title" style="margin-bottom:12px">Behavior</div>
      <div class="setting-row">
        <div>
          <div class="setting-label">Start with Windows</div>
          <div class="setting-desc">Launch Vain on system startup</div>
        </div>
        <div class="toggle" data-action="setting-toggle" data-setting="autostart"></div>
      </div>
      <div class="setting-row">
        <div>
          <div class="setting-label">Minimize to Tray</div>
          <div class="setting-desc">Keep running in system tray</div>
        </div>
        <div class="toggle on" data-action="setting-toggle" data-setting="tray"></div>
      </div>
      <div class="setting-row" style="border-bottom:none">
        <div>
          <div class="setting-label">Push-to-Talk</div>
          <div class="setting-desc">Hold a key to unmute microphone</div>
        </div>
        <button class="btn">Set Key</button>
      </div>
    </div>

    <div class="card" style="margin-top:12px">
      <div class="card-title" style="margin-bottom:12px">Settings & Data</div>
      <div class="setting-row">
        <div>
          <div class="setting-label">Save Settings</div>
          <div class="setting-desc">Save all settings to disk (Ctrl+S)</div>
        </div>
        <button class="btn btn-primary" data-action="save-settings">Save</button>
      </div>
      <div class="setting-row" style="border-bottom:none">
        <div>
          <div class="setting-label">Load Settings</div>
          <div class="setting-desc">Reload saved settings from disk</div>
        </div>
        <button class="btn" data-action="load-settings">Load</button>
      </div>
    </div>

    <div class="card" style="margin-top:12px">
      <div class="card-title" style="margin-bottom:12px">Keyboard Shortcuts</div>
      <div class="setting-row">
        <div class="setting-label">Ctrl + M</div>
        <div class="setting-desc">Toggle Mic Mute</div>
      </div>
      <div class="setting-row">
        <div class="setting-label">Ctrl + Shift + M</div>
        <div class="setting-desc">Toggle Mini Mode</div>
      </div>
      <div class="setting-row" style="border-bottom:none">
        <div class="setting-label">Ctrl + S</div>
        <div class="setting-desc">Save Settings</div>
      </div>
    </div>

    <div style="margin-top:16px;text-align:center;color:var(--text-muted);font-size:11px">
      Vain Audio v0.1.0
    </div>
  `;
}

// ─── EVENT HANDLERS ───
function attachPageEvents() {
  // Channel volume
  document.querySelectorAll('[data-action="channel-volume"]').forEach(el => {
    el.addEventListener('input', async (e) => {
      const id = e.target.dataset.id;
      const vol = parseInt(e.target.value);
      const label = document.getElementById(`vol-label-${id}`);
      if (label) label.textContent = vol;
      await invoke('set_channel_volume', { id, volume: vol / 100 });
      const ch = channels.find(c => c.id === id);
      if (ch) ch.volume = vol / 100;
    });
  });

  // Master volume
  document.querySelectorAll('[data-action="master-volume"]').forEach(el => {
    el.addEventListener('input', async (e) => {
      const vol = parseInt(e.target.value);
      document.querySelectorAll('#master-val').forEach(v => v.textContent = vol + '%');
      masterVolume = vol / 100;
      await invoke('set_master_volume', { volume: masterVolume });
    });
  });

  // Mute / Solo
  document.querySelectorAll('[data-action="mute"]').forEach(el => {
    el.addEventListener('click', async (e) => {
      const id = e.target.dataset.id;
      const ch = channels.find(c => c.id === id);
      if (ch) {
        ch.muted = !ch.muted;
        await invoke('set_channel_mute', { id, muted: ch.muted });
        renderPage();
      }
    });
  });

  document.querySelectorAll('[data-action="solo"]').forEach(el => {
    el.addEventListener('click', async (e) => {
      const id = e.target.dataset.id;
      const ch = channels.find(c => c.id === id);
      if (ch) {
        ch.solo = !ch.solo;
        await invoke('set_channel_solo', { id, solo: ch.solo });
        renderPage();
      }
    });
  });

  // Mic processing toggles
  document.querySelectorAll('[data-action="toggle-effect"]').forEach(el => {
    el.addEventListener('click', async () => {
      const effect = el.dataset.effect;
      if (effect === 'eq') {
        micProcessing.eq.enabled = !micProcessing.eq.enabled;
      } else {
        micProcessing[effect].enabled = !micProcessing[effect].enabled;
      }
      await invoke('set_mic_processing', { processing: micProcessing });
      renderPage();
    });
  });

  // Mic param sliders
  const percentParams = new Set(['decay', 'mix', 'feedback']);
  document.querySelectorAll('[data-action="mic-param"]').forEach(el => {
    el.addEventListener('input', async (e) => {
      const { effect, param, unit } = e.target.dataset;
      let val = parseFloat(e.target.value);
      const storeVal = percentParams.has(param) ? val / 100 : val;
      if (effect === 'pre_gain') {
        micProcessing.pre_gain = storeVal;
      } else {
        if (!micProcessing[effect]) micProcessing[effect] = {};
        micProcessing[effect][param] = storeVal;
      }
      const display = document.getElementById(`pv-${effect}-${param}`);
      if (display) display.textContent = `${Math.round(val * 10) / 10} ${unit}`;
    });
    el.addEventListener('change', async () => {
      await invoke('set_mic_processing', { processing: micProcessing });
    });
  });

  // EQ band sliders
  document.querySelectorAll('[data-action="eq-band"]').forEach(el => {
    el.addEventListener('input', (e) => {
      const band = parseInt(e.target.dataset.band);
      const param = e.target.dataset.param;
      micProcessing.eq.bands[band][param] = parseFloat(e.target.value);
    });
    el.addEventListener('change', async () => {
      await invoke('set_mic_processing', { processing: micProcessing });
      renderPage();
    });
  });

  // App volume
  document.querySelectorAll('[data-action="app-volume"]').forEach(el => {
    el.addEventListener('input', async (e) => {
      const pid = parseInt(e.target.dataset.pid);
      const vol = parseInt(e.target.value);
      const label = document.getElementById(`app-vol-${pid}`);
      if (label) label.textContent = vol + '%';
      await invoke('set_app_volume', { pid, volume: vol / 100 });
    });
  });

  // Refresh sessions
  document.querySelectorAll('[data-action="refresh-sessions"]').forEach(el => {
    el.addEventListener('click', async () => {
      sessions = await invoke('get_audio_sessions');
      renderPage();
    });
  });

  // Refresh devices
  document.querySelectorAll('[data-action="refresh-devices"]').forEach(el => {
    el.addEventListener('click', async () => {
      devices = await invoke('get_devices');
      renderPage();
    });
  });

  // Simple controls
  document.querySelectorAll('[data-action="simple-pitch"]').forEach(el => {
    el.addEventListener('input', async () => {
      const val = parseInt(el.value);
      micProcessing.pitch = micProcessing.pitch || {};
      micProcessing.pitch.semitones = val;
      micProcessing.pitch.enabled = val !== 0;
      micProcessing.pitch.mix = 1.0;
      document.getElementById('simple-pitch-val').textContent = val + ' st';
      await invoke('set_mic_processing', { processing: micProcessing });
    });
  });
  document.querySelectorAll('[data-action="simple-bass"]').forEach(el => {
    el.addEventListener('input', async () => {
      const pct = parseInt(el.value);
      micProcessing.compressor = micProcessing.compressor || {};
      micProcessing.compressor.makeup_gain = Math.round(pct / 100 * 24);
      micProcessing.compressor.enabled = true;
      document.getElementById('simple-bass-val').textContent = pct + '%';
      await invoke('set_mic_processing', { processing: micProcessing });
    });
  });
  document.querySelectorAll('[data-action="simple-reverb"]').forEach(el => {
    el.addEventListener('input', async () => {
      const pct = parseInt(el.value);
      micProcessing.reverb = micProcessing.reverb || {};
      micProcessing.reverb.mix = pct / 100;
      micProcessing.reverb.decay = 0.5 + (pct / 100) * 0.45;
      micProcessing.reverb.enabled = pct > 0;
      document.getElementById('simple-reverb-val').textContent = pct + '%';
      await invoke('set_mic_processing', { processing: micProcessing });
    });
  });
  document.querySelectorAll('[data-action="simple-echo"]').forEach(el => {
    el.addEventListener('input', async () => {
      const pct = parseInt(el.value);
      micProcessing.echo = micProcessing.echo || {};
      micProcessing.echo.mix = pct / 100;
      micProcessing.echo.delay_ms = 200;
      micProcessing.echo.feedback = 0.3 + (pct / 100) * 0.3;
      micProcessing.echo.enabled = pct > 0;
      document.getElementById('simple-echo-val').textContent = pct + '%';
      await invoke('set_mic_processing', { processing: micProcessing });
    });
  });

  // Advanced toggle
  document.querySelectorAll('[data-action="toggle-advanced"]').forEach(el => {
    el.addEventListener('click', () => {
      const sec = document.getElementById('advanced-section');
      if (sec) sec.style.display = sec.style.display === 'none' ? 'block' : 'none';
    });
  });

  // Voice presets
  const voicePresets = {
    deep: {
      pre_gain: 3, monitor: true,
      pitch: { enabled: true, semitones: -8, mix: 1.0 },
      reverb: { enabled: true, decay: 0.3, mix: 0.15 },
      echo: { enabled: false, delay_ms: 0, feedback: 0, mix: 0 },
      compressor: { enabled: true, threshold: -20, ratio: 4, attack_ms: 10, release_ms: 100, knee: 6, makeup_gain: 6 },
      noise_gate: { enabled: true, threshold: -45, attack_ms: 1, release_ms: 50, hold_ms: 20 },
    },
    chipmunk: {
      pre_gain: 0, monitor: true,
      pitch: { enabled: true, semitones: 10, mix: 1.0 },
      reverb: { enabled: false, decay: 0.2, mix: 0 },
      echo: { enabled: false, delay_ms: 0, feedback: 0, mix: 0 },
      compressor: { enabled: true, threshold: -15, ratio: 3, attack_ms: 5, release_ms: 80, knee: 4, makeup_gain: 3 },
      noise_gate: { enabled: true, threshold: -45, attack_ms: 1, release_ms: 50, hold_ms: 20 },
    },
    robot: {
      pre_gain: 2, monitor: true,
      pitch: { enabled: true, semitones: -3, mix: 0.7 },
      reverb: { enabled: true, decay: 0.6, mix: 0.4 },
      echo: { enabled: true, delay_ms: 30, feedback: 0.5, mix: 0.5 },
      compressor: { enabled: true, threshold: -10, ratio: 20, attack_ms: 1, release_ms: 50, knee: 0, makeup_gain: 8 },
      noise_gate: { enabled: true, threshold: -40, attack_ms: 1, release_ms: 30, hold_ms: 10 },
    },
    radio: {
      pre_gain: 5, monitor: true,
      pitch: { enabled: false, semitones: 0, mix: 1.0 },
      reverb: { enabled: false, decay: 0.1, mix: 0 },
      echo: { enabled: false, delay_ms: 0, feedback: 0, mix: 0 },
      compressor: { enabled: true, threshold: -25, ratio: 8, attack_ms: 5, release_ms: 50, knee: 3, makeup_gain: 10 },
      noise_gate: { enabled: true, threshold: -40, attack_ms: 1, release_ms: 40, hold_ms: 15 },
    },
    cave: {
      pre_gain: 2, monitor: true,
      pitch: { enabled: true, semitones: -2, mix: 0.8 },
      reverb: { enabled: true, decay: 0.95, mix: 0.7 },
      echo: { enabled: true, delay_ms: 250, feedback: 0.6, mix: 0.5 },
      compressor: { enabled: true, threshold: -20, ratio: 3, attack_ms: 15, release_ms: 150, knee: 6, makeup_gain: 4 },
      noise_gate: { enabled: true, threshold: -50, attack_ms: 1, release_ms: 80, hold_ms: 30 },
    },
    telephone: {
      pre_gain: 4, monitor: true,
      pitch: { enabled: false, semitones: 0, mix: 1.0 },
      reverb: { enabled: false, decay: 0.1, mix: 0 },
      echo: { enabled: false, delay_ms: 0, feedback: 0, mix: 0 },
      compressor: { enabled: true, threshold: -15, ratio: 10, attack_ms: 3, release_ms: 40, knee: 0, makeup_gain: 12 },
      noise_gate: { enabled: true, threshold: -35, attack_ms: 1, release_ms: 30, hold_ms: 10 },
    },
    monster: {
      pre_gain: 5, monitor: true,
      pitch: { enabled: true, semitones: -12, mix: 1.0 },
      reverb: { enabled: true, decay: 0.7, mix: 0.4 },
      echo: { enabled: true, delay_ms: 80, feedback: 0.4, mix: 0.3 },
      compressor: { enabled: true, threshold: -20, ratio: 6, attack_ms: 8, release_ms: 80, knee: 4, makeup_gain: 8 },
      noise_gate: { enabled: true, threshold: -50, attack_ms: 1, release_ms: 60, hold_ms: 25 },
    },
    reset: {
      pre_gain: 0, monitor: true,
      pitch: { enabled: false, semitones: 0, mix: 1.0 },
      reverb: { enabled: false, decay: 0.3, mix: 0.3 },
      echo: { enabled: false, delay_ms: 200, feedback: 0.3, mix: 0.3 },
      compressor: { enabled: true, threshold: -18, ratio: 3, attack_ms: 10, release_ms: 100, knee: 6, makeup_gain: 4 },
      noise_gate: { enabled: true, threshold: -40, attack_ms: 1, release_ms: 50, hold_ms: 20 },
    },
  };

  document.querySelectorAll('[data-action="voice-preset"]').forEach(el => {
    el.addEventListener('click', async () => {
      const preset = voicePresets[el.dataset.preset];
      if (!preset) return;
      micProcessing.pre_gain = preset.pre_gain;
      micProcessing.monitor = preset.monitor;
      micProcessing.pitch = { ...micProcessing.pitch, ...preset.pitch };
      micProcessing.reverb = { ...micProcessing.reverb, ...preset.reverb };
      micProcessing.echo = { ...micProcessing.echo, ...preset.echo };
      micProcessing.compressor = { ...micProcessing.compressor, ...preset.compressor };
      micProcessing.noise_gate = { ...micProcessing.noise_gate, ...preset.noise_gate };
      await invoke('set_mic_processing', { processing: micProcessing });
      renderPage();
      showToast('Preset: ' + el.textContent.trim());
    });
  });

  // Device change → auto-restart pipeline
  document.querySelectorAll('[data-action="select-input-device"], [data-action="select-output-device"]').forEach(el => {
    el.addEventListener('change', async () => {
      if (pipelineRunning) {
        await invoke('stop_pipeline');
        const inputSel = document.querySelector('[data-action="select-input-device"]');
        const outputSel = document.querySelector('[data-action="select-output-device"]');
        const input_device = inputSel?.value || null;
        const output_device = outputSel?.value || null;
        try {
          await invoke('start_pipeline', { input_device, output_device });
        } catch (e) {
          pipelineRunning = false;
          renderPage();
          alert('Failed to restart: ' + e);
        }
      }
    });
  });

  // Monitor toggle
  document.querySelectorAll('[data-action="toggle-monitor"]').forEach(el => {
    el.addEventListener('click', async () => {
      micProcessing.monitor = !micProcessing.monitor;
      await invoke('set_mic_processing', { processing: micProcessing });
      renderPage();
    });
  });

  // Quick mic mute
  document.querySelectorAll('[data-action="quick-mic-mute"]').forEach(el => {
    el.addEventListener('click', async () => {
      micMuted = await invoke('toggle_mic_mute') || false;
      renderPage();
    });
  });

  // Pipeline toggle
  document.querySelectorAll('[data-action="toggle-pipeline"]').forEach(el => {
    el.addEventListener('click', async () => {
      if (pipelineRunning) {
        await invoke('stop_pipeline');
        pipelineRunning = false;
      } else {
        const inputSel = document.querySelector('[data-action="select-input-device"]');
        const outputSel = document.querySelector('[data-action="select-output-device"]');
        const input_device = inputSel?.value || null;
        const output_device = outputSel?.value || null;
        try {
          await invoke('start_pipeline', { input_device, output_device });
          pipelineRunning = true;
        } catch (e) {
          console.error('Pipeline start error:', e);
          alert('Failed to start: ' + e);
        }
      }
      renderPage();
    });
  });

  // Mic test toggle (same as pipeline but from mic test card)
  document.querySelectorAll('[data-action="toggle-mic-test"]').forEach(el => {
    el.addEventListener('click', async () => {
      if (pipelineRunning) {
        await invoke('stop_pipeline');
        pipelineRunning = false;
      } else {
        const inputSel = document.querySelector('[data-action="select-input-device"]');
        const outputSel = document.querySelector('[data-action="select-output-device"]');
        const input_device = inputSel?.value || null;
        const output_device = outputSel?.value || null;
        try {
          await invoke('start_pipeline', { input_device, output_device });
          pipelineRunning = true;
        } catch (e) {
          console.error('Mic test start error:', e);
          alert('Failed to start: ' + e);
        }
      }
      renderPage();
    });
  });

  // App route assignment
  document.querySelectorAll('[data-action="app-route"]').forEach(el => {
    el.addEventListener('change', (e) => {
      const pid = parseInt(e.target.dataset.pid);
      appRoutes[pid] = e.target.value;
      renderPage();
    });
  });

  // Load preset
  document.querySelectorAll('[data-action="load-preset"]').forEach(el => {
    el.addEventListener('click', () => {
      activePreset = el.dataset.id;
      renderPage();
    });
  });

  // Setting toggles
  document.querySelectorAll('[data-action="setting-toggle"]').forEach(el => {
    el.addEventListener('click', () => el.classList.toggle('on'));
  });

  // Save/Load settings
  document.querySelectorAll('[data-action="save-settings"]').forEach(el => {
    el.addEventListener('click', async () => {
      await invoke('save_settings');
      showToast('Settings saved');
    });
  });
  document.querySelectorAll('[data-action="load-settings"]').forEach(el => {
    el.addEventListener('click', async () => {
      await invoke('load_settings');
      await loadData();
      renderPage();
      showToast('Settings loaded');
    });
  });

  // Matrix dots
  document.querySelectorAll('.matrix-dot').forEach(el => {
    el.addEventListener('click', () => el.classList.toggle('connected'));
  });

  // Draw EQ canvas
  const eqCanvas = document.getElementById('eq-canvas');
  if (eqCanvas) drawEqCurve(eqCanvas);

  // Draw mic spectrum
  const specCanvas = document.getElementById('mic-spectrum');
  if (specCanvas) drawSpectrum(specCanvas);
}

// ─── VISUALIZATIONS ───
function drawEqCurve(canvas) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width = canvas.offsetWidth;
  const h = canvas.height = 200;
  const eq = micProcessing?.eq;
  if (!eq) return;

  ctx.fillStyle = '#111118';
  ctx.fillRect(0, 0, w, h);

  // Grid
  ctx.strokeStyle = '#1e1e2a';
  ctx.lineWidth = 1;
  for (let i = 0; i <= 10; i++) {
    const y = (i / 10) * h;
    ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(w, y); ctx.stroke();
  }
  const freqs = [20, 50, 100, 200, 500, 1000, 2000, 5000, 10000, 20000];
  ctx.fillStyle = '#55556a';
  ctx.font = '9px system-ui';
  freqs.forEach(f => {
    const x = freqToX(f, w);
    ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, h); ctx.stroke();
    ctx.fillText(f >= 1000 ? (f/1000)+'k' : f, x - 8, h - 4);
  });

  // Center line
  ctx.strokeStyle = '#2a2a38';
  ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(0, h/2); ctx.lineTo(w, h/2); ctx.stroke();

  // EQ curve
  ctx.beginPath();
  ctx.strokeStyle = '#9b6dff';
  ctx.lineWidth = 2;
  for (let px = 0; px < w; px++) {
    const freq = xToFreq(px, w);
    let gain = 0;
    eq.bands.forEach(band => {
      gain += bandResponse(freq, band.frequency, band.gain, band.q);
    });
    if (eq.high_pass > 20) {
      const ratio = freq / eq.high_pass;
      if (ratio < 1) gain -= 24 * (1 - ratio);
    }
    if (eq.low_pass < 20000) {
      const ratio = freq / eq.low_pass;
      if (ratio > 1) gain -= 24 * (ratio - 1);
    }
    gain = Math.max(-24, Math.min(24, gain));
    const y = h/2 - (gain / 24) * (h/2);
    px === 0 ? ctx.moveTo(px, y) : ctx.lineTo(px, y);
  }
  ctx.stroke();

  // Fill under curve
  ctx.lineTo(w, h/2);
  ctx.lineTo(0, h/2);
  ctx.closePath();
  ctx.fillStyle = 'rgba(155, 109, 255, 0.08)';
  ctx.fill();

  // Band dots
  eq.bands.forEach(band => {
    const x = freqToX(band.frequency, w);
    const y = h/2 - (band.gain / 24) * (h/2);
    ctx.beginPath();
    ctx.arc(x, y, 5, 0, Math.PI * 2);
    ctx.fillStyle = '#9b6dff';
    ctx.fill();
    ctx.strokeStyle = '#0d0d12';
    ctx.lineWidth = 2;
    ctx.stroke();
  });
}

function drawSpectrum(canvas) {
  const ctx = canvas.getContext('2d');
  const w = canvas.width = canvas.offsetWidth;
  const h = canvas.height = 60;

  ctx.fillStyle = '#111118';
  ctx.fillRect(0, 0, w, h);

  const bars = 64;
  const barW = w / bars - 1;
  const gradient = ctx.createLinearGradient(0, h, 0, 0);
  gradient.addColorStop(0, '#7c4dff');
  gradient.addColorStop(0.5, '#9b6dff');
  gradient.addColorStop(1, '#b088ff');
  ctx.fillStyle = gradient;

  for (let i = 0; i < bars; i++) {
    const barH = Math.random() * h * 0.6 + 2;
    ctx.fillRect(i * (barW + 1), h - barH, barW, barH);
  }
}

function freqToX(freq, w) { return (Math.log10(freq / 20) / Math.log10(1000)) * w; }
function xToFreq(x, w) { return 20 * Math.pow(1000, x / w); }
function bandResponse(freq, centerFreq, gain, q) {
  const ratio = freq / centerFreq;
  const logRatio = Math.log2(ratio);
  return gain * Math.exp(-0.5 * Math.pow(logRatio * q * 2, 2));
}

// ─── METER ANIMATION ───
function startMeters() {
  let statusPollCounter = 0;
  function animate() {
    channels.forEach(ch => {
      const l = document.getElementById(`meter-l-${ch.id}`);
      const r = document.getElementById(`meter-r-${ch.id}`);
      if (l && r && !ch.muted) {
        l.style.height = randomMeter() + '%';
        r.style.height = randomMeter() + '%';
      } else if (l && r) {
        l.style.height = '0%';
        r.style.height = '0%';
      }
    });

    // Poll pipeline levels ~10 times/sec
    statusPollCounter++;
    if (statusPollCounter % 6 === 0 && pipelineRunning) {
      invoke('get_pipeline_status').then(status => {
        if (status) {
          pipelineStatus = status;
          const inBar = document.getElementById('input-level-bar');
          const outBar = document.getElementById('output-level-bar');
          if (inBar) inBar.style.width = Math.min(100, status.input_level * 100) + '%';
          if (outBar) outBar.style.width = Math.min(100, status.output_level * 100) + '%';
          const testIn = document.getElementById('test-input-bar');
          const testOut = document.getElementById('test-output-bar');
          if (testIn) testIn.style.width = Math.min(100, status.input_level * 100) + '%';
          if (testOut) testOut.style.width = Math.min(100, status.output_level * 100) + '%';
        }
      });
    }

    meterAnimFrame = requestAnimationFrame(animate);
  }
  meterAnimFrame = requestAnimationFrame(animate);
}

function randomMeter() {
  return Math.random() * 50 + 10;
}

function escHtml(s) {
  const d = document.createElement('div');
  d.textContent = s;
  return d.innerHTML;
}
