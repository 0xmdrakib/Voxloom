'use strict';
const icons = {
  wave:'<path d="M3 9v6m4-9v12m5-16v20m5-16v12m4-9v6"/>', layers:'<path d="m12 3 9 5-9 5-9-5 9-5Zm-9 9 9 5 9-5M3 16l9 5 9-5"/>', folder:'<path d="M3 6h7l2 2h9v12H3z"/>', shield:'<path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/>', text:'<path d="M4 6h16M4 12h16M4 18h10"/>', sliders:'<path d="M4 6h16M4 12h16M4 18h16M8 3v6m8 0v6m-5 0v6"/>', upload:'<path d="M12 16V4m-5 5 5-5 5 5M4 16v4h16v-4"/>', download:'<path d="M12 4v12m-5-5 5 5 5-5M4 16v4h16v-4"/>', spark:'<path d="M12 2c0 7 3 10 10 10-7 0-10 3-10 10 0-7-3-10-10-10 7 0 10-3 10-10Z"/>', headphones:'<path d="M3 14v-2a9 9 0 0 1 18 0v2M3 14h4v6H3zm14 0h4v6h-4z"/>', search:'<circle cx="10" cy="10" r="6"/><path d="m15 15 5 5"/>', play:'<path d="m8 4 12 8-12 8z"/>'
};
icons.trash = '<path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5m4-5v5"/>';
const icon = (name) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name]}</svg>`;
document.querySelectorAll('[data-icon]').forEach(el => { el.innerHTML = icon(el.dataset.icon); });
const $ = id => document.getElementById(id);
const headers = {'X-Voxloom-Token': window.voxloomToken || 'preview'};
let models = [], profiles = [], activeFilter = 'all', page = 'studio';
let outputAudio, recordingAudio, deleteAction;
let generating = false, savingProfile = false;
let modelRequest = 0, recordingRequest = 0, playbackRequest = 0;
let modelMarkup = '';
const pendingModels = new Set(), pendingRecordings = new Set();

async function request(url, options = {}) {
  const response = await fetch(url, {cache: 'no-store', ...options, headers: {...headers, ...options.headers}});
  if (!response.ok) {
    const data = await response.json().catch(() => ({}));
    throw new Error(typeof data.detail === 'string' ? data.detail : 'Voxloom could not complete this request.');
  }
  return response;
}
function showMessage(el, text, error = false) { el.textContent = text; el.classList.toggle('error', error); }
function escaped(text) { const element = document.createElement('span'); element.textContent = text; return element.innerHTML.replaceAll('"', '&quot;'); }
const bytes = amount => amount >= 1e9 ? `${(amount / 1e9).toFixed(2)} GB` : amount >= 1e6 ? `${(amount / 1e6).toFixed(1)} MB` : `${Math.ceil(amount / 1e3)} KB`;

function confirmDeletion(title, detail, label, action) {
  $('delete-title').textContent = title;
  $('delete-detail').textContent = detail;
  $('confirm-delete').textContent = label;
  showMessage($('delete-status'), '');
  deleteAction = action;
  $('delete-dialog').showModal();
}
$('cancel-delete').addEventListener('click', () => $('delete-dialog').close());
$('delete-dialog').addEventListener('cancel', event => {
  if ($('confirm-delete').disabled) event.preventDefault();
});
$('confirm-delete').addEventListener('click', async () => {
  const confirm = $('confirm-delete'), cancel = $('cancel-delete');
  confirm.disabled = cancel.disabled = true;
  showMessage($('delete-status'), 'Removing files…');
  try {
    const focusTarget = await deleteAction();
    $('delete-dialog').close();
    focusTarget?.focus();
  } catch (error) {
    showMessage($('delete-status'), error.message, true);
  } finally {
    confirm.disabled = cancel.disabled = false;
    if ($('delete-dialog').open) confirm.focus();
  }
});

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
  const requestId = ++modelRequest;
  try {
    const items = await (await request('/api/models')).json();
    if (requestId !== modelRequest) return;
    models = items;
    const select = $('model');
    const available = models.filter(item => item.installed);
    $('model-hint').hidden = available.length > 0;
    $('guide-title').textContent = available.length ? 'Add a voice model' : 'Get your first model';
    const previous = select.value || localStorage.getItem('voxloom-model');
    const signature = available.map(item => item.id).join(',');
    if (select.dataset.models !== signature) {
      select.replaceChildren(...available.map(item => new Option(item.name, item.id)));
      if (!available.length) select.add(new Option('Download a model first', ''));
      select.value = available.some(item => item.id === previous) ? previous : available[0]?.id || '';
      select.dataset.models = signature;
    }
    updateGenerateButton();
    if (page === 'models') renderModels();
  } catch (error) {
    if (requestId === modelRequest) showMessage($('model-status'), `Model library unavailable. ${error.message}`, true);
  }
}
$('model').addEventListener('change', () => localStorage.setItem('voxloom-model', $('model').value));

function renderModels() {
  const search = $('search').value.trim().toLowerCase();
  const filtered = models.filter(item => (activeFilter === 'all' || item.category === activeFilter || (activeFilter === 'installed' && item.installed)) && `${item.name} ${item.repo} ${item.category}`.toLowerCase().includes(search));
  const library = $('model-cards');
  let markup = filtered.map(item => {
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
        <button class="primary" data-model-action="${escaped(item.id)}" ${downloading || pendingModels.has(item.id) ? 'disabled' : ''}>${icon(item.installed ? 'wave' : 'download')} ${action}</button>
        ${item.has_files && !downloading ? `<button class="secondary danger" data-remove-model="${escaped(item.id)}" aria-label="Remove ${escaped(item.name)}" ${item.download_busy ? 'disabled title="Wait for the current download to finish"' : ''}>${icon('trash')} Remove</button>` : ''}
        <a target="_blank" rel="noreferrer" href="https://huggingface.co/${escaped(item.repo)}">Model card</a>
      </div>
    </article>`;
  }).join('');
  if (!filtered.length && models.length) markup = '<p class="hint">No models match this filter.</p>';
  if (markup === modelMarkup) return;
  const {modelAction, removeModel} = document.activeElement.dataset;
  library.innerHTML = modelMarkup = markup;
  if (modelAction) library.querySelector(`[data-model-action="${CSS.escape(modelAction)}"]`)?.focus();
  if (removeModel) library.querySelector(`[data-remove-model="${CSS.escape(removeModel)}"]`)?.focus();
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
  const button = event.target.closest('[data-model-action], [data-remove-model]');
  if (!button) return;
  const item = models.find(model => model.id === (button.dataset.modelAction || button.dataset.removeModel));
  if (!item) return;
  if (button.dataset.removeModel) {
    confirmDeletion('Remove model files?', `${item.name} will be removed from this PC. You can download it again from Model Library.`, 'Remove model', async () => {
      try {
        await request(`/api/models/${item.id}`, {method: 'DELETE'});
        showMessage($('model-status'), `${item.name} was removed.`);
      } finally { await refreshModels(); }
      return $('model-cards').querySelector(`[data-model-action="${CSS.escape(item.id)}"]`) || $('search');
    });
    return;
  }
  if (item.installed) { $('model').value = item.id; localStorage.setItem('voxloom-model', item.id); navigate('studio'); return; }
  if (pendingModels.has(item.id)) return;
  pendingModels.add(item.id);
  renderModels();
  try {
    await request(`/api/models/${item.id}/download`, {method:'POST'});
    showMessage($('model-status'), '');
  } catch (error) { showMessage($('model-status'), error.message, true); }
  finally { pendingModels.delete(item.id); await refreshModels(); renderModels(); }
});

