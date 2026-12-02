'use strict';
const icons = {
  wave:'<path d="M3 9v6m4-9v12m5-16v20m5-16v12m4-9v6"/>', layers:'<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>', folder:'<path d="M3 6h7l2 2h9v12H3z"/>', shield:'<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/>', text:'<path d="M4 6h16M4 12h16M4 18h10"/>', sliders:'<path d="M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-5 0v6"/>', upload:'<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>', download:'<path d="M12 4v12m-5-5 5 5 5-5M4 16v4h16v-4"/>', spark:'<path d="M12 2c0 7 3 10 10 10-7 0-10 3-10 10 0-7-3-10-10-10 7 0 10-3 10-10Z"/>', headphones:'<path d="M3 14v-2a9 9 0 0 1 18 0v2M3 14h4v6H3zm14 0h4v6h-4z"/>', search:'<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>', play:'<path d="m8 4 12 8-12 8z"/>'
};
const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); });
const $ = id => document.getElementById(id);
const headers = {'X-Voxloom-Token': window.voxloomToken || 'preview'};
let models = [], activeFilter = 'all', page = 'studio', audioURL, recordingURL;
let generating = false;

async function request(url, options = {}) {
  const response = await fetch(url, {...options, headers: {...headers, ...options.headers}});
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(typeof data.detail === 'string' ? data.detail : 'Voxloom could not complete this request.');
  }
  return response;
}
function showMessage(el, text, error = false) { el.textContent = text; el.classList.toggle('error', error); }
function escaped(text) { const element = document.createElement('span'); element.textContent = text; return element.innerHTML.replaceAll('"', '&quot;'); }
const bytes = amount => amount >= 1e9 ? `${(amount / 1e9).toFixed(2)} GB` : `${(amount / 1e6).toFixed(1)} MB`;

