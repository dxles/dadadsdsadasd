// ---- GSAP eklentileri ----
if (window.gsap) {
  const plugins = [window.Flip, window.ScrollToPlugin, window.SplitText].filter(Boolean);
  gsap.registerPlugin(...plugins);
}

const reduceMotionQuery = window.matchMedia("(prefers-reduced-motion: reduce)");
function motionOK() {
  return !!window.gsap && !reduceMotionQuery.matches;
}

// ---- Durum ----
let currentGenre = "hepsi";       // "hepsi" | "rap" | "arabesk" | "pop" | "benim" | playlist id ("pl_...")
let allSongs = [];
let lastRenderedSongs = [];
let openMenuId = null; // hangi kartın "listeye ekle" menüsü açık
let homeDaily = [];      // ana sayfadaki günlük trend listesi (Çal düğmesi bunu çalar)
let searchSeq = 0;       // eski arama cevabı yenisinin üstüne yazılmasın

// ---- Mini oynatıcı: player.html'den "Listeye dön" ile ayrılınca müzik
// burada, sağ altta gizli bir YouTube player ile devam eder. ----
let miniYtPlayer = null;
let miniIsPlaying = false;
let miniEqTweens = [];
let miniSaveInterval = null;

const ICON_PLAY = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>';
const ICON_PAUSE = '<svg viewBox="0 0 24 24" width="16" height="16" fill="currentColor"><path d="M7 5h3.5v14H7zM13.5 5H17v14h-3.5z"/></svg>';

function writeMiniProgress() {
  const np = readNowPlaying();
  if (!np || !miniYtPlayer || !miniYtPlayer.getCurrentTime) return;
  np.progress = miniYtPlayer.getCurrentTime();
  np.isPlaying = miniIsPlaying;
  np.updatedAt = Date.now();
  writeNowPlaying(np);
}

function startMiniEqualizer() {
  const miniEq = document.getElementById("miniEq");
  if (!miniEq) return;
  const bars = miniEq.querySelectorAll("span");
  stopMiniEqualizerTweens();
  if (window.gsap) {
    bars.forEach((bar, i) => {
      const tw = gsap.to(bar, {
        height: () => 3 + Math.random() * 10,
        duration: 0.28 + Math.random() * 0.22,
        repeat: -1,
        yoyo: true,
        ease: "sine.inOut",
        delay: i * 0.06,
      });
      miniEqTweens.push(tw);
    });
  }
}

function stopMiniEqualizerTweens() {
  miniEqTweens.forEach(t => t.kill());
  miniEqTweens = [];
  const miniEq = document.getElementById("miniEq");
  if (miniEq && window.gsap) {
    miniEq.querySelectorAll("span").forEach(bar => gsap.to(bar, { height: 3, duration: 0.2 }));
  }
}

function initMiniPlayer() {
  const np = readNowPlaying();
  if (!np || !np.id) return;

  const miniPlayer = document.getElementById("miniPlayer");
  const miniCover = document.getElementById("miniCover");
  const miniTitle = document.getElementById("miniTitle");
  const miniChannel = document.getElementById("miniChannel");
  const miniInfoLink = document.getElementById("miniInfoLink");
  const miniPlayBtn = document.getElementById("miniPlayBtn");
  const miniCloseBtn = document.getElementById("miniCloseBtn");

  miniPlayBtn.innerHTML = ICON_PAUSE;
  miniCover.src = `https://i.ytimg.com/vi/${np.id}/mqdefault.jpg`;
  miniTitle.textContent = np.title || "Bilinmeyen şarkı";
  miniChannel.textContent = np.channel || "";
  miniInfoLink.href = `player.html?v=${encodeURIComponent(np.id)}`;

  miniPlayer.classList.remove("hidden");
  requestAnimationFrame(() => miniPlayer.classList.add("visible"));

  createYtPlayer("ytMiniHost", np.id, {
    onReady: (e) => {
      if (typeof np.volume === "number") e.target.setVolume(np.volume);
      if (np.progress) e.target.seekTo(np.progress, true);
      if (np.isPlaying !== false) {
        e.target.playVideo();
      } else {
        miniPlayBtn.innerHTML = ICON_PLAY;
      }
      miniSaveInterval = setInterval(writeMiniProgress, 1000);
    },
    onStateChange: (e) => {
      if (e.data === YT.PlayerState.PLAYING) {
        miniIsPlaying = true;
        miniPlayBtn.innerHTML = ICON_PAUSE;
        startMiniEqualizer();
      } else if (e.data === YT.PlayerState.PAUSED) {
        miniIsPlaying = false;
        miniPlayBtn.innerHTML = ICON_PLAY;
        stopMiniEqualizerTweens();
      } else if (e.data === YT.PlayerState.ENDED) {
        miniIsPlaying = false;
        stopMiniEqualizerTweens();
        clearNowPlaying();
        closeMiniPlayer();
      }
      writeMiniProgress();
    },
  }).then((player) => {
    miniYtPlayer = player;
  });

  miniPlayBtn.addEventListener("click", () => {
    if (!miniYtPlayer) return;
    if (miniIsPlaying) {
      miniYtPlayer.pauseVideo();
    } else {
      miniYtPlayer.playVideo();
    }
  });

  function closeMiniPlayer() {
    if (miniSaveInterval) clearInterval(miniSaveInterval);
    if (miniYtPlayer && miniYtPlayer.stopVideo) miniYtPlayer.stopVideo();
    clearNowPlaying();
    miniPlayer.classList.remove("visible");
    setTimeout(() => miniPlayer.classList.add("hidden"), 300);
  }

  miniCloseBtn.addEventListener("click", closeMiniPlayer);
  window.addEventListener("pagehide", writeMiniProgress);
}

// ---- DOM ----
const songGrid = document.getElementById("songGrid");
const statusBar = document.getElementById("statusBar");
const sectionTitle = document.getElementById("sectionTitle");
const searchInput = document.getElementById("searchInput");
const searchBtn = document.getElementById("searchBtn");
const genreButtons = document.querySelectorAll(".genre-btn");
const refreshBtn = document.getElementById("refreshBtn");
const newPlaylistBtn = document.getElementById("newPlaylistBtn");
const playlistList = document.getElementById("playlistList");
const dailyGrid = document.getElementById("dailyGrid");
const weeklyShelves = document.getElementById("weeklyShelves");
const homePlaylistsGrid = document.getElementById("homePlaylistsGrid");
const googleConnectBtn = document.getElementById("googleConnectBtn");
const spotifyConnectBtn = document.getElementById("spotifyConnectBtn");
const googleConnectLabel = document.getElementById("googleConnectLabel");
const spotifyConnectLabel = document.getElementById("spotifyConnectLabel");
const connectionStatus = document.getElementById("connectionStatus");
let remoteCollections = [];

// ---- Küçük yardımcılar: selamlama, kapak rengi, "x önce" ----
function greeting() {
  const h = new Date().getHours();
  if (h < 5) return "İyi geceler";
  if (h < 12) return "Günaydın";
  if (h < 18) return "İyi günler";
  return "İyi akşamlar";
}

// Kapağı olmayan listeler için addan türeyen, her liste için farklı bir renk geçişi
function artGradient(seed) {
  let h = 0;
  for (const ch of String(seed || "")) h = (h * 31 + ch.charCodeAt(0)) % 360;
  return `linear-gradient(145deg, hsl(${h} 58% 40%), hsl(${(h + 46) % 360} 66% 22%))`;
}

function timeAgo(ts) {
  const diff = Math.max(0, Date.now() - (ts || 0));
  const min = Math.floor(diff / 60000);
  if (min < 1) return "az önce";
  if (min < 60) return `${min} dk önce`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr} sa önce`;
  const day = Math.floor(hr / 24);
  if (day === 1) return "dün";
  if (day < 7) return `${day} gün önce`;
  return new Date(ts).toLocaleDateString("tr-TR", { day: "numeric", month: "short" });
}

// ---- Yakın zamanda çalınanlar (player.js'in kaydettiği geçmiş) ----
const recentSection = document.getElementById("recentSection");
const recentRow = document.getElementById("recentRow");
const clearRecentBtn = document.getElementById("clearRecentBtn");

function readRecentHistory() {
  try {
    return JSON.parse(localStorage.getItem("cinla_recent_history") || "[]")
      .filter(item => item && item.id && isApprovedMusicVideo(item.id));
  } catch { return []; }
}

function renderRecent() {
  if (!recentSection || !recentRow) return;
  const recent = readRecentHistory().slice(0, 20);
  recentRow.replaceChildren();
  recentSection.hidden = recent.length === 0;
  if (!recent.length) return;
  recent.forEach(song => {
    const card = document.createElement("a");
    card.className = "media-card";
    card.href = `player.html?v=${encodeURIComponent(song.id)}`;
    const thumb = `https://i.ytimg.com/vi/${encodeURIComponent(song.id)}/mqdefault.jpg`;
    card.innerHTML = `
      <span class="media-cover"><img src="${thumb}" alt="" loading="lazy"><span class="track-play" aria-hidden="true"><span>${PLAY_GLYPH}</span></span></span>
      <span class="media-title">${escapeHtml(song.title)}</span>
      <span class="media-sub">${escapeHtml(song.channel || "")}${song.channel ? " · " : ""}${escapeHtml(timeAgo(song.playedAt))}</span>`;
    card.addEventListener("click", () => saveQueue(recent, "Yakın zamanda çalınanlar"));
    recentRow.appendChild(card);
  });
}