function count() { $('count').textContent = `${$('script').value.length.toLocaleString('en-US')} / 3,000`; }
$('script').addEventListener('input', count);
$('example').addEventListener('click', () => {
  $('script').value = 'Hello! Today I have something new to share. I hope it gives you a simple idea to try in your own work.'; count(); $('script').focus();
});
function updateGenerateButton() {
  $('generate-button').disabled = generating || $('voice-profile').disabled || !$('model').value;
}

function describeProfile() {
  const profile = profiles.find(item => item.id === $('voice-profile').value);
  $('profile-detail').hidden = !profile;
  $('profile-duration').textContent = profile ? `${profile.seconds} s · Saved on this PC` : '';
  localStorage.setItem('voxloom-profile', profile?.id || '');
}

function renderProfiles(selected) {
  const select = $('voice-profile');
  select.replaceChildren(new Option('Built-in voice', ''), ...profiles.map(item => new Option(item.name, item.id)));
  select.value = profiles.some(item => item.id === selected) ? selected : '';
  describeProfile();
}

async function loadProfiles() {
  try {
    profiles = await (await request('/api/voice-profiles')).json();
    renderProfiles(localStorage.getItem('voxloom-profile'));
  } catch (error) { showMessage($('profile-status'), error.message, true); }
  finally {
    $('reference').disabled = $('voice-profile').disabled = false;
    updateGenerateButton();
  }
}
$('voice-profile').addEventListener('change', () => {
  describeProfile();
  showMessage($('profile-status'), '');
});
$('reference').addEventListener('change', async () => {
  const input = $('reference');
  const file = input.files[0];
  if (!file || savingProfile) return;
  input.value = '';
  savingProfile = input.disabled = $('voice-profile').disabled = $('delete-profile').disabled = true;
  updateGenerateButton();
  showMessage($('profile-status'), 'Saving voice profile…');
  try {
    const form = new FormData();
    form.append('reference', file);
    const profile = await (await request('/api/voice-profiles', {method: 'POST', body: form})).json();
    profiles = [...profiles.filter(item => item.id !== profile.id), profile].sort((a, b) => a.name.localeCompare(b.name));
    renderProfiles(profile.id);
    showMessage($('profile-status'), 'Voice profile saved and selected.');
  } catch (error) { showMessage($('profile-status'), error.message, true); }
  finally {
    savingProfile = input.disabled = $('voice-profile').disabled = $('delete-profile').disabled = false;
    updateGenerateButton();
  }
});
$('delete-profile').addEventListener('click', () => {
  const profile = profiles.find(item => item.id === $('voice-profile').value);
  if (!profile) return;
  confirmDeletion('Delete voice profile?', `The uploaded audio for “${profile.name}” will be deleted from Voxloom.`, 'Delete profile', async () => {
    await request(`/api/voice-profiles/${profile.id}`, {method: 'DELETE'});
    profiles = profiles.filter(item => item.id !== profile.id);
    renderProfiles('');
    showMessage($('profile-status'), 'Voice profile deleted. Built-in voice selected.');
    return $('voice-profile');
  });
});

