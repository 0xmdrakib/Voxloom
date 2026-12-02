'use strict';

const menuButton = document.querySelector('.menu-toggle');
const navigation = document.querySelector('.site-nav');
const smallScreen = window.matchMedia('(max-width: 760px)');

function setMenu(open) {
  menuButton.setAttribute('aria-expanded', String(open));
  menuButton.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
  navigation.dataset.open = String(open);
}

menuButton.addEventListener('click', () => {
  setMenu(menuButton.getAttribute('aria-expanded') !== 'true');
});

navigation.addEventListener('click', event => {
  const link = event.target.closest('a[href^="#"]');
  if (!smallScreen.matches || !link) return;

  const destination = document.getElementById(link.hash.slice(1));
  setMenu(false);
  if (destination) {
    destination.tabIndex = -1;
    destination.focus({ preventScroll: true });
  }
});

document.addEventListener('keydown', event => {
  if (event.key !== 'Escape' || menuButton.getAttribute('aria-expanded') !== 'true') return;
  setMenu(false);
  menuButton.focus();
});

document.addEventListener('click', event => {
  if (!menuButton.contains(event.target) && !navigation.contains(event.target)) setMenu(false);
});

smallScreen.addEventListener('change', () => setMenu(false));
menuButton.hidden = false;
document.documentElement.classList.add('js-ready');

const audio = document.getElementById('voice-sample');
const player = document.querySelector('.audio-player');
const playButton = document.querySelector('.play-button');
const waveform = document.querySelector('.waveform');
const seek = document.querySelector('.audio-seek');
const elapsed = document.getElementById('audio-elapsed');
const total = document.getElementById('audio-duration');
const audioStatus = document.querySelector('.audio-status');

// Peak amplitudes measured across 56 equally spaced windows of sample.wav.
const amplitude = [
  31, 100, 76, 74, 34, 12, 7, 72, 53, 77, 97, 100, 63, 57,
  57, 66, 42, 59, 43, 61, 74, 68, 61, 38, 76, 61, 52, 65,
  35, 45, 27, 37, 52, 45, 12, 9, 87, 65, 100, 49, 75, 71,
  63, 39, 51, 79, 65, 55, 71, 38, 35, 46, 31, 35, 25, 5,
];
const bars = amplitude.map(peak => {
  const bar = document.createElement('span');
  bar.style.setProperty('--amplitude', peak);
  return bar;
});
waveform.append(...bars);

function formatTime(seconds) {
  const rounded = Math.round(seconds);
  const minutes = Math.floor(rounded / 60);
  return minutes + ':' + String(rounded % 60).padStart(2, '0');
}

function updatePlayback() {
  const playing = !audio.paused && !audio.ended;
  playButton.dataset.playing = String(playing);
  playButton.setAttribute('aria-label', playing ? 'Pause sample' : 'Play sample');
}

function updateTimeline() {
  if (!Number.isFinite(audio.duration) || audio.duration <= 0) return;

  const position = Math.min(audio.currentTime, audio.duration);
  seek.max = audio.duration;
  seek.value = position;
  seek.disabled = false;
  elapsed.textContent = formatTime(position);
  total.textContent = formatTime(audio.duration);
  seek.setAttribute('aria-valuetext', elapsed.textContent + ' of ' + total.textContent);

  const playedBars = Math.floor(position / audio.duration * bars.length);
  bars.forEach((bar, index) => bar.classList.toggle('played', index < playedBars));
}

function showAudioError(message) {
  audioStatus.textContent = message;
  audioStatus.hidden = false;
  updatePlayback();
}

playButton.addEventListener('click', async () => {
  if (!audio.paused && !audio.ended) {
    audio.pause();
    return;
  }

  try {
    if (audio.ended) audio.currentTime = 0;
    await audio.play();
    audioStatus.hidden = true;
  } catch {
    showAudioError('The audio sample could not play. Try reloading this page.');
  }
});

seek.addEventListener('input', () => {
  audio.currentTime = seek.valueAsNumber;
  updateTimeline();
});

for (const event of ['loadedmetadata', 'durationchange', 'timeupdate', 'pause', 'seeked', 'ended']) {
  audio.addEventListener(event, updateTimeline);
}
for (const event of ['play', 'pause', 'ended']) {
  audio.addEventListener(event, updatePlayback);
}
audio.addEventListener('error', () => showAudioError('The audio sample is unavailable right now.'));

async function loadSample() {
  // Use one small local Blob so seeking also works with static servers that do not support byte ranges.
  try {
    const response = await fetch(audio.src);
    if (!response.ok) return;

    audio.preload = 'metadata';
    audio.src = URL.createObjectURL(await response.blob());
    audio.controls = false;
    audio.hidden = true;
    player.hidden = false;
    updateTimeline();
  } catch {
    // Keep the native audio control available if loading the interactive player fails.
  }
}
loadSample();

async function loadRelease() {
  try {
    const response = await fetch('download.json', { cache: 'no-cache' });
    if (!response.ok) return;

    const config = await response.json();
    if (typeof config.url !== 'string' || !config.url.trim()) return;

    const url = new URL(config.url, location.href);
    if (url.protocol !== 'https:' || url.hostname !== 'github.com' ||
        !/^\/[\w.-]+\/[\w.-]+\/releases(?:\/|$)/.test(url.pathname)) return;

    document.getElementById('download-button').href = url.href;
    if (typeof config.caption === 'string' && config.caption.trim()) {
      document.getElementById('release-meta').textContent = config.caption;
    }
  } catch {
    // The GitHub Releases link in the HTML remains available without configuration.
  }
}
loadRelease();