clearRecentBtn?.addEventListener("click", () => {
  if (!confirm("Dinleme geçmişi temizlensin mi?")) return;
  try { localStorage.removeItem("cinla_recent_history"); } catch { /* sessiz geç */ }
  renderRecent();
});
// Oynatıcıdan "geri" ile dönünce (önbellekten açılsa bile) liste tazelensin
window.addEventListener("pageshow", renderRecent);
window.addEventListener("storage", (e) => { if (e.key === "cinla_recent_history") renderRecent(); });

function readRemoteCollections() {
  try { return JSON.parse(localStorage.getItem("cinla_remote_collections") || "[]"); } catch { return []; }
}
function saveRemoteCollections(collections) {
  remoteCollections = collections;
  localStorage.setItem("cinla_remote_collections", JSON.stringify(collections.map(({ songs, ...meta }) => meta)));
}
function renderHomeCollections() {
  if (!homePlaylistsGrid) return;
  homePlaylistsGrid.innerHTML = "";
  if (!remoteCollections.length) {
    homePlaylistsGrid.innerHTML = `<div class="daily-placeholder">Google veya Spotify hesabını bağlayınca listelerin burada görünür.</div>`;
    return;
  }
  remoteCollections.forEach(collection => {
    const card = document.createElement("button");
    card.type = "button";
    card.className = "home-playlist-card";
    const art = collection.image
      ? `<img src="${escapeHtml(collection.image)}" alt="" loading="lazy">`
      : `<span class="home-playlist-art" style="background:${artGradient(collection.name)}" aria-hidden="true">${escapeHtml((collection.name || "♪").trim().charAt(0).toUpperCase())}</span>`;
    card.innerHTML = `${art}<span class="home-playlist-name">${escapeHtml(collection.name)}</span><small>${collection.count || 0} şarkı · ${collection.source.startsWith("spotify") ? "Spotify" : "YouTube Music"}</small>`;
    card.addEventListener("click", () => selectPlaylist(collection.id, collection.name));
    homePlaylistsGrid.appendChild(card);
  });
}
function uniqueSongs(songs) { return [...new Map(songs.filter(Boolean).map(song => [song.id, song])).values()]; }

async function connectGoogleAndSync() {
  googleConnectBtn.disabled = true;
  try {
    connectionStatus.textContent = "Google hesabı bağlanıyor…";
    await CinlaGoogle.getGoogleAccessToken(!CinlaGoogle.isConnected());
    googleConnectLabel.textContent = "Google bağlı · yenile";
    await syncYouTubeCollections();
    await loadHomeFeeds(true);
  } catch (error) { connectionStatus.textContent = error.message; }
  finally { googleConnectBtn.disabled = false; }
}

async function fetchYouTubePages(url) {
  const result = [];
  let next = url;
  while (next) {
    const response = await CinlaGoogle.youtubeFetch(next);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || "YouTube isteği başarısız.");
    result.push(...(data.items || []));
    next = data.nextPageToken ? `${url}&pageToken=${encodeURIComponent(data.nextPageToken)}` : "";
  }
  return result;
}

async function fetchSpotifyPages(url) {
  const items = [];
  let next = url;
  while (next) {
    const response = await CinlaSpotify.spotifyFetch(next);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || "Spotify verileri yüklenemedi.");
    items.push(...(data.items || []));
    next = data.next || "";
  }
  return items;
}

async function onlyMusicVideos(songs) {
  const valid = [];
  for (let i = 0; i < songs.length; i += 50) {
    const batch = songs.slice(i, i + 50);
    const ids = batch.map(song => song.id).join(",");
    if (!ids) continue;
    const response = await CinlaGoogle.youtubeFetch(`https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${encodeURIComponent(ids)}`);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || "Video türü doğrulanamadı.");
    const music = new Set((data.items || []).filter(item => item.snippet?.categoryId === "10").map(item => item.id));
    valid.push(...batch.filter(song => music.has(song.id)));
  }
  const approved = uniqueSongs(valid);
  markMusicVideoIds(approved.map(song => song.id));
  return approved;
}

async function loadYouTubePlaylistSongs(playlistId) {
  const items = await fetchYouTubePages(`https://www.googleapis.com/youtube/v3/playlistItems?part=snippet&playlistId=${encodeURIComponent(playlistId)}&maxResults=50`);
  const songs = items.map(item => ({
    id: item.snippet?.resourceId?.videoId,
    title: decodeHtmlEntities(item.snippet?.title || ""),
    channel: decodeHtmlEntities(item.snippet?.videoOwnerChannelTitle || item.snippet?.channelTitle || ""),
    thumbnail: item.snippet?.thumbnails?.medium?.url || item.snippet?.thumbnails?.default?.url,
    genre: "benim",
  })).filter(song => song.id && song.title !== "Deleted video" && song.title !== "Private video");
  return onlyMusicVideos(songs);
}

async function syncYouTubeCollections() {
  connectionStatus.textContent = "YouTube Music listelerin ve beğenilerin yükleniyor…";
  const [playlistItems, likedItems] = await Promise.all([
    fetchYouTubePages("https://www.googleapis.com/youtube/v3/playlists?part=snippet,contentDetails&mine=true&maxResults=50"),
    fetchYouTubePages("https://www.googleapis.com/youtube/v3/videos?part=snippet&myRating=like&maxResults=50"),
  ]);
  const collections = playlistItems.map(item => ({ id: `yt_${item.id}`, source: "youtube", remoteId: item.id, name: item.snippet?.title || "YouTube listesi", count: item.contentDetails?.itemCount || 0, image: item.snippet?.thumbnails?.medium?.url || item.snippet?.thumbnails?.default?.url, songs: [] }));
  const likes = await onlyMusicVideos(likedItems.map(item => ({ id: item.id, title: decodeHtmlEntities(item.snippet?.title || ""), channel: decodeHtmlEntities(item.snippet?.channelTitle || ""), thumbnail: item.snippet?.thumbnails?.medium?.url, genre: "benim" })));
  collections.unshift({ id: "yt_liked", source: "youtube-liked", name: "YouTube’da beğendiklerim", count: likes.length, songs: likes });
  remoteCollections = [...readRemoteCollections().filter(item => item.source?.startsWith("spotify")), ...collections];
  saveRemoteCollections(remoteCollections);
  renderPlaylistNav();
  connectionStatus.textContent = `${collections.length - 1} YouTube listesi ve ${likes.length} müzik beğenisi eşitlendi. Oyun videoları gizlendi.`;
}

async function loadYouTubeLikedSongs() {
  const items = await fetchYouTubePages("https://www.googleapis.com/youtube/v3/videos?part=snippet&myRating=like&maxResults=50");
  return onlyMusicVideos(items.map(item => ({ id: item.id, title: decodeHtmlEntities(item.snippet?.title || ""), channel: decodeHtmlEntities(item.snippet?.channelTitle || ""), thumbnail: item.snippet?.thumbnails?.medium?.url, genre: "benim" })));
}

// ---- Ana sayfa: günlük trend + haftalık türler ----
// Günde bir kez YouTube'dan çekilir ve tarayıcıda saklanır (kota yemesin).
const FEED_KEY = "cinla_home_feed_v3";
const FEED_GENRES = [
  { id: "rap", title: "Rap", q: "türkçe rap" },
  { id: "arabesk", title: "Arabesk", q: "arabesk" },
  { id: "pop", title: "Pop", q: "türkçe pop" },
];
const NOISE_TITLE = /#shorts|\bshorts?\b|full album|tüm albüm|\b\d+\s*(saat|hour)|nonstop/i;
let feedLoading = false;

function todayKey() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}
function readFeed() {
  try {
    const feed = JSON.parse(localStorage.getItem(FEED_KEY) || "null");
    return feed && Array.isArray(feed.daily) && feed.weekly ? feed : null;
  } catch { return null; }
}
function flattenFeed(feed) {
  return uniqueSongs([...feed.daily, ...Object.values(feed.weekly).flat()]);
}
function songFromVideo(item, genre) {
  const id = typeof item.id === "string" ? item.id : item.id?.videoId;
  return {
    id,
    title: decodeHtmlEntities(item.snippet?.title || ""),
    channel: decodeHtmlEntities(item.snippet?.channelTitle || ""),
    thumbnail: item.snippet?.thumbnails?.medium?.url,
    ...(genre ? { genre } : {}),
  };
}
function cleanSongs(items, genre) {
  return uniqueSongs(items.map(item => songFromVideo(item, genre)).filter(song => song.id && song.title && !NOISE_TITLE.test(song.title)));
}