async function fetchAudio(name) {
  const data = await (await request(`/api/recordings/${encodeURIComponent(name)}`)).blob();
  return URL.createObjectURL(data);
}

function releaseAudio(player, audio) {
  if (!audio) return;
  player.pause();
  player.removeAttribute('src');
  player.load();
  URL.revokeObjectURL(audio.url);
}

$('generate-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (generating || $('voice-profile').disabled) return;
  const button = $('generate-button');
  const form = new FormData(event.currentTarget);
  if (!$('model').value) { showMessage($('generation-status'), 'Download a model from the Model Library first.', true); return; }
  generating = true;
  updateGenerateButton();
  const original = button.innerHTML;
  button.textContent = 'Generating…';
  showMessage($('generation-status'), 'Generating locally. Longer scripts take more time.');
  try {
    const result = await (await request('/api/generate', {method:'POST', body:form})).json();
    const url = await fetchAudio(result.name);
    releaseAudio($('audio'), outputAudio);
    outputAudio = {name: result.name, url};
    $('audio').src = url;
    $('save-audio').href = url;
    $('save-audio').download = result.name;
    $('player').hidden = false;
    showMessage($('generation-status'), `${result.seconds} seconds · Saved to recordings`);
  } catch (error) { showMessage($('generation-status'), error.message, true); }
  finally {
    generating = false;
    updateGenerateButton();
    button.innerHTML = original;
    if (page === 'recordings') loadRecordings();
  }
});

