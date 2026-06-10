const HAVE_METADATA = 1;
const WORD_LOOKAHEAD_SECONDS = 0.05;
const MEDIA_READY_TIMEOUT_MS = 2500;
const CLIP_END_GRACE_SECONDS = 0.25;
const CLIP_STALL_GRACE_SECONDS = 5;
const UI_TIMEOUT_MS = 2500;

const state = {
  playlist: [],
  index: 0,
  token: 0,
  words: [],
  wordIndex: 0,
  duration: 0,
  clipDeadline: 0,
  raf: null,
  hideUiTimer: null,
  prepared: null,
};

// Two players so the next clip preloads while the current one plays.
const audioPool = [new Audio(), new Audio()];
for (const audio of audioPool) audio.preload = "auto";
let currentAudio = audioPool[0];

const els = {
  theater: document.getElementById("theater"),
  theaterText: document.getElementById("theaterText"),
  startOverlay: document.getElementById("startOverlay"),
};

function shuffle(items) {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [items[i], items[j]] = [items[j], items[i]];
  }
  return items;
}

function waitForMediaReady(audio) {
  if (audio.readyState >= HAVE_METADATA) return Promise.resolve();
  return new Promise((resolve) => {
    const done = () => {
      window.clearTimeout(timeout);
      audio.removeEventListener("loadedmetadata", done);
      audio.removeEventListener("canplay", done);
      audio.removeEventListener("error", done);
      resolve();
    };
    const timeout = window.setTimeout(done, MEDIA_READY_TIMEOUT_MS);
    audio.addEventListener("loadedmetadata", done, { once: true });
    audio.addEventListener("canplay", done, { once: true });
    audio.addEventListener("error", done, { once: true });
  });
}

async function prepareClip(index, audio) {
  const clip = state.playlist[index % state.playlist.length];
  audio.src = `audio/${clip.id}.mp3`;
  audio.load();
  await waitForMediaReady(audio);
  try {
    audio.currentTime = 0;
  } catch {
    // If seeking fails, the clip plays from wherever the element left off.
  }
  return { clip, audio };
}

async function playClipIndex(index) {
  const token = state.token;
  index %= state.playlist.length;
  state.index = index;

  let prep = null;
  if (state.prepared?.index === index) {
    prep = await state.prepared.promise;
  }
  state.prepared = null;
  if (token !== state.token) return;
  if (!prep) {
    prep = await prepareClip(index, audioPool[index % 2]);
    if (token !== state.token) return;
  }

  currentAudio = prep.audio;
  state.words = prep.clip.words;
  state.wordIndex = 0;
  state.duration = prep.clip.duration;
  state.clipDeadline = performance.now() + (prep.clip.duration + CLIP_STALL_GRACE_SECONDS) * 1000;
  if (currentAudio.currentTime > 0.05) {
    try {
      currentAudio.currentTime = 0;
    } catch {
      // Ignore; the stall deadline below still advances the playlist.
    }
  }
  try {
    await currentAudio.play();
  } catch {
    // Playback can be interrupted; the stall deadline still advances the playlist.
  }
  if (token !== state.token) return;
  cancelAnimationFrame(state.raf);
  state.raf = requestAnimationFrame(tick);

  const nextIndex = (index + 1) % state.playlist.length;
  if (nextIndex !== index) {
    state.prepared = {
      index: nextIndex,
      promise: prepareClip(nextIndex, audioPool[nextIndex % 2]).catch(() => null),
    };
  }
}

function tick() {
  const time = currentAudio.currentTime;
  while (state.wordIndex < state.words.length && state.words[state.wordIndex][0] <= time + WORD_LOOKAHEAD_SECONDS) {
    appendWord(state.words[state.wordIndex][1]);
    state.wordIndex += 1;
  }

  const done =
    currentAudio.ended ||
    currentAudio.error ||
    time >= state.duration + CLIP_END_GRACE_SECONDS ||
    performance.now() >= state.clipDeadline;
  if (done) {
    finishClip();
    return;
  }
  state.raf = requestAnimationFrame(tick);
}

function appendWord(text) {
  const span = document.createElement("span");
  span.className = "theater-word";
  span.textContent = text;
  els.theaterText.appendChild(span);
  els.theaterText.appendChild(document.createTextNode(" "));
}

function finishClip() {
  currentAudio.pause();
  cancelAnimationFrame(state.raf);
  els.theaterText.innerHTML = "";
  void playClipIndex((state.index + 1) % state.playlist.length);
}

function showUi() {
  els.theater.classList.add("show-ui");
  window.clearTimeout(state.hideUiTimer);
  state.hideUiTimer = window.setTimeout(() => {
    els.theater.classList.remove("show-ui");
  }, UI_TIMEOUT_MS);
}

function start() {
  els.startOverlay.hidden = true;
  state.token += 1;
  void playClipIndex(state.index);
}

async function init() {
  const response = await fetch("clips.json");
  if (!response.ok) throw new Error(`clips.json ${response.status}`);
  const data = await response.json();
  state.playlist = shuffle((data.clips || []).filter((clip) => clip.words?.length));
  if (!state.playlist.length) throw new Error("no clips");

  // Autoplay with sound is usually blocked; probe once and fall back to a tap.
  const probe = audioPool[0];
  probe.src = `audio/${state.playlist[0].id}.mp3`;
  probe.load();
  try {
    await probe.play();
    probe.pause();
    probe.currentTime = 0;
    start();
  } catch {
    els.startOverlay.hidden = false;
  }
}

els.startOverlay.addEventListener("click", start);
els.theater.addEventListener("mousemove", showUi);

init().catch((error) => {
  els.theaterText.textContent = error.message;
});