async function fetchDaily() {
  const response = await CinlaGoogle.youtubeFetch("https://www.googleapis.com/youtube/v3/videos?part=snippet&chart=mostPopular&regionCode=TR&videoCategoryId=10&maxResults=15");
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || "Günlük müzik listesi yüklenemedi.");
  return cleanSongs(data.items || []).slice(0, 12);
}

// Son 7 günde yüklenen, en çok izlenen müzik videoları. Çok azsa 30 güne genişler.
async function fetchWeekly(genre) {
  for (const days of [7, 30]) {
    const since = new Date(Date.now() - days * 86400000).toISOString();
    const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10&order=viewCount&maxResults=25&regionCode=TR&relevanceLanguage=tr&publishedAfter=${encodeURIComponent(since)}&q=${encodeURIComponent(genre.q)}`;
    const response = await CinlaGoogle.youtubeFetch(url);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || `YouTube API hatası (${response.status})`);
    const songs = cleanSongs(data.items || [], genre.id).slice(0, 15);
    if (songs.length >= 8 || days === 30) return { songs, days };
  }
}

async function loadHomeFeeds(force = false) {
  if (feedLoading) return;
  const cached = readFeed();
  if (cached && cached.day === todayKey() && !force) { applyFeed(cached); return; }
  if (!force && !CinlaGoogle.isConnected()) {
    if (cached) applyFeed(cached, { stale: true }); else renderConnectPrompt();
    return;
  }
  feedLoading = true;
  if (!cached) {
    dailyGrid.innerHTML = `<div class="daily-placeholder">Bugünün trend şarkıları yükleniyor…</div>`;
    weeklyShelves.innerHTML = "";
  }
  try {
    await CinlaGoogle.getGoogleAccessToken(false);
    const [daily, ...weeklyResults] = await Promise.all([fetchDaily(), ...FEED_GENRES.map(fetchWeekly)]);
    const weekly = {}, weeklyDays = {};
    FEED_GENRES.forEach((genre, i) => { weekly[genre.id] = weeklyResults[i].songs; weeklyDays[genre.id] = weeklyResults[i].days; });
    const feed = { day: todayKey(), daily, weekly, weeklyDays };
    try { localStorage.setItem(FEED_KEY, JSON.stringify(feed)); } catch { /* depolama dolu: sessiz geç */ }
    applyFeed(feed);
    setStatus("");
  } catch (error) {
    if (cached) applyFeed(cached, { stale: true }); else renderConnectPrompt(error.message);
    setStatus(error.message);
  } finally { feedLoading = false; }
}

function applyFeed(feed, { stale = false } = {}) {
  homeDaily = feed.daily;
  allSongs = flattenFeed(feed);
  markMusicVideoIds(allSongs.map(song => song.id));
  rememberGenres(allSongs);
  setCachedSongs(allSongs);
  renderDailyGrid(feed.daily);
  renderWeeklyShelves(feed);
  if (stale) setStatus("Bu liste eski. Güncellemek için Google'a bağlanıp Yenile'ye bas.");
  if (FEED_GENRES.some(genre => genre.id === currentGenre)) renderGrid();
}

function renderConnectPrompt(message) {
  weeklyShelves.innerHTML = "";
  dailyGrid.innerHTML = `<div class="daily-placeholder connect-prompt"><p>${escapeHtml(message || "Bugünün trend şarkıları ve bu haftanın rap, arabesk, pop listeleri için Google hesabını bağla.")}</p><button type="button" class="btn btn-primary" id="feedConnectBtn">Google ile bağlan</button></div>`;
  document.getElementById("feedConnectBtn").addEventListener("click", connectGoogleAndSync);
}

function renderDailyGrid(songs) {
  dailyGrid.innerHTML = "";
  songs.forEach((song, index) => {
    const card = document.createElement("a");
    card.className = "daily-card";
    card.href = `player.html?v=${encodeURIComponent(song.id)}`;
    card.innerHTML = `<span class="daily-rank">${index + 1}</span><img src="${escapeHtml(song.thumbnail || `https://i.ytimg.com/vi/${song.id}/mqdefault.jpg`)}" alt="" loading="lazy"><span class="daily-track"><strong>${escapeHtml(song.title)}</strong><small>${escapeHtml(song.channel)}</small></span><span class="daily-play" aria-hidden="true">${PLAY_GLYPH}</span>`;
    card.addEventListener("click", () => saveQueue(songs, "Türkiye günlük müzik listesi"));
    dailyGrid.appendChild(card);
  });
}

const ARROW_LEFT = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg>';
const ARROW_RIGHT = '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M9 5l7 7-7 7"/></svg>';

function renderWeeklyShelves(feed) {
  weeklyShelves.innerHTML = "";
  FEED_GENRES.forEach(genre => {
    const songs = feed.weekly[genre.id] || [];
    if (!songs.length) return;
    const note = feed.weeklyDays?.[genre.id] === 30 ? "Son 30 günün en çok dinlenenleri" : "Bu hafta en çok dinlenenler";
    const shelf = document.createElement("section");
    shelf.className = "shelf genre-shelf";
    shelf.setAttribute("aria-label", `${genre.title}: ${note}`);
    shelf.innerHTML = `
      <div class="shelf-head">
        <div class="shelf-title"><h2>${escapeHtml(genre.title)}</h2><span class="shelf-note">${escapeHtml(note)}</span></div>
        <div class="shelf-tools">
          <button type="button" class="icon-btn shelf-arrow" data-dir="-1" aria-label="Sola kaydır">${ARROW_LEFT}</button>
          <button type="button" class="icon-btn shelf-arrow" data-dir="1" aria-label="Sağa kaydır">${ARROW_RIGHT}</button>
          <button type="button" class="text-btn shelf-all">Tümünü gör</button>
        </div>
      </div>
      <div class="recent-row"></div>`;
    const row = shelf.querySelector(".recent-row");
    songs.forEach(song => {
      const card = document.createElement("a");
      card.className = "media-card";
      card.href = `player.html?v=${encodeURIComponent(song.id)}`;
      const thumb = song.thumbnail || `https://i.ytimg.com/vi/${encodeURIComponent(song.id)}/mqdefault.jpg`;
      card.innerHTML = `
        <span class="media-cover"><img src="${escapeHtml(thumb)}" alt="" loading="lazy"><span class="track-play" aria-hidden="true"><span>${PLAY_GLYPH}</span></span></span>
        <span class="media-title">${escapeHtml(song.title)}</span>
        <span class="media-sub">${escapeHtml(song.channel || "")}</span>`;
      card.addEventListener("click", () => saveQueue(songs, `${genre.title}, bu hafta`));
      row.appendChild(card);
    });
    shelf.querySelectorAll(".shelf-arrow").forEach(btn => btn.addEventListener("click", () => {
      row.scrollBy({ left: Number(btn.dataset.dir) * row.clientWidth * 0.85, behavior: motionOK() ? "smooth" : "auto" });
    }));
    shelf.querySelector(".shelf-all").addEventListener("click", () => {
      document.querySelector(`.genre-btn[data-genre="${genre.id}"]`)?.click();
    });
    weeklyShelves.appendChild(shelf);
  });
}

async function connectSpotifyAndSync() {
  try {
    await CinlaSpotify.ready;
    if (!CinlaSpotify.isConnected()) { await CinlaSpotify.connectSpotify(); return; }
    connectionStatus.textContent = "Spotify listelerin ve beğenilerin yükleniyor…";
    const [playlistItems, savedItems] = await Promise.all([
      fetchSpotifyPages("https://api.spotify.com/v1/me/playlists?limit=50"),
      fetchSpotifyPages("https://api.spotify.com/v1/me/tracks?limit=50"),
    ]);
    const collections = playlistItems.map(item => ({ id: `sp_${item.id}`, source: "spotify", remoteId: item.id, name: item.name, count: item.items?.total || item.tracks?.total || 0, image: item.images?.[0]?.url, externalUrl: item.external_urls?.spotify, songs: [] }));
    const liked = savedItems.map(row => spotifyTrackToSong(row.track || row.item)).filter(Boolean);
    collections.unshift({ id: "sp_liked", source: "spotify-liked", name: "Spotify’da beğendiklerim", count: liked.length, songs: liked });
    remoteCollections = [...readRemoteCollections().filter(item => item.source?.startsWith("youtube")), ...collections];
    saveRemoteCollections(remoteCollections);
    renderPlaylistNav();
    connectionStatus.textContent = `${collections.length - 1} Spotify listesi ve ${liked.length} beğeni yüklendi.`;
    spotifyConnectLabel.textContent = "Spotify bağlı · yenile";
  } catch (error) { connectionStatus.textContent = error.message; }
}