async function loadRecordings() {
  const requestId = ++recordingRequest;
  const list = $('recording-list');
  try {
    const items = await (await request('/api/recordings')).json();
    if (requestId !== recordingRequest) return;
    list.innerHTML = items.map(item => `<div class="recording-row" data-name="${escaped(item.name)}">
      <i>${icon('wave')}</i><div class="recording-info"><strong>${escaped(item.name)}</strong><small>${new Date(item.timestamp * 1000).toLocaleString()} · ${bytes(item.size)}</small></div>
      <div class="recording-actions">
        <button class="secondary" data-mode="play" aria-label="Play ${escaped(item.name)}">${icon('play')} Play</button>
        <button class="secondary" data-mode="save" aria-label="Download ${escaped(item.name)}">${icon('download')} WAV</button>
        <button class="secondary danger" data-mode="delete" aria-label="Delete ${escaped(item.name)}">${icon('trash')} Delete</button>
      </div>
    </div>`).join('') || '<p class="empty-recordings">No recordings yet. Generate audio in Studio to add one.</p>';
  } catch (error) {
    if (requestId === recordingRequest) showMessage($('recording-status'), error.message, true);
  }
}

function removeRecording(name) {
  confirmDeletion('Delete recording?', `${name} will be deleted from Voxloom’s recordings on this PC.`, 'Delete recording', async () => {
    await request(`/api/recordings/${encodeURIComponent(name)}`, {method: 'DELETE'});
    if (recordingAudio?.name === name) {
      releaseAudio($('recording-player'), recordingAudio);
      recordingAudio = undefined;
      $('recording-player').hidden = true;
    }
    if (outputAudio?.name === name) {
      releaseAudio($('audio'), outputAudio);
      outputAudio = undefined;
      $('save-audio').removeAttribute('href');
      $('player').hidden = true;
      if (!generating) showMessage($('generation-status'), 'Recording deleted.');
    }
    showMessage($('recording-status'), 'Recording deleted.');
    if (page === 'recordings') {
      await loadRecordings();
      return $('recording-list').querySelector('button') || document.querySelector('[data-page="recordings"]');
    }
    return $('generate-button');
  });
}
$('delete-output').addEventListener('click', () => { if (outputAudio) removeRecording(outputAudio.name); });
$('recording-list').addEventListener('click', async event => {
  const button = event.target.closest('[data-mode]');
  if (!button) return;
  const row = button.closest('[data-name]'), name = row.dataset.name;
  if (pendingRecordings.has(name)) return;
  if (button.dataset.mode === 'delete') { removeRecording(name); return; }
  const saving = button.dataset.mode === 'save';
  const playbackId = saving ? null : ++playbackRequest;
  pendingRecordings.add(name);
  row.querySelectorAll('button').forEach(item => { item.disabled = true; });
  showMessage($('recording-status'), '');
  try {
    const url = await fetchAudio(name);
    if (saving) {
      const link = document.createElement('a'); link.href = url; link.download = name; link.click();
      setTimeout(() => URL.revokeObjectURL(url), 1500);
    } else if (playbackId === playbackRequest) {
      const player = $('recording-player');
      releaseAudio(player, recordingAudio);
      recordingAudio = {name, url};
      player.src = url;
      player.hidden = false;
      await player.play();
    } else URL.revokeObjectURL(url);
  } catch (error) { showMessage($('recording-status'), error.message, true); }
  finally {
    pendingRecordings.delete(name);
    row.querySelectorAll('button').forEach(item => { item.disabled = false; });
  }
});

refreshModels();
loadProfiles();
setInterval(() => { if (page === 'models' || models.some(model => model.state === 'downloading')) refreshModels(); }, 2300);
