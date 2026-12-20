// ================= Yardımcılar =================
// URL sadece ?v=VIDEO_ID taşır. Eski linklerde t/c varsa onları da okur,
// yoksa başlık/kanal yerel kayıttan (sıra, listeler, önbellek) bulunur.
function getParams() {
  const p = new URLSearchParams(window.location.search);
  const id = p.get("v") || "";
  let title = p.get("t") || "";
  let channel = p.get("c") || "";
  if (!title) {
    const meta = findSongMeta(id);
    if (meta) { title = meta.title; channel = meta.channel; }
  }
  return { id, title, channel, needsMeta: !title };
}

// Adres çubuğunu temizle: player.html?v=ID
function cleanUrl(id) {
  try {
    const url = new URL(window.location.href);
    url.search = "";
    if (id) url.searchParams.set("v", id);
    window.history.replaceState({}, "", url);
  } catch { /* sessiz geç */ }
}

function formatTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return `${m}:${s.toString().padStart(2, "0")}`;
}

// Şarkı sözü aramaları için başlığı temizle (parantez, "official video" vb.)
function stripNoise(str) {
  return (str || "")
    .replace(/\(.*?\)/g, "")
    .replace(/\[.*?\]/g, "")
    .replace(/official.*video/gi, "")
    .replace(/official.*audio/gi, "")
    .replace(/lyrics?/gi, "")
    .replace(/\bhd\b|\b4k\b/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}

// YouTube başlıkları genelde "Sanatçı - Şarkı Adı" kalıbındadır.
// Bunu ayrıştırıp lyrics API'lerine doğru artist/title çiftini vermek
// için birkaç arama adayı üretir (en olası olandan en genele doğru).
function buildLyricsQueryCandidates(videoTitle, channelName) {
  const cleanTitle = stripNoise(videoTitle);
  const cleanChannel = stripNoise(channelName).replace(/\s*-\s*Topic$/i, "").trim();
  const candidates = [];
  const seen = new Set();

  const addCandidate = (artist, title) => {
    artist = (artist || "").trim();
    title = (title || "").trim();
    if (!artist || !title) return;
    const key = `${artist.toLowerCase()}|${title.toLowerCase()}`;
    if (seen.has(key)) return;
    seen.add(key);
    candidates.push({ artist, title });
  };

  // "Artist - Title" veya "Artist – Title" ayır (ilk tire noktasından böl)
  const dashMatch = cleanTitle.match(/^(.+?)\s*[-–—]\s*(.+)$/);
  if (dashMatch) {
    const [, left, right] = dashMatch;
    // En olası: tiredeki sağ taraf = şarkı adı, sol taraf = sanatçı
    addCandidate(left, right);
    // Kanal adı daha güvenilir olabilir, sağ tarafı onunla da dene
    addCandidate(cleanChannel, right);
  }

  // Tire yoksa veya yukarıdakiler tutmazsa: kanal = sanatçı, tüm temiz
  // başlık = şarkı adı
  addCandidate(cleanChannel, cleanTitle);

  return candidates;
}

// ================= DOM =================
const stage = document.getElementById("stage");
const coverImg = document.getElementById("coverImg");
const trackTitle = document.getElementById("trackTitle");
const trackChannel = document.getElementById("trackChannel");
const playerStatus = document.getElementById("playerStatus");
const seekBar = document.getElementById("seekBar");
const curTimeEl = document.getElementById("curTime");
const durTimeEl = document.getElementById("durTime");
const lyricsStatus = document.getElementById("lyricsStatus");
const lyricsContent = document.getElementById("lyricsContent");
const lyricsContainerOuter = document.getElementById("lyricsContainerOuter");
const backLink = document.getElementById("backLink");

const queueToggleBtn = document.getElementById("queueToggleBtn");
const queuePanel = document.getElementById("queuePanel");
const queueList = document.getElementById("queueList");
const queueCloseBtn = document.getElementById("queueCloseBtn");
const queueCurrentSong = document.getElementById("queueCurrentSong");
const recentHistoryList = document.getElementById("recentHistoryList");
const queueTabBtn = document.getElementById("queueTabBtn");
const recentTabBtn = document.getElementById("recentTabBtn");
const queuePane = document.getElementById("queuePane");
const recentPane = document.getElementById("recentPane");

const shuffleBtn = document.getElementById("shuffleBtn");
const backBtn = document.getElementById("backBtn");
const playBtn = document.getElementById("playBtn");
const fwdBtn = document.getElementById("fwdBtn");
const repeatBtn = document.getElementById("repeatBtn");
const muteBtn = document.getElementById("muteBtn");
const volumeSlider = document.getElementById("volumeSlider");

// ================= Durum =================
let current = getParams();
let queue = getQueue();
let ytPlayer = null;
let isPlaying = false;
let isSeeking = false;
let shuffleOn = false;
let repeatOn = false;
let progressInterval = null;
let lastVolume = 100;
let syncedLyrics = null; // [{time, text}, ...] ya da null (senkron yoksa)
let lyricsLoadId = 0;    // şarkı hızlı değişirse eski isteğin sonucunu çöpe atmak için
let lyricsSourceName = "";
let lyricsRenderer = null; // LyricsRenderer (senkron sözler için)

// ================= İlerleme dolgusu + SoundCloud dalga çubuğu =================
const progressArea = document.querySelector(".progress-area");
const waveBars = document.getElementById("waveBars");

function setProgressFill(cur, dur) {
  const pct = dur > 0 ? Math.min(100, Math.max(0, (cur / dur) * 100)) : 0;
  progressArea.style.setProperty("--p", pct.toFixed(2) + "%");
}

// Video kimliğinden tohumlanan sahte dalga formu (her şarkıda aynı, şarkılar arasında farklı)
function buildWave(seedStr) {
  let h = 2166136261;
  for (let i = 0; i < seedStr.length; i++) { h ^= seedStr.charCodeAt(i); h = Math.imul(h, 16777619); }
  const rand = () => { h += 0x6D2B79F5; let t = h; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const N = 125;
  let prev = 0.5;
  let rects = "";
  for (let i = 0; i < N; i++) {
    const v = 0.55 * rand() + 0.45 * prev;
    prev = v;
    const hgt = 14 + v * 56;                // üst bölüm (0-70)
    const x = i * 8;
    rects += `<rect x="${x}" y="${(70 - hgt).toFixed(1)}" width="5" height="${hgt.toFixed(1)}" rx="1.5"/>`;
    rects += `<rect x="${x}" y="72" width="5" height="${(hgt * 0.4).toFixed(1)}" rx="1.5" fill-opacity="0.45"/>`; // yansıma
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 100" preserveAspectRatio="none">${rects}</svg>`;
  const url = `url("data:image/svg+xml,${encodeURIComponent(svg)}")`;
  waveBars.style.webkitMaskImage = url;
  waveBars.style.maskImage = url;
}

// Seçili stil oynatıcı düzenini de belirler (CSS: body[data-layout=...])
function applyLayout() {
  document.body.dataset.layout = resolvePlayerLayout();
}
applyLayout();

// Başlık hiçbir yerden bulunamadıysa YouTube oynatıcısının kendi video bilgisini kullan
let awaitingPlayerMeta = false;
function tryMetaFromPlayer() {
  if (!awaitingPlayerMeta || !ytPlayer || !ytPlayer.getVideoData) return;
  let d = null;
  try { d = ytPlayer.getVideoData(); } catch { /* henüz hazır değil */ }
  if (!d || !d.title) return;
  awaitingPlayerMeta = false;
  current = { id: current.id, title: d.title, channel: d.author || "" };
  applyMoodQueue();
  applyTrackMeta(current);
  renderQueuePanel();
  loadLyrics(current);
}

// ================= Kapak / Başlık =================
function applyTrackMeta(track) {
  buildWave(track.id || "x");
  const cover = `https://i.ytimg.com/vi/${track.id}/hqdefault.jpg`;
  coverImg.src = cover;
  trackTitle.textContent = track.title;
  trackChannel.textContent = track.channel || "";
  document.title = `${track.title} — Çınla`;
}

// ================= YouTube Player =================
function initPlayer() {
  if (!current.id) {
    trackTitle.textContent = "Şarkı bulunamadı";
    playerStatus.textContent = "Geçersiz bağlantı — lütfen listeye dönüp tekrar dene.";
    return;
  }
  if (!isApprovedMusicVideo(current.id)) {
    trackTitle.textContent = "Müzik dışı video engellendi";
    playerStatus.textContent = "Çınla yalnızca müzik kategorisindeki YouTube videolarını oynatır. Listeye dönüp müzik seç.";
    return;
  }

  applyTrackMeta(current);
  playerStatus.textContent = "Yükleniyor...";

  createYtPlayer("ytPlayerHost", current.id, {
    onReady: (e) => {
      ytPlayer = e.target;
      const savedVolume = Number(localStorage.getItem("cinla_volume"));
      const vol = savedVolume >= 0 && savedVolume <= 100 ? savedVolume : 100;
      ytPlayer.setVolume(vol);
      volumeSlider.value = vol;
      lastVolume = vol || 100;
      ytPlayer.playVideo();
      playerStatus.textContent = "";
      const dur0 = ytPlayer.getDuration() || 0;
      if (dur0 > 0) {
        seekBar.max = String(dur0);
        durTimeEl.textContent = formatTime(dur0);
      }
      progressInterval = setInterval(updateProgress, 250);
    },
    onStateChange: (e) => {
      if (e.data === YT.PlayerState.PLAYING) {
        isPlaying = true;
        rememberCurrentTrack();
        if (lyricsRenderer) lyricsRenderer.setPaused(false);
        setPlayIcon(true);
        stage.classList.add("is-playing");
        
        // Şarkı çalmaya başladığında adblock uyarısını gizle
        const adblockHint = document.getElementById("adblockHint");
        if (adblockHint) {
          adblockHint.style.display = "none";
        }
      } else if (e.data === YT.PlayerState.PAUSED) {
        isPlaying = false;
        if (lyricsRenderer) lyricsRenderer.setPaused(true);
        setPlayIcon(false);
        stage.classList.remove("is-playing");
      } else if (e.data === YT.PlayerState.ENDED) {
        isPlaying = false;
        handleTrackEnded();
      }
    },
    onError: () => {
      playerStatus.textContent = "Bu video oynatılamıyor, sıradaki şarkıya geçiliyor...";
      setTimeout(() => playNext(), 1500);
    },
  });
}

function updateProgress() {
  if (!ytPlayer || !ytPlayer.getCurrentTime) return;
  if (awaitingPlayerMeta) tryMetaFromPlayer();
  if (isSeeking) return;
  const dur = ytPlayer.getDuration() || 0;
  const cur = ytPlayer.getCurrentTime() || 0;
  if (dur > 0) {
    seekBar.max = String(dur);
    durTimeEl.textContent = formatTime(dur);
  }
  seekBar.value = String(cur);
  curTimeEl.textContent = formatTime(cur);
  setProgressFill(cur, dur);
  updateActiveLyricLine(cur);

  // Mini oynatıcı ile devam edebilmek için ilerlemeyi kaydet
  writeNowPlaying({
    id: current.id,
    title: current.title,
    channel: current.channel,
    progress: cur,
    isPlaying,
    volume: ytPlayer.getVolume ? ytPlayer.getVolume() : 100,
    updatedAt: Date.now(),
  });
}

function setPlayIcon(playing) {
  playBtn.innerHTML = playing
    ? `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>`
    : `<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>`;
}

// ================= Sıradaki / Önceki =================
function findQueueIndex() {
  return queue.findIndex(s => s.id === current.id);
}

// Ruh hali radyosu: çalan şarkının türü biliniyorsa sıra aynı türden şarkılarla kurulur.
// Çalma listesi ve karışık radyo gibi "olduğu gibi çal" denen sıralara dokunulmaz.
let moodGenre = "";
function applyMoodQueue() {
  let keep = false;
  try { keep = localStorage.getItem("cinla_queue_keep") === "1"; } catch { /* sessiz geç */ }
  if (keep) return;
  const g = getSongGenre(current);
  if (!g || g === moodGenre) return;
  const mq = buildMoodQueue(current, g);
  if (mq.length > 1) { queue = mq; moodGenre = g; }
}

function goToTrack(song) {
  if (!isApprovedMusicVideo(song.id)) {
    playerStatus.textContent = "Müzik kategorisinde olmadığı için bu video atlandı.";
    return;
  }
  if (progressInterval) {
    clearInterval(progressInterval);
    progressInterval = null;
  }
  current = { id: song.id, title: song.title, channel: song.channel || "", genre: song.genre || "" };
  cleanUrl(current.id);
  applyMoodQueue();

  applyTrackMeta(current);
  loadLyrics(current);
  renderQueuePanel();

  seekBar.value = "0";
  seekBar.max = "100";
  setProgressFill(0, 0);
  curTimeEl.textContent = "0:00";
  durTimeEl.textContent = "0:00";

  if (ytPlayer && ytPlayer.loadVideoById) {
    ytPlayer.loadVideoById(current.id);
    if (!progressInterval) progressInterval = setInterval(updateProgress, 250);
  } else {
    initPlayer();
  }
}

function playNext() {
  if (!queue.length) return;
  // Radyo sırası bitince aynı türden yeniden karıştırıp devam et
  if (moodGenre && !shuffleOn && findQueueIndex() === queue.length - 1) {
    const refill = buildMoodQueue(current, moodGenre);
    if (refill.length > 1) queue = refill;
  }
  const next = getNextTrack();
  if (next) goToTrack(next);
}

function getNextTrack() {
  if (!queue.length) return null;
  const idx = findQueueIndex();
  if (shuffleOn) {
    const choices = queue.filter(song => song.id !== current.id);
    return choices[Math.floor(Math.random() * choices.length)] || queue[0];
  }
  return queue[idx === -1 ? 0 : (idx + 1) % queue.length];
}

function playPrev() {
  if (!queue.length) return;
  const idx = findQueueIndex();
  let prevIdx;
  if (shuffleOn) {
    prevIdx = Math.floor(Math.random() * queue.length);
  } else {
    prevIdx = idx <= 0 ? queue.length - 1 : idx - 1;
  }
  goToTrack(queue[prevIdx]);
}

function handleTrackEnded() {
  if (repeatOn) {
    ytPlayer.seekTo(0, true);
    ytPlayer.playVideo();
    return;
  }
  if (queue.length > 1) {
    playNext();
  } else {
    clearNowPlaying();
  }
}

// ================= Çalma Sırası Paneli =================
function queueTrackRow(song, active = false) {
  const row = document.createElement("div");
  row.className = "queue-item" + (active ? " active" : "");
  row.innerHTML = `
    <img src="https://i.ytimg.com/vi/${encodeURIComponent(song.id)}/default.jpg" alt="">
    <div class="queue-item-info">
      <p class="queue-item-title">${escapeHtml(song.title || "Bilinmeyen Şarkı")}</p>
      <p class="queue-item-channel">${escapeHtml(song.channel || "")}</p>
    </div>${active ? '<span class="queue-now-badge">Çalıyor</span>' : ""}`;
  row.addEventListener("click", () => {
    if (song.id !== current.id && isApprovedMusicVideo(song.id)) goToTrack(song);
  });
  return row;
}

function getRecentHistory() {
  try { return JSON.parse(localStorage.getItem("cinla_recent_history") || "[]").filter(item => item && item.id && isApprovedMusicVideo(item.id)); }
  catch { return []; }
}

function rememberCurrentTrack() {
  if (!current.id || !isApprovedMusicVideo(current.id)) return;
  const list = getRecentHistory().filter(item => item.id !== current.id);
  list.unshift({ id: current.id, title: current.title, channel: current.channel || "", playedAt: Date.now() });
  try { localStorage.setItem("cinla_recent_history", JSON.stringify(list.slice(0, 40))); } catch { /* yerel depolama kapalı */ }
  renderRecentHistory();
}

function renderRecentHistory() {
  if (!recentHistoryList) return;
  const recent = getRecentHistory();
  recentHistoryList.replaceChildren();
  if (!recent.length) {
    recentHistoryList.innerHTML = '<div class="queue-empty">Çaldığın şarkılar burada görünecek.</div>';
    return;
  }
  recent.forEach(song => recentHistoryList.appendChild(queueTrackRow(song, false)));
}

function renderQueuePanel() {
  if (queueCurrentSong) {
    queueCurrentSong.replaceChildren();
    if (current.id && isApprovedMusicVideo(current.id)) queueCurrentSong.appendChild(queueTrackRow(current, true));
    else queueCurrentSong.innerHTML = '<div class="queue-empty">Henüz şarkı seçilmedi.</div>';
  }
  const nextTitle = document.querySelector(".queue-next-title");
  if (nextTitle) nextTitle.textContent = moodGenre ? `Sonraki · ${GENRE_MOODS[moodGenre]} radyosu` : "Sonraki";
  const nextSong = getNextTrack();
  const upcoming = queue.filter(song => song.id !== current.id);
  if (shuffleOn && nextSong) upcoming.sort((a, b) => a.id === nextSong.id ? -1 : b.id === nextSong.id ? 1 : 0);
  queueList.replaceChildren();
  if (!upcoming.length) queueList.innerHTML = '<div class="queue-empty">Sırada başka şarkı yok.</div>';
  else upcoming.forEach(song => queueList.appendChild(queueTrackRow(song)));
  renderRecentHistory();
}

function showQueueTab(tab) {
  const recent = tab === "recent";
  queuePane.hidden = recent;
  recentPane.hidden = !recent;
  queueTabBtn.classList.toggle("active", !recent);
  recentTabBtn.classList.toggle("active", recent);
  queueTabBtn.setAttribute("aria-selected", String(!recent));
  recentTabBtn.setAttribute("aria-selected", String(recent));
}

function openQueuePanel() {
  queuePanel.classList.add("open");
  queueToggleBtn.setAttribute("aria-expanded", "true");
}
function closeQueuePanel() {
  queuePanel.classList.remove("open");
  queueToggleBtn.setAttribute("aria-expanded", "false");
}

// ================= Şarkı Sözleri =================
// Sağlayıcılar lyrics-providers.js'te, görünümler lyrics-styles.js'te.

function getRenderer() {
  if (!lyricsRenderer) {
    lyricsRenderer = new LyricsRenderer(lyricsContent, {
      style: getLyricsStyle(),
      onSeek: (t) => {
        if (!ytPlayer || !ytPlayer.seekTo) return;
        ytPlayer.seekTo(Math.max(0, t), true);
        // Çubuk ve süre de hemen güncellensin
        seekBar.value = String(t);
        curTimeEl.textContent = formatTime(t);
        setProgressFill(t, Number(seekBar.max) || 0);
      },
    });
  }
  return lyricsRenderer;
}

function setLyricsSourceLabel(name, plain) {
  lyricsSourceName = name || "";
  const info = document.getElementById("lyricsSourceInfo");
  if (!info) return;
  info.textContent = name ? `Kaynak: ${name}${plain ? " (senkronsuz)" : ""}` : "";
}

function setLyricsStatus(text) {
  lyricsStatus.textContent = text || "";
  lyricsStatus.classList.toggle("hidden", !text);
}

function resetLyricsView() {
  syncedLyrics = null;
  miniLineIdx = -2;
  if (typeof miniLine !== "undefined" && miniLine) miniLine.textContent = "";
  if (lyricsRenderer) { lyricsRenderer.destroy(); lyricsRenderer = null; }
  lyricsContent.innerHTML = "";
  lyricsContainerOuter.classList.remove("lyrics-plain-mode", "lyrics-synced-mode", "lyrics-list-mode");
  setLyricsSourceLabel("");
  lyricsMode = "loading";
  plainLyricsText = "";
  aiPhase = "idle";
  aiMessage = "";
  updateAiUi();
}

function renderSyncedLyrics(lines, sourceName) {
  syncedLyrics = lines;
  setLyricsStatus("");
  lyricsContainerOuter.classList.remove("lyrics-plain-mode");
  lyricsContainerOuter.classList.add("lyrics-synced-mode");
  const style = getLyricsStyle();
  lyricsContainerOuter.classList.toggle("lyrics-list-mode", style !== "classic");
  if (lyricsRenderer) lyricsRenderer.destroy();
  lyricsRenderer = null; // temiz kurulum
  lyricsContent.innerHTML = "";
  const r = getRenderer();
  r.setStyle(style);
  r.setLines(lines);
  r.setPaused(!isPlaying);
  if (ytPlayer && ytPlayer.getCurrentTime) r.update(ytPlayer.getCurrentTime() || 0);
  setLyricsSourceLabel(sourceName, false);
  lyricsMode = "synced";
  updateAiUi();
}

function renderPlainLyrics(text, sourceName) {
  syncedLyrics = null;
  if (lyricsRenderer) { lyricsRenderer.destroy(); lyricsRenderer = null; }
  setLyricsStatus("");
  lyricsContainerOuter.classList.remove("lyrics-synced-mode", "lyrics-list-mode");
  lyricsContainerOuter.classList.add("lyrics-plain-mode");
  lyricsContent.innerHTML = text
    .split("\n")
    .map(line => `<p>${escapeHtml(line) || "&nbsp;"}</p>`)
    .join("");
  setLyricsSourceLabel(sourceName, true);
  lyricsMode = "plain";
  plainLyricsText = text;
  updateAiUi();
}

function updateActiveLyricLine(currentTime) {
  if (!syncedLyrics || !lyricsRenderer) return;
  lyricsRenderer.update(currentTime);
  updateMiniLine();
}

// ================= Telefon: söz görünümü =================
// <=900px'te sözler kapağın altında tek satır (mini satır) olarak görünür;
// satıra ya da "Sözler" düğmesine dokununca tam ekran söz görünümü açılır.
const miniLine = document.getElementById("miniLine");
const lyricsToggleBtn = document.getElementById("lyricsToggleBtn");
let miniLineIdx = -2;

function updateMiniLine() {
  if (!miniLine || !syncedLyrics || !lyricsRenderer) return;
  const idx = lyricsRenderer.index;
  if (idx === miniLineIdx) return;
  miniLineIdx = idx;
  const text = idx >= 0 ? ((syncedLyrics[idx].text || "").trim() || "♪") : "";
  miniLine.textContent = text;
  miniLine.classList.remove("ml-in");
  void miniLine.offsetWidth;
  miniLine.classList.add("ml-in");
}

function setMobileLyricsOpen(open) {
  document.body.classList.toggle("lyrics-open", open);
  if (lyricsToggleBtn) {
    lyricsToggleBtn.setAttribute("aria-pressed", open ? "true" : "false");
    const label = lyricsToggleBtn.querySelector("span");
    if (label) label.textContent = open ? "Kapak" : "Sözler";
  }
  try { localStorage.setItem("cinla_mobile_lyrics", open ? "1" : "0"); } catch { /* sessiz geç */ }
  // Görünür olunca satır konumunu yeniden ölç
  if (open && lyricsRenderer) requestAnimationFrame(() => lyricsRenderer._recenter(true));
}

// ================= Yapay zekâ ile söz (Karadeo) =================
// Sağlayıcıların hiçbiri senkron söz bulamadığında (ya da sadece düz söz bulunduğunda) elle başlatılır.
// Kredi harcadığı için ASLA otomatik çalışmaz; her seferinde onay ister. Sonuç kalıcı saklanır.
const aiBox = document.getElementById("aiBox");
const aiTitle = document.getElementById("aiTitle");
const aiText = document.getElementById("aiText");
const aiKeyRow = document.getElementById("aiKeyRow");
const aiKeyInput = document.getElementById("aiKeyInput");
const aiKeySaveBtn = document.getElementById("aiKeySaveBtn");
const aiKeyLink = document.getElementById("aiKeyLink");
const aiGoBtn = document.getElementById("aiGoBtn");
const aiBackBtn = document.getElementById("aiBackBtn");
const aiCloseBtn = document.getElementById("aiCloseBtn");
const aiMenuBtn = document.getElementById("aiMenuBtn");

let lyricsMode = "loading";   // loading | none | plain | synced
let plainLyricsText = "";
let aiPhase = "idle";         // idle | confirm
let aiMessage = "";           // son hata (Türkçe)
let aiErrorCode = "";
let aiOpenFor = null;         // menüden açıldığı video
let aiDismissedFor = null;    // "×" ile gizlendiği video
const aiInFlight = new Set(); // şu an Karadeo'da işlenen video id'leri

function markNoLyrics() {
  lyricsMode = "none";
  setLyricsStatus("Bu şarkı için söz bulunamadı.");
  updateAiUi();
}

function aiCostText() {
  const d = currentDuration();
  return d > 0 ? `≈ ${Math.ceil(d / 60)} kredi (1 kredi = 1 dakika)` : "1 dakika = 1 kredi";
}

function updateAiUi() {
  if (!aiBox) return;
  const id = current && current.id;
  const running = aiInFlight.has(id);
  const eligible = lyricsMode === "none" || lyricsMode === "plain";
  const hasKey = !!getKaradeoKey();

  // Stil menüsündeki giriş
  aiMenuBtn.classList.toggle("hidden", !(eligible || running));
  aiMenuBtn.disabled = running;
  aiMenuBtn.textContent = running ? "Yapay zekâ çalışıyor..."
    : lyricsMode === "plain" ? "Yapay zekâ ile senkronla" : "Yapay zekâ ile söz oluştur";

  // Kutu: söz yokken hep önerilir; düz söz varken sadece anahtar kayıtlıysa ya da menüden açıldıysa
  const visible = running || (eligible && aiDismissedFor !== id &&
    (lyricsMode === "none" || hasKey || aiOpenFor === id));
  aiBox.classList.toggle("hidden", !visible);
  aiBox.classList.toggle("is-running", running);
  if (!visible) return;

  const align = lyricsMode === "plain";
  aiText.classList.remove("is-error");
  aiKeyRow.classList.add("hidden");
  aiKeyLink.classList.add("hidden");
  aiBackBtn.classList.add("hidden");
  aiGoBtn.classList.remove("hidden");
  aiGoBtn.disabled = false;

  if (running) {
    aiTitle.textContent = "Yapay zekâ çalışıyor";
    aiText.textContent = "Şarkı indirilip işleniyor, 1-2 dakika sürebilir. Başka şarkıya geçebilirsin, sonuç saklanır.";
    aiGoBtn.classList.add("hidden");
    return;
  }
  if (aiMessage) {
    aiTitle.textContent = "Olmadı";
    aiText.textContent = aiMessage;
    aiText.classList.add("is-error");
    if (aiErrorCode === "auth" || !hasKey) { aiKeyRow.classList.remove("hidden"); aiKeyLink.classList.remove("hidden"); }
    aiGoBtn.textContent = "Tekrar dene";
    aiGoBtn.classList.toggle("hidden", !hasKey);
    return;
  }
  if (!hasKey) {
    aiTitle.textContent = align ? "Sözleri yapay zekâyla senkronla" : "Yapay zekâ ile söz oluştur";
    aiText.textContent = "Bu özellik Karadeo API anahtarı ister. Ücretsiz planda ayda 10 dakikalık kredi var.";
    aiKeyRow.classList.remove("hidden");
    aiKeyLink.classList.remove("hidden");
    aiGoBtn.classList.add("hidden");
    return;
  }
  if (aiPhase === "confirm") {
    aiTitle.textContent = "Başlatılsın mı?";
    aiText.textContent = `${aiCostText()} harcanır. Başarısız olursa kredi düşmez.`;
    aiGoBtn.textContent = "Onayla ve başlat";
    aiBackBtn.classList.remove("hidden");
    return;
  }
  if (align) {
    aiTitle.textContent = "Sözler var, zamanlaması yok";
    aiText.textContent = `Yapay zekâ şarkıyı dinleyip mevcut sözü sesle hizalar. En güvenilir yöntem. ${aiCostText()}.`;
    aiGoBtn.textContent = "Yapay zekâ ile senkronla";
  } else {
    aiTitle.textContent = "Söz bulunamadı";
    aiText.textContent = `Yapay zekâ şarkıyı dinleyip sözleri çıkarabilir. Müzikli kayıtlarda hata yapabilir. ${aiCostText()}.`;
    aiGoBtn.textContent = "Yapay zekâ ile söz oluştur";
  }
}

async function runAiLyrics() {
  const id = current.id;
  if (!id || aiInFlight.has(id)) return;
  const align = lyricsMode === "plain";
  const plain = align ? plainLyricsText : "";
  aiInFlight.add(id);
  aiPhase = "idle";
  aiMessage = "";
  aiErrorCode = "";
  updateAiUi();
  try {
    const r = await fetchFromKaradeo(id, plain);
    const source = align ? "Karadeo hizalama (yapay zekâ)" : "Karadeo (yapay zekâ)";
    // Kredi harcandı: şarkıdan ayrılmış olsak bile sonuç saklanır
    if (r.synced) {
      setCachedLyrics(id, { synced: r.synced, source, ai: true });
      if (current.id === id) renderSyncedLyrics(r.synced, source);
    } else if (r.plain) {
      setCachedLyrics(id, { plain: r.plain, source, ai: true });
      if (current.id === id) renderPlainLyrics(r.plain, source);
    }
  } catch (e) {
    if (current.id === id) {
      aiMessage = (e && e.userMessage) || "Beklenmeyen bir hata oldu.";
      aiErrorCode = (e && e.code) || "";
    }
  } finally {
    aiInFlight.delete(id);
    updateAiUi();
  }
}

aiGoBtn.addEventListener("click", () => {
  if (aiPhase === "confirm" && !aiMessage) { runAiLyrics(); return; }
  aiMessage = "";
  aiPhase = "confirm";
  updateAiUi();
});
aiBackBtn.addEventListener("click", () => { aiPhase = "idle"; updateAiUi(); });
aiCloseBtn.addEventListener("click", () => { aiDismissedFor = current.id; updateAiUi(); });
aiKeySaveBtn.addEventListener("click", () => {
  const v = aiKeyInput.value.trim();
  if (!v) return;
  setKaradeoKey(v);
  aiKeyInput.value = "";
  aiMessage = "";
  aiErrorCode = "";
  aiPhase = "idle";
  updateAiUi();
});
aiKeyInput.addEventListener("keydown", (e) => { if (e.key === "Enter") aiKeySaveBtn.click(); });
aiMenuBtn.addEventListener("click", () => {
  setLyricsMenuOpen(false);
  aiOpenFor = current.id;
  aiDismissedFor = null;
  aiPhase = "idle";
  // Telefonda kutu sadece tam ekran sözler açıkken görünür
  if (window.matchMedia("(max-width: 900px)").matches) setMobileLyricsOpen(true);
  updateAiUi();
});

// Sağlayıcılar Ayarlar'daki sıraya göre sırayla denenir (açık olanlar). İlk senkron sonuç kazanır.
// Hiçbiri senkron bulamazsa ilk bulunan düz metin, o da yoksa lyrics.ovh denenir.
const PROVIDER_NAMES = Object.fromEntries(LYRICS_PROVIDER_META.map(p => [p.id, p.name]));

function currentDuration() {
  return ytPlayer && ytPlayer.getDuration ? (ytPlayer.getDuration() || 0) : 0;
}

// Her sağlayıcı { synced, plain } döner. Adaylar (sanatçı/şarkı tahminleri) en olasıdan genele sıralı.
async function runLyricsProvider(id, candidates, track) {
  const empty = { synced: null, plain: null };
  const dur = currentDuration();

  if (id === "lrclib") {
    let plain = null;
    for (const { artist, title } of candidates) {
      const r = await fetchLrclib(artist, title);
      if (r.synced) return r;
      if (r.plain && !plain) plain = r.plain;
    }
    return { synced: null, plain };
  }

  if (id === "unison") {
    const first = candidates[0];
    return fetchFromUnison(track.id, first.artist, first.title, dur);
  }

  // Diğerleri: ilk 3 adayı sırayla dene
  for (const { artist, title } of candidates.slice(0, 3)) {
    let r = empty;
    if (id === "binilyrics") r = await fetchFromBiniLyrics(artist, title, dur);
    else if (id === "betterlyrics") r = await fetchFromBetterLyricsApi(artist, title, dur);
    else if (id === "musixmatch") {
      const synced = await fetchFromMusixmatch(artist, title, dur);
      r = { synced, plain: null };
    }
    if (r.synced) return r;
  }
  return empty;
}

async function loadLyrics(track) {
  const myId = ++lyricsLoadId;
  const stale = () => myId !== lyricsLoadId;

  resetLyricsView();

  // 1) Önbellek: daha önce bulunmuş sözler anında açılır, sağlayıcılara istek gitmez
  const cached = getCachedLyrics(track.id);
  if (cached && !cached.none) {
    if (cached.synced) { renderSyncedLyrics(cached.synced, cached.source || "Önbellek"); return; }
    if (cached.plain) { renderPlainLyrics(cached.plain, cached.source || "Önbellek"); return; }
  }

  const candidates = buildLyricsQueryCandidates(track.title, track.channel);
  if (!candidates.length) {
    markNoLyrics();
    return;
  }

  let firstPlain = null; // { text, source }
  for (const id of getEnabledLyricsProviders()) {
    setLyricsStatus(`${PROVIDER_NAMES[id] || id} aranıyor...`);
    try {
      const r = await runLyricsProvider(id, candidates, track);
      const name = PROVIDER_NAMES[id] || id;
      // Sonuç bu şarkıya aitse, ekran başka şarkıya geçmiş olsa bile saklanır
      if (r.synced) setCachedLyrics(track.id, { synced: r.synced, source: name });
      if (stale()) return;
      if (r.synced) { renderSyncedLyrics(r.synced, name); return; }
      if (r.plain && !firstPlain) firstPlain = { text: r.plain, source: name };
    } catch { /* sessiz geç */ }
  }

  // Senkron yok: düz metin
  if (firstPlain) {
    setCachedLyrics(track.id, { plain: firstPlain.text, source: firstPlain.source });
    renderPlainLyrics(firstPlain.text, firstPlain.source);
    return;
  }
  setLyricsStatus("Sözler aranıyor...");
  for (const { artist, title } of candidates) {
    try {
      const lyrics = await fetchFromLyricsOvh(artist, title);
      if (stale()) return;
      if (lyrics) {
        setCachedLyrics(track.id, { plain: lyrics, source: "lyrics.ovh" });
        renderPlainLyrics(lyrics, "lyrics.ovh");
        return;
      }
    } catch { /* sessiz geç */ }
  }

  if (!stale()) markNoLyrics();
}

// ================= Söz stili menüsü =================
const lyricsStyleBtn = document.getElementById("lyricsStyleBtn");
const lyricsStyleMenu = document.getElementById("lyricsStyleMenu");
const lyricsStyleOptions = document.getElementById("lyricsStyleOptions");

function applyLyricsStyle(id) {
  setLyricsStyle(id);
  applyLayout();
  renderLyricsStyleMenu();
  // Senkron söz varsa yeni stille baştan çiz (aynı sözler, aynı an)
  if (syncedLyrics) renderSyncedLyrics(syncedLyrics, lyricsSourceName);
}

function renderLyricsStyleMenu() {
  const active = getLyricsStyle();
  lyricsStyleOptions.innerHTML = "";
  LYRICS_STYLES.forEach(st => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "lsm-opt" + (st.id === active ? " selected" : "");
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", st.id === active ? "true" : "false");
    b.innerHTML = `<span>${escapeHtml(st.name)}<small>${escapeHtml(st.desc)}</small></span><span class="lsm-check">✓</span>`;
    b.addEventListener("click", () => applyLyricsStyle(st.id));
    lyricsStyleOptions.appendChild(b);
  });
}

function renderLayoutMenu() {
  const active = getPlayerLayout();
  const box = document.getElementById("layoutOptions");
  box.innerHTML = "";
  PLAYER_LAYOUTS.forEach(l => {
    const b = document.createElement("button");
    b.type = "button";
    b.className = "lsm-chip" + (l.id === active ? " selected" : "");
    b.title = l.desc;
    b.setAttribute("role", "menuitemradio");
    b.setAttribute("aria-checked", l.id === active ? "true" : "false");
    b.textContent = l.name;
    b.addEventListener("click", () => {
      setPlayerLayout(l.id);
      applyLayout();
      renderLayoutMenu();
    });
    box.appendChild(b);
  });
}

function setLyricsMenuOpen(open) {
  lyricsStyleMenu.hidden = !open;
  lyricsStyleBtn.setAttribute("aria-expanded", open ? "true" : "false");
  if (open) { renderLyricsStyleMenu(); renderLayoutMenu(); }
}

// ================= HUD Otomatik Gizleme =================
let hudTimeout = null;
function showHud() {
  document.body.classList.remove("hud-hidden");
  scheduleHudHide();
}
function scheduleHudHide() {
  clearTimeout(hudTimeout);
  hudTimeout = setTimeout(() => {
    if (queuePanel.classList.contains("open") || !lyricsStyleMenu.hidden) return;
    document.body.classList.add("hud-hidden");
  }, 3000);
}
["mousemove", "mousedown", "touchstart", "keydown"].forEach(evt => {
  window.addEventListener(evt, showHud, { passive: true });
});

// ================= Kontroller =================
function togglePlay() {
  if (!ytPlayer) return;
  if (isPlaying) {
    ytPlayer.pauseVideo();
  } else {
    ytPlayer.playVideo();
  }
}

function seekRelative(seconds) {
  if (!ytPlayer || !ytPlayer.getCurrentTime) return;
  const target = Math.max(0, ytPlayer.getCurrentTime() + seconds);
  ytPlayer.seekTo(target, true);
}

function toggleMute() {
  if (!ytPlayer) return;
  if (ytPlayer.isMuted()) {
    ytPlayer.unMute();
    ytPlayer.setVolume(lastVolume || 100);
    volumeSlider.value = lastVolume || 100;
  } else {
    lastVolume = ytPlayer.getVolume();
    ytPlayer.mute();
    volumeSlider.value = 0;
  }
}

function init() {
  cleanUrl(current.id);
  applyMoodQueue();
  applyTrackMeta(current);
  renderQueuePanel();
  if (current.needsMeta) {
    // Başlık yerelde yok (link başka yerde açıldı): oEmbed'den çek, sonra sözleri ara
    trackTitle.textContent = "Yükleniyor...";
    const wantedId = current.id;
    // Sözler önbellekteyse (yapay zekâ ile üretilenler dahil) başlığı beklemeden göster:
    // önbellek video ID ile çalışır
    if (getCachedLyrics(wantedId)) loadLyrics(current);
    fetchSongMetaOnline(wantedId).then(meta => {
      if (current.id !== wantedId) return;
      current = { id: wantedId, title: (meta && meta.title) || "Bilinmeyen Şarkı", channel: (meta && meta.channel) || "" };
      applyMoodQueue();
      applyTrackMeta(current);
      renderQueuePanel();
      const hasCache = !!getCachedLyrics(wantedId);
      if (meta) { if (!hasCache) loadLyrics(current); }
      else if (!hasCache) {
        // Çevrimiçi servisler yanıt vermedi: başlığı YouTube oynatıcısından alacağız
        awaitingPlayerMeta = true;
        trackTitle.textContent = "Yükleniyor...";
        setLyricsStatus("Video bilgisi bekleniyor...");
        tryMetaFromPlayer();
        // Başlık hiç gelmezse takılı kalma: yapay zekâ seçeneği sadece video ID ile de çalışır
        setTimeout(() => {
          if (awaitingPlayerMeta && current.id === wantedId && lyricsMode === "loading") markNoLyrics();
        }, 10000);
      }
    });
  } else {
    loadLyrics(current);
  }
  initPlayer();
  renderLyricsStyleMenu();

  lyricsStyleBtn.addEventListener("click", (e) => {
    e.stopPropagation();
    setLyricsMenuOpen(lyricsStyleMenu.hidden);
  });
  document.addEventListener("click", (e) => {
    // composedPath: tıklanan öğe liste yeniden çizilirken DOM'dan çıksa bile menünün içinden sayılır
    if (!lyricsStyleMenu.hidden && !e.composedPath().includes(lyricsStyleMenu)) setLyricsMenuOpen(false);
  });
  scheduleHudHide();

  // Telefon söz görünümü
  let wantOpen = false;
  try { wantOpen = localStorage.getItem("cinla_mobile_lyrics") === "1"; } catch { /* sessiz geç */ }
  setMobileLyricsOpen(wantOpen);
  if (lyricsToggleBtn) lyricsToggleBtn.addEventListener("click", () => setMobileLyricsOpen(!document.body.classList.contains("lyrics-open")));
  if (miniLine) miniLine.addEventListener("click", () => setMobileLyricsOpen(true));

  playBtn.addEventListener("click", togglePlay);
  backBtn.addEventListener("click", () => seekRelative(-10));
  fwdBtn.addEventListener("click", () => seekRelative(10));

  shuffleBtn.addEventListener("click", () => {
    shuffleOn = !shuffleOn;
      shuffleBtn.classList.toggle("active", shuffleOn);
    renderQueuePanel();
  });

  repeatBtn.addEventListener("click", () => {
    repeatOn = !repeatOn;
    repeatBtn.classList.toggle("active", repeatOn);
  });

  muteBtn.addEventListener("click", toggleMute);

  volumeSlider.addEventListener("input", () => {
    const v = Number(volumeSlider.value);
    if (ytPlayer) {
      ytPlayer.setVolume(v);
      if (v > 0 && ytPlayer.isMuted()) ytPlayer.unMute();
    }
    lastVolume = v || lastVolume;
    localStorage.setItem("cinla_volume", String(v));
  });

  function commitSeek() {
    if (ytPlayer && ytPlayer.seekTo) ytPlayer.seekTo(Number(seekBar.value), true);
    isSeeking = false;
  }
  seekBar.addEventListener("pointerdown", () => { isSeeking = true; });
  seekBar.addEventListener("input", () => {
    isSeeking = true;
    curTimeEl.textContent = formatTime(Number(seekBar.value));
    setProgressFill(Number(seekBar.value), Number(seekBar.max));
  });
  seekBar.addEventListener("change", commitSeek);
  seekBar.addEventListener("pointerup", commitSeek);
  seekBar.addEventListener("touchend", commitSeek);

  queueToggleBtn.addEventListener("click", () => {
    if (queuePanel.classList.contains("open")) closeQueuePanel();
    else openQueuePanel();
  });
  queueCloseBtn.addEventListener("click", closeQueuePanel);
  queueTabBtn.addEventListener("click", () => showQueueTab("queue"));
  recentTabBtn.addEventListener("click", () => showQueueTab("recent"));

  backLink.addEventListener("click", () => {
    if (ytPlayer && ytPlayer.getCurrentTime) {
      writeNowPlaying({
        id: current.id,
        title: current.title,
        channel: current.channel,
        progress: ytPlayer.getCurrentTime(),
        isPlaying,
        volume: ytPlayer.getVolume ? ytPlayer.getVolume() : 100,
        updatedAt: Date.now(),
      });
    }
  });

  window.addEventListener("pagehide", () => {
    if (ytPlayer && ytPlayer.getCurrentTime && isPlaying) {
      writeNowPlaying({
        id: current.id,
        title: current.title,
        channel: current.channel,
        progress: ytPlayer.getCurrentTime(),
        isPlaying,
        volume: ytPlayer.getVolume ? ytPlayer.getVolume() : 100,
        updatedAt: Date.now(),
      });
    }
  });

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && !lyricsStyleMenu.hidden) { setLyricsMenuOpen(false); return; }
    if (e.key === "Escape" && document.body.classList.contains("lyrics-open")) { setMobileLyricsOpen(false); return; }
    if (e.target.tagName === "INPUT") return;
    if (e.code === "Space") { e.preventDefault(); togglePlay(); }
    else if (e.code === "ArrowRight") seekRelative(5);
    else if (e.code === "ArrowLeft") seekRelative(-5);
  });
}

init();