function spotifyTrackToSong(track) {
  if (!track?.id) return null;
  return { id: `spotify_${track.id}`, source: "spotify", externalUrl: track.external_urls?.spotify || `https://open.spotify.com/track/${track.id}`, thumbnail: track.album?.images?.[0]?.url || "", title: track.name || "İsimsiz şarkı", channel: (track.artists || []).map(artist => artist.name).join(", "), genre: "benim" };
}

async function loadSpotifyPlaylistSongs(collection) {
  const songs = [];
  let url = `https://api.spotify.com/v1/playlists/${encodeURIComponent(collection.remoteId)}/items?limit=50`;
  while (url) {
    const response = await CinlaSpotify.spotifyFetch(url);
    const data = await response.json();
    if (!response.ok) throw new Error(data.error?.message || "Spotify listesi okunamadı.");
    songs.push(...(data.items || []).map(row => spotifyTrackToSong(row.item)).filter(Boolean));
    url = data.next || "";
  }
  return songs;
}
const contentEl = document.getElementById("content");
const featurePlayBtn = document.getElementById("featurePlayBtn");
const featureRadioBtn = document.getElementById("featureRadioBtn");
const featureExploreBtn = document.getElementById("featureExploreBtn");
const brandName = document.getElementById("brandName");
const spotifyImportInput = document.getElementById("spotifyImportInput");
const spotifyImportBtn = document.getElementById("spotifyImportBtn");
const spotifyImportStatus = document.getElementById("spotifyImportStatus");
const importProgressFill = document.getElementById("importProgressFill");
const importProgress = document.getElementById("importProgress");
const spotifyPasteBox = document.getElementById("spotifyPasteBox");
const spotifyPasteInput = document.getElementById("spotifyPasteInput");
const spotifyPasteBtn = document.getElementById("spotifyPasteBtn");


// ---- Hareket ----
// Sayfa açılışında tek bir sahne: halkalar yayılır, "Çınla" yazısı yerine oturur,
// ardından sol menü ve başlık belirir.
let brandSplit = null;
let titleSplit = null;

function playIntro() {
  if (!motionOK()) return;
  const ready = document.fonts && document.fonts.ready ? document.fonts.ready : Promise.resolve();
  ready.then(() => {
    const tl = gsap.timeline({ defaults: { ease: "power3.out" } });

    document.querySelectorAll(".brand-mark .ring").forEach((ring, i) => {
      tl.from(ring, { attr: { r: 3 }, opacity: 0, duration: 0.9, ease: "power2.out" }, i * 0.12);
    });
    tl.from(".brand-mark .dot", { scale: 0, transformOrigin: "50% 50%", duration: 0.4, ease: "back.out(2.5)" }, 0);

    if (window.SplitText) {
      brandSplit = SplitText.create(brandName, { type: "chars" });
      tl.from(brandSplit.chars, { yPercent: 70, opacity: 0, duration: 0.55, stagger: 0.05 }, 0.25);
      tl.add(() => { if (brandSplit) { brandSplit.revert(); brandSplit = null; } });
    } else {
      tl.from(brandName, { opacity: 0, duration: 0.5 }, 0.25);
    }

    tl.from(".sidebar > *:not(.brand)", { opacity: 0, duration: 0.45, stagger: 0.05, ease: "power1.out" }, 0.45);
    tl.add(() => animateTitle(), 0.5);
  });
}

// Başlık değişince harfler yukarıdan yerine oturur (kullanıcının tıkladığı bir şeye verilen yanıt).
function animateTitle() {
  if (!motionOK() || !window.SplitText) return;
  if (titleSplit) { titleSplit.revert(); titleSplit = null; }
  titleSplit = SplitText.create(sectionTitle, { type: "chars" });
  gsap.from(titleSplit.chars, {
    yPercent: 45,
    opacity: 0,
    duration: 0.45,
    ease: "power3.out",
    stagger: { each: Math.min(0.025, 0.6 / Math.max(titleSplit.chars.length, 1)) },
    onComplete: () => { if (titleSplit) { titleSplit.revert(); titleSplit = null; } },
  });
}

function setSectionTitle(text) {
  if (text === "Hepsi") text = greeting();
  if (titleSplit) { titleSplit.revert(); titleSplit = null; }
  sectionTitle.textContent = text;
  animateTitle();
}

// Liste değişince içeriği yumuşakça en başa kaydır.
function scrollContentToTop() {
  const innerScroll = contentEl.scrollHeight > contentEl.clientHeight && getComputedStyle(contentEl).overflowY !== "visible";
  const target = innerScroll ? contentEl : window;
  if (!motionOK() || !window.ScrollToPlugin) {
    if (innerScroll) contentEl.scrollTop = 0; else window.scrollTo(0, 0);
    return;
  }
  gsap.to(target, { scrollTo: { y: 0, autoKill: true }, duration: 0.5, ease: "power2.out" });
}