function navigate(next) {
  page = next;
  document.querySelectorAll('.page').forEach(section => { section.hidden = section.id !== `page-${next}`; });
  document.querySelectorAll('.nav').forEach(button => {
    const selected = button.dataset.page === next;
    button.classList.toggle('selected', selected);
    if (selected) button.setAttribute('aria-current', 'page'); else button.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
  if (next === 'recordings') loadRecordings();
  if (next === 'models') { renderModels(); refreshModels(); }
}
document.querySelectorAll('[data-page],[data-go]').forEach(button => button.addEventListener('click', () => navigate(button.dataset.page || button.dataset.go)));

async function refreshModels() {
  try {
    models = await (await request('/api/models')).json();
    const select = $('model');
    const available = models.filter(item => item.installed);
    $('model-hint').hidden = available.length > 0;
    $('generate-button').disabled = generating || available.length === 0;
    $('guide-title').textContent = available.length ? 'Add a voice model' : 'Get your first model';
    const previous = select.value || localStorage.getItem('voxloom-model');
    const signature = available.map(item => item.id).join(',');
    if (select.dataset.models !== signature) {
      select.replaceChildren(...available.map(item => new Option(item.name, item.id)));
      if (!available.length) select.add(new Option('Download a model first', ''));
      select.value = available.some(item => item.id === previous) ? previous : available[0]?.id || '';
      select.dataset.models = signature;
    }
    if (page === 'models') renderModels();
  } catch (error) { showMessage($('model-status'), `Model library unavailable. ${error.message}`, true); }
}
$('model').addEventListener('change', () => localStorage.setItem('voxloom-model', $('model').value));

function renderModels() {
  const search = $('search').value.trim().toLowerCase();
  const filtered = models.filter(item => (activeFilter === 'all' || item.category === activeFilter || (activeFilter === 'installed' && item.installed)) && `${item.name} ${item.repo} ${item.category}`.toLowerCase().includes(search));
  const library = $('model-cards');
  const focused = document.activeElement?.dataset.modelAction;
  library.innerHTML = filtered.map(item => {
    const downloading = item.state === 'downloading';
    const percent = Math.floor(100 * item.received / item.total);
    const status = item.installed ? 'Installed' : downloading ? `${percent}% transferred` : 'English';
    const action = item.installed ? 'Use model' : downloading ? 'Downloading…' : item.error ? 'Retry download' : 'Download model';
    return `<article class="model-card" data-tier="${escaped(item.id)}">
      <div class="model-top"><span class="icon-box">${icon(item.id === 'turbo' ? 'spark' : 'wave')}</span><span class="badge">${escaped(item.category)} · ${status}</span></div>
      <h2>${escaped(item.name)}</h2>
      <p class="recommendation">${escaped(item.recommendation)}</p>
      <p class="model-description">${escaped(item.description)}</p>
      <p class="model-size">${bytes(item.total)} of model files · CPU</p>
      ${downloading ? `<progress value="${percent}" max="100" aria-label="Download progress"></progress>` : ''}
      ${item.error ? `<p class="error">${escaped(item.error)}</p>` : ''}
      <div class="model-actions">
        <button class="primary" data-model-action="${escaped(item.id)}" ${downloading ? 'disabled' : ''}>${icon(item.installed ? 'wave' : 'download')} ${action}</button>
        <a target="_blank" rel="noreferrer" href="https://huggingface.co/${escaped(item.repo)}">Model card</a>
      </div>
    </article>`;
  }).join('');
  if (!filtered.length && models.length) library.innerHTML = '<p class="hint">No models match this filter.</p>';
  if (focused) library.querySelector(`[data-model-action="${CSS.escape(focused)}"]`)?.focus();
}
$('search').addEventListener('input', renderModels);
$('filters').addEventListener('click', event => {
  const button = event.target.closest('[data-filter]');
  if (!button) return;
  activeFilter = button.dataset.filter;
  $('filters').querySelectorAll('button').forEach(chip => {
    chip.classList.toggle('active', chip === button); chip.setAttribute('aria-pressed', String(chip === button));
  });
  renderModels();
});
$('model-cards').addEventListener('click', async event => {
  const button = event.target.closest('[data-model-action]');
  if (!button) return;
  const item = models.find(model => model.id === button.dataset.modelAction);
  if (item.installed) { $('model').value = item.id; localStorage.setItem('voxloom-model', item.id); navigate('studio'); return; }
  button.disabled = true;
  try {
    await request(`/api/models/${item.id}/download`, {method:'POST'});
    showMessage($('model-status'), '');
    await refreshModels();
  } catch (error) { showMessage($('model-status'), error.message, true); button.disabled = false; }
});

function count() { $('count').textContent = `${$('script').value.length.toLocaleString('en-US')} / 3,000`; }
$('script').addEventListener('input', count);
$('example').addEventListener('click', () => {
  $('script').value = 'Hello! Today I have something new to share. I hope it gives you a simple idea to try in your own work.'; count(); $('script').focus();
});
function describeReference() {
  const file = $('reference').files[0];
  $('reference-name').textContent = file ? file.name : 'Choose an audio file';
  $('clear-reference').hidden = !file;
}
$('reference').addEventListener('change', describeReference);
$('clear-reference').addEventListener('click', () => { $('reference').value = ''; describeReference(); });

async function fetchAudio(name) {
  const data = await (await request(`/api/recordings/${encodeURIComponent(name)}`)).blob();
  return URL.createObjectURL(data);
}
$('generate-form').addEventListener('submit', async event => {
  event.preventDefault();
  const button = $('generate-button');
  const form = new FormData(event.currentTarget);
  if (!$('model').value) { showMessage($('generation-status'), 'Download a model from the Model Library first.', true); return; }
  if (!$('reference').files.length) form.delete('reference');
  generating = true;
  button.disabled = true;
  const original = button.innerHTML;
  button.textContent = 'Generating…';
  showMessage($('generation-status'), 'Generating locally. Longer scripts take more time.');
  try {
    const result = await (await request('/api/generate', {method:'POST', body:form})).json();
    const url = await fetchAudio(result.name);
    if (audioURL) URL.revokeObjectURL(audioURL);
    audioURL = url;
    $('audio').src = url;
    $('save-audio').href = url;
    $('save-audio').download = result.name;
    $('player').hidden = false;
    showMessage($('generation-status'), `${result.seconds} seconds · Saved to recordings`);
  } catch (error) { showMessage($('generation-status'), error.message, true); }
  finally {
    generating = false;
    button.disabled = !$('model').value;
    button.innerHTML = original;
  }
});

async function loadRecordings() {
  const list = $('recording-list');
  try {
    const items = await (await request('/api/recordings')).json();
    list.innerHTML = items.map(item => `<div class="recording-row"><i>${icon('wave')}</i><div>${escaped(item.name)}<small>${new Date(item.timestamp * 1000).toLocaleString()} · ${bytes(item.size)}</small></div><button class="secondary" data-recording="${escaped(item.name)}" data-mode="play">${icon('play')} Play</button><button class="secondary" data-recording="${escaped(item.name)}" data-mode="save">${icon('download')} WAV</button></div>`).join('');
  } catch (error) { showMessage(list, error.message, true); }
}
$('recording-list').addEventListener('click', async event => {
  const button = event.target.closest('[data-recording]');
  if (!button) return;
  button.disabled = true;
  try {
    const url = await fetchAudio(button.dataset.recording);
    if (button.dataset.mode === 'save') {
      const link = document.createElement('a'); link.href = url; link.download = button.dataset.recording; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } else {
      if (recordingURL) URL.revokeObjectURL(recordingURL);
      recordingURL = url;
      const player = $('recording-player'); player.src = url; player.hidden = false; await player.play();
    }
  } catch (error) { button.title = error.message; button.textContent = 'Try again'; }
  finally { button.disabled = false; }
});

refreshModels();
setInterval(() => { if (page === 'models' || models.some(model => model.state === 'downloading')) refreshModels(); }, 2300);