// ---- Başlangıç ----
function init() {
  remoteCollections = readRemoteCollections();

  // Başlangıçta rastgele hazır şarkı yok: bugünün saklı listesi varsa o, yoksa boş.
  const savedFeed = readFeed();
  allSongs = savedFeed ? flattenFeed(savedFeed) : [];
  markMusicVideoIds(allSongs.map(song => song.id));

  rememberGenres(allSongs);
  sectionTitle.textContent = greeting();
  renderPlaylistNav();
  renderGrid();
  renderRecent();
  initMiniPlayer();
  loadHomeFeeds();
  if (CinlaGoogle.isConnected()) googleConnectLabel.textContent = "Google bağlı · eşitle";

  featurePlayBtn?.addEventListener("click", () => {
    const onHome = contentEl.classList.contains("is-home");
    const queue = onHome && homeDaily.length ? homeDaily : lastRenderedSongs;
    const firstSong = queue[0];
    if (!firstSong) {
      setStatus("Çalacak şarkı yok. Üstteki aramadan bir şarkı bulup ekleyebilirsin.");
      return;
    }
    if (firstSong.source === "spotify") { window.open(firstSong.externalUrl, "_blank", "noopener"); return; }
    saveQueue(queue, onHome ? "Türkiye günlük müzik listesi" : "", { keep: onHome || /^(pl_|yt_|sp_)/.test(currentGenre) });
    window.location.href = `player.html?v=${encodeURIComponent(firstSong.id)}`;
  });
  featureRadioBtn?.addEventListener("click", () => {
    const pool = uniqueSongs([...allSongs, ...getUserSongs(), ...remoteCollections.filter(item => item.source.startsWith("youtube")).flatMap(item => item.songs || [])]).filter(song => song.source !== "spotify" && isApprovedMusicVideo(song.id));
    for (let i = pool.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [pool[i], pool[j]] = [pool[j], pool[i]]; }
    if (!pool.length) { setStatus("Karışık radyo için müzik bulunamadı."); return; }
    saveQueue(pool, "Karışık radyo", { keep: true });
    window.location.href = `player.html?v=${encodeURIComponent(pool[0].id)}`;
  });
  featureExploreBtn?.addEventListener("click", () => {
    document.getElementById("songGrid")?.scrollIntoView({ behavior: motionOK() ? "smooth" : "auto", block: "start" });
  });

  document.addEventListener("click", (e) => {
    if (openMenuId && !e.target.closest(".card-add-menu") && !e.target.closest(".card-add-btn")) {
      closeAllCardMenus();
    }
  });

  // Bir şarkı kartına tıklandığında, o an ekranda görünen listeyi
  // "çalma sırası" olarak kaydet; player.html şarkı bitince buradan
  // sıradakine otomatik geçer.
  songGrid.addEventListener("click", (e) => {
    const link = e.target.closest("a.song-card-link");
    if (!link || !songGrid.contains(link)) return;
    if (link.classList.contains("external-track-link")) return;
    // Liste/hesap koleksiyonları olduğu gibi çalar; tür ve ana sayfa görünümleri ruh haline göre devam eder
    saveQueue(lastRenderedSongs, "", { keep: /^(pl_|yt_|sp_)/.test(currentGenre) });
  });

  genreButtons.forEach(btn => {
    btn.addEventListener("click", () => {
      setActiveNav(btn);
      currentGenre = btn.dataset.genre;
      setSectionTitle(btn.textContent);
      renderGrid();
      scrollContentToTop();
    });
  });

  newPlaylistBtn.addEventListener("click", () => {
    const name = prompt("Yeni çalma listesi adı:");
    if (!name || !name.trim()) return;
    const pl = createPlaylist(name);
    renderPlaylistNav();
    if (pl) selectPlaylist(pl.id, pl.name);
  });

  searchBtn.addEventListener("click", doSiteSearch);
  searchInput.addEventListener("keydown", e => { if (e.key === "Enter") doSiteSearch(); });
  // Kutudaki X ile temizlenince ana sayfaya dön
  searchInput.addEventListener("search", () => { if (!searchInput.value.trim()) goHome(); });


  refreshBtn.addEventListener("click", refreshFromYouTube);
  googleConnectBtn?.addEventListener("click", connectGoogleAndSync);
  spotifyConnectBtn?.addEventListener("click", connectSpotifyAndSync);
  if (CinlaSpotify.isConnected()) spotifyConnectLabel.textContent = "Spotify bağlı · eşitle";
  CinlaSpotify.ready.catch(error => { if (connectionStatus) connectionStatus.textContent = error.message; });
  CinlaSpotify.ready.then(() => {
    if (sessionStorage.getItem("cinla_spotify_just_connected") === "1") {
      sessionStorage.removeItem("cinla_spotify_just_connected");
      connectSpotifyAndSync();
    }
  }).catch(() => {});

  spotifyImportBtn.addEventListener("click", doSpotifyImport);
  spotifyImportInput.addEventListener("keydown", e => { if (e.key === "Enter") doSpotifyImport(); });
  spotifyPasteBtn.addEventListener("click", doPasteImport);

  playIntro();

  // ---- Ayarlar: şarkı sözü animasyonu seçimi + canlı önizleme ----
  const settingsBtn = document.getElementById("settingsBtn");
  const settingsModal = document.getElementById("settingsModal");
  const closeSettingsBtn = document.getElementById("closeSettingsBtn");
  const lyricsStyleGrid = document.getElementById("lyricsStyleGrid");

  // Önizleme için örnek (telifsiz, bize ait) sözler
  const PREVIEW_LINES = [
    { time: 0,    text: "Gece uzar, yollar sonsuz" },
    { time: 2.6,  text: "Şehir uyur, sen uyanık" },
    { time: 5.2,  text: "" },
    { time: 7.2,  text: "Bir şarkı çal, dön geriye" },
    { time: 9.8,  text: "Yıldızlar bizi bilir" },
    { time: 12.4, text: "Çınla, çınla, hiç susma" },
    { time: 15,   text: "Sesin bende kalır" },
  ];
  const PREVIEW_LOOP = 18;
  let previewRenderers = [];
  let previewTimer = null;

  function renderLyricsStyleCards() {
    const active = getLyricsStyle();
    lyricsStyleGrid.innerHTML = "";
    previewRenderers = [];
    LYRICS_STYLES.forEach(st => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "lyrics-style-card" + (st.id === active ? " selected" : "");
      card.dataset.style = st.id;
      card.setAttribute("role", "radio");
      card.setAttribute("aria-checked", st.id === active ? "true" : "false");
      card.innerHTML = `
        <div class="lyrics-preview lyrics-preview-${st.id}"><div class="lyrics-preview-host"></div></div>
        <div class="lyrics-style-meta">
          <span class="lyrics-style-name">${escapeHtml(st.name)}</span>
          <span class="lyrics-style-desc">${escapeHtml(st.desc)}</span>
        </div>`;
      card.addEventListener("click", () => {
        setLyricsStyle(st.id);
        lyricsStyleGrid.querySelectorAll(".lyrics-style-card").forEach(c => {
          const on = c === card;
          c.classList.toggle("selected", on);
          c.setAttribute("aria-checked", on ? "true" : "false");
        });
      });
      lyricsStyleGrid.appendChild(card);

      const r = new LyricsRenderer(card.querySelector(".lyrics-preview-host"), { style: st.id, compact: true });
      r.setLines(PREVIEW_LINES);
      previewRenderers.push(r);
    });
  }

  // Kaynak listesi: sıra (▲▼) + aç/kapa
  const providerListEl = document.getElementById("providerList");
  function renderProviderList() {
    const cfg = getLyricsProviderConfig();
    providerListEl.innerHTML = "";
    cfg.order.forEach((id, i) => {
      const meta = LYRICS_PROVIDER_META.find(p => p.id === id);
      if (!meta) return;
      const on = !cfg.off.includes(id);
      const row = document.createElement("div");
      row.className = "provider-row" + (on ? "" : " is-off");
      row.innerHTML = `
        <div class="provider-move">
          <button type="button" class="icon-btn" data-dir="-1" aria-label="Yukarı taşı" ${i === 0 ? "disabled" : ""}>▲</button>
          <button type="button" class="icon-btn" data-dir="1" aria-label="Aşağı taşı" ${i === cfg.order.length - 1 ? "disabled" : ""}>▼</button>
        </div>
        <label class="provider-main">
          <input type="checkbox" class="provider-toggle" ${on ? "checked" : ""}>
          <span class="provider-switch" aria-hidden="true"></span>
          <span class="provider-text">
            <span class="provider-name">${escapeHtml(meta.name)}</span>
            <span class="provider-desc">${escapeHtml(meta.desc)}</span>
          </span>
        </label>
        <span class="provider-pos">${i + 1}</span>`;
      row.querySelector(".provider-toggle").addEventListener("change", e => {
        const c = getLyricsProviderConfig();
        c.off = c.off.filter(x => x !== id);
        if (!e.target.checked) c.off.push(id);
        saveLyricsProviderConfig(c);
        renderProviderList();
      });
      row.querySelectorAll(".provider-move .icon-btn").forEach(btn => {
        btn.addEventListener("click", () => {
          const c = getLyricsProviderConfig();
          const from = c.order.indexOf(id);
          const to = from + Number(btn.dataset.dir);
          if (to < 0 || to >= c.order.length) return;
          c.order.splice(to, 0, c.order.splice(from, 1)[0]);
          saveLyricsProviderConfig(c);
          renderProviderList();
        });
      });
      providerListEl.appendChild(row);
    });
  }

  // Oynatıcı düzeni: küçük tel kafes önizlemeli kartlar
  const layoutGrid = document.getElementById("layoutGrid");
  const LAYOUT_WIRES = {
    auto: `<span class="w-auto">Söz stiline<br>uyar</span>`,
    classic: `<i class="w-cover" style="left:8%;top:28%;width:30%;height:44%"></i><i class="w-line" style="left:44%;top:34%;width:44%"></i><i class="w-line s" style="left:44%;top:46%;width:28%"></i><i class="w-bar" style="left:44%;top:62%;width:44%"></i>`,
    spotify: `<i class="w-cover" style="left:6%;top:56%;width:12%;height:20%"></i><i class="w-line" style="left:21%;top:60%;width:26%"></i><i class="w-line s" style="left:21%;top:70%;width:16%"></i><i class="w-bar" style="left:6%;top:84%;width:88%"></i>`,
    apple: `<i class="w-cover" style="left:10%;top:10%;width:34%;height:50%;border-radius:6px"></i><i class="w-bar" style="left:10%;top:66%;width:34%"></i><i class="w-line" style="left:18%;top:76%;width:18%"></i><i class="w-line s" style="left:20%;top:86%;width:14%"></i>`,
    soundcloud: `<i class="w-cover" style="left:6%;top:26%;width:26%;height:48%;border-radius:1px"></i><i class="w-tag" style="left:36%;top:28%;width:22%"></i><i class="w-tag lt" style="left:36%;top:38%;width:50%"></i><i class="w-wave" style="left:36%;top:54%;width:56%"></i>`,
  };

  function renderLayoutCards() {
    const active = getPlayerLayout();
    layoutGrid.innerHTML = "";
    PLAYER_LAYOUTS.forEach(l => {
      const card = document.createElement("button");
      card.type = "button";
      card.className = "layout-card" + (l.id === active ? " selected" : "");
      card.setAttribute("role", "radio");
      card.setAttribute("aria-checked", l.id === active ? "true" : "false");
      card.innerHTML = `
        <div class="layout-wire layout-wire-${l.id}">${LAYOUT_WIRES[l.id] || ""}</div>
        <span class="lyrics-style-name">${escapeHtml(l.name)}</span>
        <span class="lyrics-style-desc">${escapeHtml(l.desc)}</span>`;
      card.addEventListener("click", () => {
        setPlayerLayout(l.id);
        renderLayoutCards();
      });
      layoutGrid.appendChild(card);
    });
  }

  function startPreviewClock() {
    stopPreviewClock();
    const t0 = performance.now();
    const tick = () => {
      const t = ((performance.now() - t0) / 1000) % PREVIEW_LOOP;
      previewRenderers.forEach(r => r.update(t));
    };
    tick();
    previewTimer = setInterval(tick, 120);
  }

  function stopPreviewClock() {
    clearInterval(previewTimer);
    previewTimer = null;
  }

  // Karadeo (yapay zekâ söz): anahtar + isteğe bağlı proxy
  const kKeyInput = document.getElementById("karadeoKeyInput");
  const kKeyInfo = document.getElementById("karadeoKeyInfo");
  const kProxyInput = document.getElementById("karadeoProxyInput");
  function renderKaradeoSettings() {
    const k = getKaradeoKey();
    kKeyInput.value = "";
    kKeyInfo.textContent = k ? `Anahtar kayıtlı (…${k.slice(-4)}). Sadece bu tarayıcıda saklanır.` : "Henüz anahtar yok.";
    kProxyInput.value = getKaradeoProxy();
  }
  document.getElementById("karadeoKeySave").addEventListener("click", () => {
    const v = kKeyInput.value.trim();
    if (!v) return;
    setKaradeoKey(v);
    renderKaradeoSettings();
  });
  document.getElementById("karadeoKeyClear").addEventListener("click", () => { setKaradeoKey(""); renderKaradeoSettings(); });
  document.getElementById("karadeoProxySave").addEventListener("click", () => {
    const v = kProxyInput.value.trim();
    if (v && !/^https:\/\//i.test(v)) { kProxyInput.setCustomValidity("https:// ile başlamalı"); kProxyInput.reportValidity(); return; }
    kProxyInput.setCustomValidity("");
    setKaradeoProxy(v);
    renderKaradeoSettings();
  });

  function openSettings() {
    renderKaradeoSettings();
    renderProviderList();
    renderLayoutCards();
    settingsModal.classList.remove("hidden");
    renderLyricsStyleCards();
    startPreviewClock();
    if (motionOK()) {
      gsap.fromTo(settingsModal, { opacity: 0 }, { opacity: 1, duration: 0.2 });
      gsap.fromTo(settingsModal.querySelector(".modal-box"), { opacity: 0, y: 12, scale: 0.97 }, { opacity: 1, y: 0, scale: 1, duration: 0.3, ease: "power2.out" });
    }
  }

  function closeSettings() {
    stopPreviewClock();
    const finish = () => {
      settingsModal.classList.add("hidden");
      previewRenderers.forEach(r => r.destroy());
      previewRenderers = [];
    };
    if (motionOK()) {
      gsap.to(settingsModal.querySelector(".modal-box"), { opacity: 0, y: 8, scale: 0.97, duration: 0.2, ease: "power1.in" });
      gsap.to(settingsModal, { opacity: 0, duration: 0.2, onComplete: finish });
    } else {
      finish();
    }
  }

  settingsBtn.addEventListener("click", openSettings);
  closeSettingsBtn.addEventListener("click", closeSettings);
  settingsModal.addEventListener("click", e => { if (e.target === settingsModal) closeSettings(); });
  document.addEventListener("keydown", e => {
    if (e.key === "Escape" && !settingsModal.classList.contains("hidden")) closeSettings();
  });

}

function setActiveNav(activeBtn) {
  genreButtons.forEach(b => b.classList.remove("active"));
  document.querySelectorAll(".playlist-btn").forEach(b => b.classList.remove("active"));
  if (activeBtn) activeBtn.classList.add("active");
}

function selectPlaylist(id, name) {
  currentGenre = id;
  setSectionTitle(name);
  setActiveNav(null);
  const btn = playlistList.querySelector(`[data-playlist-id="${id}"] .playlist-btn`);
  if (btn) btn.classList.add("active");
  const remote = remoteCollections.find(item => item.id === id);
  if (remote && !remote.songs?.length && remote.source === "youtube") {
    setStatus("YouTube Music listesi yükleniyor…");
    loadYouTubePlaylistSongs(remote.remoteId).then(songs => {
      remote.songs = songs;
      saveRemoteCollections(remoteCollections);
      setStatus(`${songs.length} müzik videosu yüklendi. Oyun videoları listelenmedi.`);
      renderGrid();
    }).catch(error => setStatus(error.message));
  } else if (remote && !remote.songs?.length && remote.source === "youtube-liked") {
    setStatus("Müzik beğenilerin yükleniyor…");
    loadYouTubeLikedSongs().then(songs => { remote.songs = songs; setStatus(`${songs.length} müzik beğenisi yüklendi.`); renderGrid(); }).catch(error => setStatus(error.message));
  } else if (remote && !remote.songs?.length && remote.source === "spotify") {
    setStatus("Spotify listesi yükleniyor…");
    loadSpotifyPlaylistSongs(remote).then(songs => {
      remote.songs = songs;
      setStatus(`${songs.length} Spotify parçası listelendi.`);
      renderGrid();
    }).catch(error => setStatus(error.message));
  } else if (remote && !remote.songs?.length && remote.source === "spotify-liked") {
    setStatus("Spotify beğenilerin yükleniyor…");
    fetchSpotifyPages("https://api.spotify.com/v1/me/tracks?limit=50").then(rows => { remote.songs = rows.map(row => spotifyTrackToSong(row.track || row.item)).filter(Boolean); setStatus(`${remote.songs.length} Spotify beğenisi listelendi.`); renderGrid(); }).catch(error => setStatus(error.message));
  } else renderGrid();
  scrollContentToTop();
}

// ---- Sidebar: çalma listeleri ----
function renderPlaylistNav() {
  remoteCollections = remoteCollections.length ? remoteCollections : readRemoteCollections();
  const playlists = getPlaylists();
  if (!playlists.length && !remoteCollections.length) {
    playlistList.innerHTML = `<div class="playlist-empty-hint">Henüz çalma listen yok.</div>`;
    renderHomeCollections();
    return;
  }
  playlistList.innerHTML = "";
  playlists.forEach(pl => {
    const row = document.createElement("div");
    row.className = "playlist-item";
    row.dataset.playlistId = pl.id;
    row.innerHTML = `
      <button class="playlist-btn" data-playlist-id="${pl.id}">
        <span class="pl-art" style="background:${artGradient(pl.name)}" aria-hidden="true">${escapeHtml((pl.name || "♪").trim().charAt(0).toUpperCase())}</span>
        <span class="pl-meta"><span class="pl-name">${escapeHtml(pl.name)}</span><small>Çalma listesi · ${pl.songs.length} şarkı</small></span>
      </button>
      <button class="playlist-del-btn" title="Sil" aria-label="Listeyi sil">
        <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    `;
    row.querySelector(".playlist-btn").addEventListener("click", () => selectPlaylist(pl.id, pl.name));
    row.querySelector(".playlist-del-btn").addEventListener("click", (e) => {
      e.stopPropagation();
      if (!confirm(`"${pl.name}" çalma listesini sil?`)) return;
      deletePlaylist(pl.id);
      renderPlaylistNav();
      if (currentGenre === pl.id) {
        const hepsiBtn = document.querySelector('.genre-btn[data-genre="hepsi"]');
        setActiveNav(hepsiBtn);
        currentGenre = "hepsi";
        setSectionTitle("Hepsi");
        renderGrid();
      }
    });
    playlistList.appendChild(row);
  });
  remoteCollections.forEach(collection => {
    const row = document.createElement("div");
    row.className = "playlist-item remote-playlist-item";
    row.dataset.playlistId = collection.id;
    const provider = collection.source.startsWith("spotify") ? "Spotify" : "YouTube Music";
    row.innerHTML = `<button class="playlist-btn" data-playlist-id="${escapeHtml(collection.id)}">
      <span class="pl-art" style="background:${artGradient(collection.name)}" aria-hidden="true">${escapeHtml((collection.name || "♪").trim().charAt(0).toUpperCase())}</span>
      <span class="pl-meta"><span class="pl-name">${escapeHtml(collection.name)}</span><small>${provider}${collection.count ? " · " + collection.count + " şarkı" : ""}</small></span>
    </button>`;
    row.querySelector(".playlist-btn").addEventListener("click", () => selectPlaylist(collection.id, collection.name));
    playlistList.appendChild(row);
  });
  renderHomeCollections();
}

function closeAllCardMenus() {
  document.querySelectorAll(".card-add-menu").forEach(m => m.remove());
  document.querySelectorAll(".card-add-btn.menu-open").forEach(b => b.classList.remove("menu-open"));
  openMenuId = null;
}

function openCardMenu(btn, song) {
  closeAllCardMenus();
  btn.classList.add("menu-open");
  openMenuId = song.id;

  const playlists = getPlaylists();
  const menu = document.createElement("div");
  menu.className = "card-add-menu";

  if (!playlists.length) {
    menu.innerHTML = `<span class="menu-empty">Henüz liste yok</span>`;
  } else {
    playlists.forEach(pl => {
      const item = document.createElement("button");
      item.textContent = pl.name;
      item.addEventListener("click", () => {
        const added = addSongToPlaylist(pl.id, song);
        setStatus(added ? `"${song.title}" → "${pl.name}" listesine eklendi.` : `Bu şarkı zaten "${pl.name}" listesinde.`);
        closeAllCardMenus();
      });
      menu.appendChild(item);
    });
  }

  const newOpt = document.createElement("button");
  newOpt.className = "new-playlist-opt";
  newOpt.textContent = "+ Yeni liste oluştur";
  newOpt.addEventListener("click", () => {
    const name = prompt("Yeni çalma listesi adı:");
    if (!name || !name.trim()) return;
    const pl = createPlaylist(name);
    addSongToPlaylist(pl.id, song);
    renderPlaylistNav();
    setStatus(`"${song.title}" → "${pl.name}" listesine eklendi.`);
    closeAllCardMenus();
  });
  menu.appendChild(newOpt);

  btn.parentElement.appendChild(menu);
}

function setStatus(msg) {
  statusBar.textContent = msg;
}

// ---- Grid render ----
const ICON_PLUS = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>';
const ICON_CHECK = '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
const PLAY_GLYPH = '<svg viewBox="0 0 24 24" width="20" height="20" fill="currentColor"><path d="M8 5.5v13l11-6.5z"/></svg>';

function renderGrid(list, opts = {}) {
  const userSongs = getUserSongs();
  const playlists = getPlaylists();
  let songs;

  if (list) {
    songs = list;
  } else if (currentGenre === "benim") {
    songs = userSongs;
  } else if (currentGenre === "hepsi") {
    songs = [...userSongs, ...allSongs];
  } else if (currentGenre.startsWith("pl_")) {
    const pl = playlists.find(p => p.id === currentGenre);
    songs = pl ? pl.songs : [];
  } else if (currentGenre.startsWith("yt_") || currentGenre.startsWith("sp_")) {
    const collection = remoteCollections.find(item => item.id === currentGenre);
    songs = collection?.songs || [];
  } else {
    songs = [...userSongs, ...allSongs].filter(s => s.genre === currentGenre);
  }

  songs = songs.filter(song => song.source === "spotify" || isApprovedMusicVideo(song.id));
  lastRenderedSongs = songs;
  // Günlük liste, geçmiş ve hesap listeleri sadece ana sayfada görünür
  contentEl.classList.toggle("is-home", !list && currentGenre === "hepsi");
  closeAllCardMenus();

  // Aynı şarkı iki listede de varsa Flip onu yerinden yerine taşır, yeni gelenler belirir.
  const flipState = motionOK() && window.Flip && songGrid.children.length
    ? Flip.getState(songGrid.querySelectorAll(".song-card"))
    : null;

  songGrid.innerHTML = "";

  if (!songs.length) {
    songGrid.innerHTML = `<div class="empty-state">${escapeHtml(opts.emptyText || "Burada henüz şarkı yok. Üstteki aramadan bir şarkı bulup Ekle'ye basabilir ya da soldan bir Spotify listesi aktarabilirsin.")}</div>`;
    return;
  }

  const seenIds = new Set();
  songs.forEach(song => {
    const card = document.createElement("div");
    card.className = "song-card";
    // Tekrarlı şarkılarda aynı flip kimliği çakışmasın.
    card.dataset.flipId = seenIds.has(song.id) ? `${song.id}-${seenIds.size}` : song.id;
    seenIds.add(song.id);
    const thumb = song.thumbnail || `https://i.ytimg.com/vi/${encodeURIComponent(song.id)}/mqdefault.jpg`;
    const isExternal = song.source === "spotify";
    const songHref = isExternal ? song.externalUrl : `player.html?v=${encodeURIComponent(song.id)}`;
    card.innerHTML = `
      <a class="song-card-link${isExternal ? " external-track-link" : ""}" href="${escapeHtml(songHref)}" ${isExternal ? 'target="_blank" rel="noopener noreferrer"' : ""}>
        <div class="track-thumb">
          <img src="${thumb}" alt="" loading="lazy">
          <div class="track-play" aria-hidden="true"><span>${PLAY_GLYPH}</span></div>
        </div>
        <p class="song-card-title">${escapeHtml(song.title)}</p>
        <p class="song-card-channel">${escapeHtml(song.channel || "")}</p>
      </a>
      ${opts.saveButtons
        ? `<button type="button" class="card-save-btn"></button>`
        : `<button class="card-add-btn" title="Çalma listesine ekle" aria-label="Çalma listesine ekle">+</button>`}
    `;
    if (opts.saveButtons) {
      const saveBtn = card.querySelector(".card-save-btn");
      const paint = (saved) => {
        saveBtn.classList.toggle("is-saved", saved);
        saveBtn.disabled = saved;
        saveBtn.innerHTML = saved ? `${ICON_CHECK}<span>Eklendi</span>` : `${ICON_PLUS}<span>Ekle</span>`;
        saveBtn.setAttribute("aria-label", saved ? `${song.title} eklendi` : `${song.title} şarkısını ekle`);
      };
      paint(getUserSongs().some(s => s.id === song.id));
      saveBtn.addEventListener("click", () => {
        saveUserSong({ id: song.id, title: song.title, channel: song.channel, thumbnail: song.thumbnail, genre: "benim" });
        paint(true);
        setStatus(`“${song.title}” eklendi. Eklediklerim sekmesinde bulursun.`);
      });
    } else {
      card.querySelector(".card-add-btn").addEventListener("click", (e) => {
        e.preventDefault();
        e.stopPropagation();
        const isOpen = openMenuId === song.id;
        if (isOpen) {
          closeAllCardMenus();
        } else {
          openCardMenu(e.currentTarget, song);
        }
      });
    }
    songGrid.appendChild(card);
  });

  if (flipState) {
    Flip.from(flipState, {
      duration: 0.45,
      ease: "power2.out",
      onEnter: (els) => gsap.fromTo(els, { opacity: 0 }, { opacity: 1, duration: 0.3, ease: "power1.out" }),
    });
  }
}

// ---- Üstteki arama: YouTube'da müzik ara, her sonucun altında "Ekle" ----
function goHome() {
  document.querySelector('.genre-btn[data-genre="hepsi"]')?.click();
}

async function searchYouTubeSongs(q) {
  const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10&maxResults=24&q=${encodeURIComponent(q)}`;
  const response = await CinlaGoogle.youtubeFetch(url);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || `YouTube API hatası (${response.status})`);
  return cleanSongs(data.items || []);
}

// Yapıştırılan YouTube linki: videonun müzik kategorisinde olduğunu doğrula
async function fetchVideoById(id) {
  const response = await CinlaGoogle.youtubeFetch(`https://www.googleapis.com/youtube/v3/videos?part=snippet&id=${encodeURIComponent(id)}`);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error?.message || "YouTube videosu doğrulanamadı.");
  const video = data.items?.[0];
  if (!video) throw new Error("Bu link için video bulunamadı.");
  if (video.snippet?.categoryId !== "10") throw new Error("Bu içerik müzik kategorisinde değil. Klip dışı videolar eklenmiyor.");
  return cleanSongs([video]);
}

async function doSiteSearch() {
  const raw = searchInput.value.trim();
  if (!raw) { goHome(); return; }
  const seq = ++searchSeq;
  setActiveNav(null);
  currentGenre = "hepsi";
  setSectionTitle(`“${raw}” için sonuçlar`);
  setStatus("Aranıyor…");
  scrollContentToTop();
  try {
    const linkId = extractYouTubeId(raw);
    const results = linkId ? await fetchVideoById(linkId) : await searchYouTubeSongs(raw);
    if (seq !== searchSeq) return;
    markMusicVideoIds(results.map(song => song.id));
    setStatus(results.length ? "" : "Müzik kategorisinde sonuç bulunamadı.");
    renderGrid(results, { saveButtons: true, emptyText: "Sonuç yok. Şarkı adını ya da sanatçıyı farklı yazıp tekrar dene." });
  } catch (error) {
    if (seq !== searchSeq) return;
    // YouTube'a ulaşılamadıysa kayıtlı şarkılarda ara
    const q = raw.toLowerCase();
    const local = uniqueSongs([...getUserSongs(), ...allSongs]).filter(s => s.title.toLowerCase().includes(q) || (s.channel || "").toLowerCase().includes(q));
    setStatus(`${error.message} Şimdilik sadece kayıtlı şarkılarda arandı.`);
    renderGrid(local, { emptyText: "Kayıtlı şarkılarda sonuç yok. YouTube araması için Google hesabını bağla." });
  }
}

// ---- Yenile: bugünün trend ve haftalık listelerini yeniden çek ----
async function refreshFromYouTube() {
  setStatus("Güncel listeler çekiliyor…");
  refreshBtn.disabled = true;
  try { await loadHomeFeeds(true); }
  finally { refreshBtn.disabled = false; }
}

// ---- Spotify çalma listesi içe aktarma (Client ID / Secret gerekmez) ----
// Spotify'ın herkese açık "embed" sayfası, listenin şarkı adlarını ve sanatçılarını
// zaten içinde taşır. Tarayıcılar o sayfayı doğrudan okumamıza izin vermediği için
// (CORS) sayfa herkese açık bir CORS proxy üzerinden alınır. Bu yöntemin sınırları:
//  - Sadece herkese açık listeler çalışır.
//  - Embed sayfası en fazla ilk 100 şarkıyı verir.
//  - Proxy servisleri çökerse "listeyi kendin yapıştır" yolu devreye girer.

const CORS_PROXIES = [
  (u) => `https://corsproxy.io/?url=${encodeURIComponent(u)}`,
  (u) => `https://api.allorigins.win/raw?url=${encodeURIComponent(u)}`,
  (u) => `https://api.codetabs.com/v1/proxy?quest=${encodeURIComponent(u)}`,
];

function extractSpotifyPlaylistId(url) {
  const m = (url || "").match(/playlist[/:]([a-zA-Z0-9]+)/);
  return m ? m[1] : null;
}

async function fetchWithTimeout(url, ms = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchSpotifyEmbedHtml(playlistId) {
  const target = `https://open.spotify.com/embed/playlist/${playlistId}`;
  const attempts = [(u) => u, ...CORS_PROXIES];
  for (const make of attempts) {
    try {
      const res = await fetchWithTimeout(make(target));
      if (!res.ok) continue;
      const html = await res.text();
      if (html.includes("__NEXT_DATA__")) return html;
    } catch (_) {
      // sıradaki yolu dene
    }
  }
  throw new Error("Spotify sayfası açılamadı");
}

function findTrackList(node, depth = 0) {
  if (!node || typeof node !== "object" || depth > 8) return null;
  if (Array.isArray(node)) {
    if (node.length && node[0] && typeof node[0] === "object" && typeof node[0].title === "string" &&
        (String(node[0].uri || "").startsWith("spotify:track") || "subtitle" in node[0])) {
      return node;
    }
    for (const item of node) {
      const found = findTrackList(item, depth + 1);
      if (found) return found;
    }
    return null;
  }
  for (const key of Object.keys(node)) {
    const found = findTrackList(node[key], depth + 1);
    if (found) return found;
  }
  return null;
}

function parseSpotifyEmbed(html) {
  const m = html.match(/<script id="__NEXT_DATA__" type="application\/json">([\s\S]*?)<\/script>/);
  if (!m) return null;
  let data;
  try { data = JSON.parse(m[1]); } catch { return null; }

  const entity = data?.props?.pageProps?.state?.data?.entity;
  const list = Array.isArray(entity?.trackList) ? entity.trackList : findTrackList(data);
  if (!list) return null;

  const tracks = list
    .filter(t => t && t.title)
    .map(t => ({
      name: String(t.title).replace(/\u00a0/g, " ").trim(),
      artist: String(t.subtitle || "").replace(/\u00a0/g, " ").trim(),
    }));

  return { name: (entity?.name || entity?.title || "").trim(), tracks };
}

async function findYoutubeIdForTrack(query) {
  const url = `https://www.googleapis.com/youtube/v3/search?part=snippet&type=video&videoCategoryId=10&maxResults=1&q=${encodeURIComponent(query)}`;
  const res = await CinlaGoogle.youtubeFetch(url);
  if (!res.ok) {
    const errBody = await res.json().catch(() => ({}));
    const err = new Error(errBody.error?.message || `YouTube API hatası (${res.status})`);
    err.status = res.status;
    throw err;
  }
  const data = await res.json();
  const item = (data.items || [])[0];
  if (!item) return null;
  markMusicVideoIds([item.id.videoId]);
  return { id: item.id.videoId, title: decodeHtmlEntities(item.snippet.title), channel: decodeHtmlEntities(item.snippet.channelTitle) };
}

function setImportProgress(ratio) {
  importProgress.classList.toggle("on", ratio > 0);
  if (motionOK()) {
    gsap.to(importProgressFill, { scaleX: ratio, duration: 0.3, ease: "power1.out", overwrite: true });
  } else {
    importProgressFill.style.transform = `scaleX(${ratio})`;
  }
}

// Ortak aktarım: şarkı adlarını YouTube'da bulur, yeni bir çalma listesi oluşturur.
async function importTracks(tracks, playlistName) {
  try { await CinlaGoogle.getGoogleAccessToken(false); }
  catch (error) { spotifyImportStatus.textContent = error.message; return; }

  spotifyImportBtn.disabled = true;
  spotifyPasteBtn.disabled = true;
  setImportProgress(0);

  const newPlaylist = createPlaylist(playlistName);
  let done = 0;
  let matched = 0;
  let stoppedMsg = "";

  for (const t of tracks) {
    done++;
    spotifyImportStatus.textContent = `Aranıyor: ${done}/${tracks.length}, ${matched} şarkı bulundu`;
    setImportProgress(done / tracks.length);
    const query = t.artist
      ? `${cleanTitleForSearch(t.artist)} - ${cleanTitleForSearch(t.name)}`
      : cleanTitleForSearch(t.name);
    try {
      const found = await findYoutubeIdForTrack(query);
      if (found) {
        const song = { id: found.id, title: found.title, channel: t.artist || found.channel, genre: "benim" };
        saveUserSong(song);
        addSongToPlaylist(newPlaylist.id, song);
        matched++;
      }
    } catch (err) {
      // Kota bitti ya da anahtar geçersizse devam etmenin anlamı yok.
      if (err.status === 403 || err.status === 400) {
        stoppedMsg = ` YouTube şunu dedi: ${err.message}`;
        break;
      }
    }
  }

  renderPlaylistNav();
  const suffix = stoppedMsg ? ` ${done - 1}/${tracks.length} şarkıda durdu.${stoppedMsg}` : "";
  spotifyImportStatus.textContent = `"${playlistName}" listesine ${matched}/${tracks.length} şarkı eklendi.${suffix}`;
  spotifyImportBtn.disabled = false;
  spotifyPasteBtn.disabled = false;
  if (matched) selectPlaylist(newPlaylist.id, newPlaylist.name);
}

async function doSpotifyImport() {
  const link = spotifyImportInput.value.trim();
  const playlistId = extractSpotifyPlaylistId(link);

  if (!playlistId) {
    spotifyImportStatus.textContent = "Geçerli bir Spotify çalma listesi linki yapıştır (open.spotify.com/playlist/...).";
    return;
  }

  spotifyImportBtn.disabled = true;
  spotifyPasteBox.hidden = true;
  setImportProgress(0);
  spotifyImportStatus.textContent = "Çalma listesi okunuyor...";

  let parsed = null;
  try {
    const html = await fetchSpotifyEmbedHtml(playlistId);
    parsed = parseSpotifyEmbed(html);
  } catch (_) {
    parsed = null;
  }

  if (!parsed || !parsed.tracks.length) {
    spotifyImportBtn.disabled = false;
    spotifyImportStatus.textContent = "Liste okunamadı. Liste herkese açık olmayabilir ya da okuma servisi cevap vermedi. Şarkıları aşağıya yapıştırarak aktarabilirsin.";
    spotifyPasteBox.hidden = false;
    return;
  }

  const playlistName = parsed.name || "Spotify listesi " + new Date().toLocaleDateString("tr-TR");
  spotifyImportBtn.disabled = false;
  await importTracks(parsed.tracks, playlistName);
  spotifyImportInput.value = "";
}

async function doPasteImport() {
  const lines = spotifyPasteInput.value
    .split(/\r?\n/)
    .map(l => l.trim())
    .filter(Boolean);
  if (!lines.length) {
    spotifyImportStatus.textContent = "Önce en az bir şarkı yaz. Her satıra bir şarkı: Sanatçı - Şarkı adı.";
    return;
  }
  const tracks = lines.map(l => ({ name: l, artist: "" }));
  await importTracks(tracks, "Aktarılan liste " + new Date().toLocaleDateString("tr-TR"));
  spotifyPasteInput.value = "";
}

init();


// Header account menu keeps Google and Spotify connections close at hand.
(() => {
  const button = document.getElementById("profileMenuBtn");
  const menu = document.getElementById("accountMenu");
  if (!button || !menu) return;
  button.addEventListener("click", event => { event.stopPropagation(); menu.hidden = !menu.hidden; button.setAttribute("aria-expanded", String(!menu.hidden)); });
  document.addEventListener("click", event => { if (!menu.hidden && !menu.contains(event.target) && !button.contains(event.target)) { menu.hidden = true; button.setAttribute("aria-expanded", "false"); } });
  document.addEventListener("keydown", event => { if (event.key === "Escape" && !menu.hidden) { menu.hidden = true; button.setAttribute("aria-expanded", "false"); button.focus(); } });
})();
