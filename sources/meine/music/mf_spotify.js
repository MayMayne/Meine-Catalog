"use strict";

var axios = require("axios");

var DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
var PATHFINDER_V1 = "https://api-partner.spotify.com/pathfinder/v1/query";
var SPOTIFY_API = "https://api.spotify.com/v1";
var SPCLIENT_LYRICS = "https://spclient.wg.spotify.com/color-lyrics/v2/track/";

var PF_HASHES = {
  searchDesktop: "75bbf6bfcfdf85b8fc828419d34f920740a6e3912b5489707484f2c90057a1c1",
  fetchPlaylist: "bb67e0af06e8d6f52b531f97468ee4acd44cd0f82b988e15c2ea47b1148efc77",
  home: "d62af2714f2623c923cc9eeca4b954a6",
  fetchLibraryTracks: "087278b20b743578a6262c2b0b4bcd20d879c503cc359a2285baf083ef944240",
  libraryV3: "9f4da031f81274d572cfedaf6fc57a737c84b43d572952200b2c369156886e46",
  getTrack: "26cd58ab86ebba80196c41c3d48a4324c619e9a9d7df26ecca22417e0c50c6a4"
};

var EDITORIAL_CHARTS = [
  {
    id: "37i9dQZEVXbLdGSmz6xilI",
    title: "Top 50 - Vietnam",
    description: "Bảng xếp hạng 50 bài hát được nghe nhiều nhất hàng ngày tại Việt Nam trên Spotify",
    coverImg: "https://charts-images.scdn.co/assets/locale_en/regional/daily/region_vn_default.jpg"
  },
  {
    id: "37i9dQZEVXbK4fwx2r07XW",
    title: "Viral 50 - Vietnam",
    description: "50 ca khúc lan truyền nhanh nhất tại Việt Nam trên Spotify",
    coverImg: "https://charts-images.scdn.co/assets/locale_en/viral/daily/region_vn_default.jpg"
  },
  {
    id: "37i9dQZF1DX0F4i7Q9pshJ",
    title: "Hot Hits Vietnam",
    description: "Những bản hit V-Pop và quốc tế nóng nhất tại Việt Nam",
    coverImg: "https://i.scdn.co/image/ab67706f00000002d073e656e546e43bc387ad79"
  },
  {
    id: "37i9dQZEVXbMDoHDwVN2tF",
    title: "Top 50 - Global",
    description: "Top 50 ca khúc được phát nhiều nhất toàn cầu trên Spotify",
    coverImg: "https://charts-images.scdn.co/assets/locale_en/regional/daily/region_global_default.jpg"
  },
  {
    id: "37i9dQZF1DX9tPFwDMOaN1",
    title: "K-Pop ON! (온)",
    description: "Playlist K-Pop chính thức hàng đầu của Spotify",
    coverImg: "https://i.scdn.co/image/ab67706f000000029249b35f23fb596b6f006a15"
  },
  {
    id: "37i9dQZF1DWUa8ZRTfalHk",
    title: "Pop Rising",
    description: "Những bản Pop mới nổi bật nhất trên Spotify",
    coverImg: "https://i.scdn.co/image/ab67706f000000025ea54b91b073c2776b966e7b"
  }
];

function cleanText(s) {
  return String(s || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\u00a0/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function hdCover(u) {
  var s = String(u || "").trim().replace(/^http:\/\//i, "https://");
  if (!s) return "";
  s = s.replace(/^https:\/\/image-cdn-[^/]+\.spotifycdn\.com\/image\//i, "https://i.scdn.co/image/");
  s = s.replace("ab67616d00001e02", "ab67616d0000b273");
  s = s.replace("ab67616d00004851", "ab67616d0000b273");
  return s;
}

function pickBestCover(sources, fallback) {
  if (!Array.isArray(sources) || !sources.length) return hdCover(fallback || "");
  var best = null;
  var bestW = -1;
  for (var i = 0; i < sources.length; i++) {
    var src = sources[i];
    if (!src || !src.url) continue;
    var w = Number(src.width || src.maxWidth || 0);
    if (best === null || w > bestW) {
      best = src.url;
      bestW = w;
    }
  }
  return hdCover(best || fallback || "");
}

function extractSpotifyId(raw) {
  var s = String(raw || "").trim();
  if (!s) return "";
  if (s.indexOf("spotify:track:") === 0) s = s.slice(14);
  else if (s.indexOf("spotify:playlist:") === 0) s = s.slice(17);
  else if (s.indexOf("sp_") === 0) s = s.slice(3);
  else if (s.indexOf("pl_") === 0) s = s.slice(3);
  var m = s.match(/([A-Za-z0-9]{22})/);
  return m ? m[1] : "";
}

function getAuthStatus() {
  try {
    if (typeof __meineMusicAuthStatus === "function") {
      var st = __meineMusicAuthStatus("mf_spotify");
      if (st && typeof st === "object") return st;
    }
  } catch (e) {}
  return { signedIn: false, provider: "spotify", handle: "", displayName: "", userId: "" };
}

function isSignedIn() {
  return !!getAuthStatus().signedIn;
}

function spHeaders() {
  return {
    "User-Agent": DESKTOP_UA,
    "Accept": "application/json",
    "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8",
    "App-Platform": "WebPlayer",
    "Referer": "https://open.spotify.com/",
    "Origin": "https://open.spotify.com"
  };
}

async function pathfinderQuery(operationName, sha256Hash, variables) {
  try {
    var res = await axios.get(PATHFINDER_V1, {
      params: {
        operationName: operationName,
        variables: JSON.stringify(variables || {}),
        extensions: JSON.stringify({
          persistedQuery: { version: 1, sha256Hash: sha256Hash }
        })
      },
      headers: spHeaders(),
      timeout: 7000
    });
    var data = res.data;
    if (typeof data === "string") {
      try { data = JSON.parse(data); } catch (e) { return null; }
    }
    if (data && data.data && (!Array.isArray(data.errors) || data.data)) {
      return data.data;
    }
  } catch (e) {}
  return null;
}

async function spotifyWebAPIGet(path, params) {
  try {
    var res = await axios.get(SPOTIFY_API + path, {
      params: params || {},
      headers: spHeaders(),
      timeout: 7000
    });
    var data = res.data;
    if (typeof data === "string") {
      try { data = JSON.parse(data); } catch (e) { return null; }
    }
    return data && typeof data === "object" ? data : null;
  } catch (e) {
    return null;
  }
}

function mapPathfinderTrack(node, fallbackAlbum, fallbackCover) {
  if (!node || typeof node !== "object") return null;
  var tr = node.data || node.track || node;
  if (!tr || typeof tr !== "object") return null;
  if (tr.__typename && tr.__typename !== "Track" && tr.__typename !== "TrackResponseWrapper") {
    if (tr.itemV2 && tr.itemV2.data) tr = tr.itemV2.data;
    else if (tr.track && tr.track.data) tr = tr.track.data;
  }
  var tid = extractSpotifyId(tr.id || tr.uri || "");
  var title = cleanText(tr.name || tr.title || "");
  if (!tid || !title) return null;

  var artistNames = [];
  var artistList = (tr.artists && Array.isArray(tr.artists.items)) ? tr.artists.items : (Array.isArray(tr.artists) ? tr.artists : []);
  for (var i = 0; i < artistList.length; i++) {
    var a = artistList[i];
    var nm = cleanText((a && a.profile && a.profile.name) || (a && a.name) || "");
    if (nm) artistNames.push(nm);
  }
  var artist = artistNames.join(", ") || "Spotify";

  var albumObj = tr.albumOfTrack || tr.album || {};
  var album = cleanText(albumObj.name || fallbackAlbum || "Spotify");
  var coverSources = (albumObj.coverArt && Array.isArray(albumObj.coverArt.sources))
    ? albumObj.coverArt.sources
    : (Array.isArray(albumObj.images) ? albumObj.images : []);
  var artwork = pickBestCover(coverSources, fallbackCover);

  var durMs = Number(
    (tr.duration && tr.duration.totalMilliseconds)
    || (tr.trackDuration && tr.trackDuration.totalMilliseconds)
    || tr.duration_ms
    || 0
  );
  var durSec = durMs > 1000 ? Math.round(durMs / 1000) : Math.round(Number(tr.duration || 0));
  var isrc = cleanText((tr.external_ids && tr.external_ids.isrc) || tr.isrc || "");

  return {
    id: "sp_" + tid,
    spotifyId: tid,
    isrc: isrc,
    title: title,
    artist: artist,
    album: album,
    artwork: artwork,
    duration: durSec,
    platform: "spotify"
  };
}

function mapWebAPITrack(tr, fallbackAlbum, fallbackCover) {
  if (!tr || typeof tr !== "object") return null;
  if (tr.track && typeof tr.track === "object") tr = tr.track;
  var tid = extractSpotifyId(tr.id || tr.uri || "");
  var title = cleanText(tr.name || "");
  if (!tid || !title) return null;

  var artistNames = [];
  var artists = Array.isArray(tr.artists) ? tr.artists : [];
  for (var i = 0; i < artists.length; i++) {
    var nm = cleanText(artists[i] && artists[i].name);
    if (nm) artistNames.push(nm);
  }
  var albumObj = tr.album || {};
  var artwork = pickBestCover(albumObj.images, fallbackCover);
  var durSec = Math.round(Number(tr.duration_ms || 0) / 1000);
  var isrc = cleanText((tr.external_ids && tr.external_ids.isrc) || "");

  return {
    id: "sp_" + tid,
    spotifyId: tid,
    isrc: isrc,
    title: title,
    artist: artistNames.join(", ") || "Spotify",
    album: cleanText(albumObj.name || fallbackAlbum || "Spotify"),
    artwork: artwork,
    duration: durSec,
    platform: "spotify"
  };
}

async function fetchSpotifyEmbedPlaylist(playlistId, fallbackCover) {
  try {
    var res = await axios.get("https://open.spotify.com/embed/playlist/" + encodeURIComponent(playlistId), {
      headers: { "User-Agent": DESKTOP_UA, "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8" },
      timeout: 6500
    });
    var html = String(res.data || "");
    var m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m || !m[1]) return [];
    var data = JSON.parse(m[1]);
    var entity = data && data.props && data.props.pageProps && data.props.pageProps.state && data.props.pageProps.state.data && data.props.pageProps.state.data.entity;
    var tracks = (entity && Array.isArray(entity.trackList)) ? entity.trackList : [];
    var cover = fallbackCover;
    if (entity && entity.coverArt && Array.isArray(entity.coverArt.sources)) {
      cover = pickBestCover(entity.coverArt.sources, fallbackCover);
    } else if (entity && entity.visualIdentity && Array.isArray(entity.visualIdentity.image)) {
      cover = pickBestCover(entity.visualIdentity.image, fallbackCover);
    }

    var out = [];
    for (var i = 0; i < tracks.length; i++) {
      var tr = tracks[i];
      var tid = extractSpotifyId((tr && tr.uri) || (tr && tr.id) || "");
      var title = cleanText(tr && tr.title);
      if (!tid || !title) continue;
      var rawDur = Number((tr && tr.duration) || 0);
      var durSec = rawDur > 10000 ? Math.round(rawDur / 1000) : Math.round(rawDur);
      out.push({
        id: "sp_" + tid,
        spotifyId: tid,
        isrc: "",
        title: title,
        artist: cleanText(tr && tr.subtitle) || "Spotify",
        album: cleanText((entity && entity.name) || "Spotify"),
        artwork: cover,
        duration: durSec,
        platform: "spotify"
      });
    }
    return out;
  } catch (e) {
    return [];
  }
}

async function fetchPlaylistTracks(playlistId, fallbackCover) {
  var pid = extractSpotifyId(playlistId);
  if (!pid) return [];

  // 1) Spotify Pathfinder GraphQL `fetchPlaylist`
  var pfData = await pathfinderQuery("fetchPlaylist", PF_HASHES.fetchPlaylist, {
    uri: "spotify:playlist:" + pid,
    offset: 0,
    limit: 50
  });
  var pfPl = pfData && pfData.playlistV2;
  if (pfPl && pfPl.content && Array.isArray(pfPl.content.items)) {
    var plName = cleanText(pfPl.name || "Spotify");
    var plCover = pickBestCover(pfPl.images && pfPl.images.items && pfPl.images.items[0] && pfPl.images.items[0].sources, fallbackCover);
    var pfOut = [];
    for (var i = 0; i < pfPl.content.items.length; i++) {
      var item = pfPl.content.items[i];
      var mapped = mapPathfinderTrack(item && item.itemV2 && item.itemV2.data, plName, plCover);
      if (mapped) pfOut.push(mapped);
    }
    if (pfOut.length) return pfOut;
  }

  // 2) Spotify Web API `/v1/playlists/{id}/tracks` (returns exact `external_ids.isrc` + 640x640 artwork!)
  var apiData = await spotifyWebAPIGet("/playlists/" + encodeURIComponent(pid) + "/tracks", {
    limit: 50,
    market: "VN"
  });
  if (apiData && Array.isArray(apiData.items)) {
    var apiOut = [];
    for (var j = 0; j < apiData.items.length; j++) {
      var m = mapWebAPITrack(apiData.items[j], "Spotify", fallbackCover);
      if (m) apiOut.push(m);
    }
    if (apiOut.length) return apiOut;
  }

  // 3) First-party Spotify Embed playlist fallback (100% Spotify data, zero third-party catalogs)
  return await fetchSpotifyEmbedPlaylist(pid, fallbackCover);
}

async function fetchUserPersonalizedPlaylists() {
  var discovered = [];
  var seen = {};

  function addPl(pid, title, desc, cover) {
    var id = extractSpotifyId(pid);
    if (!id || seen[id]) return;
    seen[id] = true;
    discovered.push({
      id: "pl_" + id,
      title: cleanText(title) || "Spotify Playlist",
      description: cleanText(desc) || "Playlist cá nhân hóa từ tài khoản Spotify của bạn",
      coverImg: hdCover(cover) || "https://i.scdn.co/image/ab67706f00000002d073e656e546e43bc387ad79"
    });
  }

  // 1) Pathfinder `home` (Daily Mix, Discover Weekly, Release Radar, On Repeat, Made For You)
  var homeData = await pathfinderQuery("home", PF_HASHES.home, {
    timeZone: "Asia/Ho_Chi_Minh",
    sp_t: "",
    facet: "",
    sectionItemsLimit: 12
  });
  var sections = (homeData && homeData.home && homeData.home.sectionContainer && homeData.home.sectionContainer.sections && Array.isArray(homeData.home.sectionContainer.sections.items))
    ? homeData.home.sectionContainer.sections.items
    : [];
  for (var s = 0; s < sections.length; s++) {
    var sec = sections[s];
    var secTitle = cleanText(sec && sec.data && sec.data.title && sec.data.title.text);
    var secItems = (sec && sec.sectionItems && Array.isArray(sec.sectionItems.items)) ? sec.sectionItems.items : [];
    for (var k = 0; k < secItems.length; k++) {
      var content = secItems[k] && secItems[k].content && secItems[k].content.data;
      if (!content || content.__typename !== "Playlist") continue;
      var name = cleanText(content.name || "");
      if (!name) continue;
      var low = (name + " " + secTitle).toLowerCase();
      var isMadeForYou = low.indexOf("daily mix") >= 0
        || low.indexOf("discover weekly") >= 0
        || low.indexOf("release radar") >= 0
        || low.indexOf("on repeat") >= 0
        || low.indexOf("made for") >= 0
        || low.indexOf("dành cho bạn") >= 0
        || low.indexOf("mix") >= 0;
      if (isMadeForYou) {
        var cov = pickBestCover(content.images && content.images.items && content.images.items[0] && content.images.items[0].sources, "");
        addPl(content.uri || content.id, name, content.description || secTitle || "Made For You · Spotify", cov);
      }
    }
  }

  // 2) User Library Playlists (`/v1/me/playlists`)
  var mePlaylists = await spotifyWebAPIGet("/me/playlists", { limit: 15 });
  var plItems = (mePlaylists && Array.isArray(mePlaylists.items)) ? mePlaylists.items : [];
  for (var p = 0; p < plItems.length; p++) {
    var pl = plItems[p];
    if (!pl || !pl.id) continue;
    addPl(pl.id, pl.name, pl.description || "Playlist cá nhân · Spotify", pickBestCover(pl.images, ""));
  }

  return discovered.slice(0, 12);
}

async function fetchUserForYouTracks(mode) {
  // 1) Liked Songs
  if (mode === "sp_foryou_liked") {
    var lib = await pathfinderQuery("fetchLibraryTracks", PF_HASHES.fetchLibraryTracks, { offset: 0, limit: 50 });
    var libItems = (lib && lib.me && lib.me.library && lib.me.library.tracks && Array.isArray(lib.me.library.tracks.items))
      ? lib.me.library.tracks.items
      : [];
    var out = [];
    for (var i = 0; i < libItems.length; i++) {
      var m = mapPathfinderTrack(libItems[i] && libItems[i].track && libItems[i].track.data, "Liked Songs", "");
      if (m) out.push(m);
    }
    if (out.length) return out;

    var apiLiked = await spotifyWebAPIGet("/me/tracks", { limit: 50 });
    if (apiLiked && Array.isArray(apiLiked.items)) {
      for (var j = 0; j < apiLiked.items.length; j++) {
        var am = mapWebAPITrack(apiLiked.items[j], "Liked Songs", "");
        if (am) out.push(am);
      }
    }
    return out;
  }

  // 2) Personalized Mix / Discover / On Repeat
  var personalPlaylists = await fetchUserPersonalizedPlaylists();
  var keyword = mode === "sp_foryou_discover"
    ? /(discover weekly|release radar)/i
    : (mode === "sp_foryou_repeat" ? /(on repeat|repeat rewind)/i : /(daily mix|made for|dành cho bạn)/i);
  for (var p = 0; p < personalPlaylists.length; p++) {
    if (keyword.test(personalPlaylists[p].title)) {
      var plTracks = await fetchPlaylistTracks(personalPlaylists[p].id, personalPlaylists[p].coverImg);
      if (plTracks.length) return plTracks;
    }
  }

  // Fallback to Spotify's real `/v1/me/top/tracks` and `/v1/me/player/recently-played`
  var seen = {};
  var merged = [];
  function pushUnique(t) {
    if (!t || !t.spotifyId || seen[t.spotifyId]) return;
    seen[t.spotifyId] = true;
    merged.push(t);
  }
  var topRes = await spotifyWebAPIGet("/me/top/tracks", {
    limit: 35,
    time_range: mode === "sp_foryou_repeat" ? "short_term" : "medium_term"
  });
  if (topRes && Array.isArray(topRes.items)) {
    for (var ti = 0; ti < topRes.items.length; ti++) pushUnique(mapWebAPITrack(topRes.items[ti], "Made For You", ""));
  }
  if (merged.length < 15) {
    var recentRes = await spotifyWebAPIGet("/me/player/recently-played", { limit: 30 });
    if (recentRes && Array.isArray(recentRes.items)) {
      for (var ri = 0; ri < recentRes.items.length; ri++) pushUnique(mapWebAPITrack(recentRes.items[ri], "Recently Played", ""));
    }
  }
  if (merged.length < 10) {
    var likedFb = await spotifyWebAPIGet("/me/tracks", { limit: 30 });
    if (likedFb && Array.isArray(likedFb.items)) {
      for (var li = 0; li < likedFb.items.length; li++) pushUnique(mapWebAPITrack(likedFb.items[li], "Liked Songs", ""));
    }
  }
  return merged;
}

function formatLrcTimestamp(ms) {
  var totalCs = Math.max(0, Math.round(Number(ms || 0) / 10));
  var m = Math.floor(totalCs / 6000);
  var s = Math.floor((totalCs % 6000) / 100);
  var cs = totalCs % 100;
  return (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s + "." + (cs < 10 ? "0" : "") + cs;
}

module.exports = {
  platform: "Spotify",
  author: "Meine Audio Team",
  version: "2.0.0",
  supportedSearchType: ["music"],
  cacheControl: "no-cache",

  getTopLists: async function () {
    var groups = [];
    if (isSignedIn()) {
      var forYouItems = [
        {
          id: "sp_foryou_mix",
          title: "Made For You · Daily Mix",
          description: "Tuyển tập cá nhân hóa trực tiếp từ tài khoản Spotify của bạn",
          coverImg: "https://i.scdn.co/image/ab67706f00000002d073e656e546e43bc387ad79"
        },
        {
          id: "sp_foryou_liked",
          title: "Liked Songs (Bài hát đã thích)",
          description: "Kho bài hát yêu thích trong thư viện Spotify của bạn",
          coverImg: "https://misc.scdn.co/liked-songs/liked-songs-640.png"
        },
        {
          id: "sp_foryou_discover",
          title: "Discover Weekly & Release Radar",
          description: "Khám phá bài hát mới hàng tuần theo gu nghe nhạc của bạn",
          coverImg: "https://i.scdn.co/image/ab67706f000000025ea54b91b073c2776b966e7b"
        },
        {
          id: "sp_foryou_repeat",
          title: "On Repeat (Nghe nhiều gần đây)",
          description: "Các ca khúc bạn phát lặp lại nhiều nhất gần đây trên Spotify",
          coverImg: "https://i.scdn.co/image/ab67706f000000029249b35f23fb596b6f006a15"
        }
      ];

      var personalPlaylists = await fetchUserPersonalizedPlaylists();
      for (var i = 0; i < personalPlaylists.length; i++) {
        forYouItems.push(personalPlaylists[i]);
      }

      groups.push({
        title: "Đề xuất cho bạn (For You)",
        data: forYouItems
      });
    }

    groups.push({
      title: "Spotify Việt Nam & Toàn Cầu",
      data: EDITORIAL_CHARTS
    });

    return groups;
  },

  getTopListDetail: async function (topListItem) {
    var id = String((topListItem && topListItem.id) || "37i9dQZEVXbLdGSmz6xilI");
    var cov = (topListItem && topListItem.coverImg) || "";
    var list = [];

    if (id.indexOf("sp_foryou_") === 0 && isSignedIn()) {
      list = await fetchUserForYouTracks(id);
      if (!list.length) {
        list = await fetchPlaylistTracks("37i9dQZEVXbLdGSmz6xilI", EDITORIAL_CHARTS[0].coverImg);
      }
    } else {
      list = await fetchPlaylistTracks(id, cov);
    }

    return { isEnd: true, musicList: list };
  },

  search: async function (query, page, type) {
    if (type && type !== "music") return { isEnd: true, data: [] };
    var q = cleanText(query);
    if (!q) return { isEnd: true, data: [] };
    var p = Math.max(1, Number(page || 1));
    var limit = 25;
    var offset = (p - 1) * limit;
    var out = [];
    var seen = {};

    // 1) Real Spotify Pathfinder GraphQL `searchDesktop`
    var pfData = await pathfinderQuery("searchDesktop", PF_HASHES.searchDesktop, {
      searchTerm: q,
      offset: offset,
      limit: limit,
      numberOfTopResults: 5,
      includeAudiobooks: false,
      includeArtistHasConcertsField: false,
      includePreReleases: false,
      includeLocalConcertsField: false
    });
    var pfTracks = (pfData && pfData.searchV2 && pfData.searchV2.tracksV2 && Array.isArray(pfData.searchV2.tracksV2.items))
      ? pfData.searchV2.tracksV2.items
      : [];
    for (var i = 0; i < pfTracks.length; i++) {
      var item = mapPathfinderTrack(pfTracks[i] && pfTracks[i].item && pfTracks[i].item.data, "Spotify", "");
      if (item && !seen[item.spotifyId]) {
        seen[item.spotifyId] = true;
        out.push(item);
      }
    }

    // 2) Spotify Web API `/v1/search?type=track` (exact Spotify results + `external_ids.isrc`)
    if (!out.length) {
      var apiData = await spotifyWebAPIGet("/search", {
        q: q,
        type: "track",
        limit: limit,
        offset: offset,
        market: "VN"
      });
      var apiItems = (apiData && apiData.tracks && Array.isArray(apiData.tracks.items)) ? apiData.tracks.items : [];
      for (var j = 0; j < apiItems.length; j++) {
        var mapped = mapWebAPITrack(apiItems[j], "Spotify", "");
        if (mapped && !seen[mapped.spotifyId]) {
          seen[mapped.spotifyId] = true;
          out.push(mapped);
        }
      }
    }

    return { isEnd: out.length < limit, data: out };
  },

  getMediaSource: async function (musicItem) {
    if (!musicItem) return null;
    var tid = extractSpotifyId(musicItem.spotifyId || musicItem.id || "");
    var isrc = cleanText(musicItem.isrc || "");
    var title = cleanText(musicItem.title || "");
    var artist = cleanText(musicItem.artist || "");
    var duration = Number(musicItem.duration || 0);

    if ((!isrc || duration <= 15) && tid) {
      var tr = await spotifyWebAPIGet("/tracks/" + encodeURIComponent(tid), { market: "VN" });
      if (tr) {
        if (!isrc && tr.external_ids && tr.external_ids.isrc) isrc = cleanText(tr.external_ids.isrc);
        if (duration <= 15 && tr.duration_ms) duration = Math.round(Number(tr.duration_ms) / 1000);
      }
    }

    // Return clean metadata payload (zero 30s previews) so Swift's SpotifyISRCBridgeResolver
    // resolves the verified full-length studio audio stream transparently.
    return {
      isrc: isrc,
      title: title,
      artist: artist,
      duration: duration,
      spotifyId: tid
    };
  },

  getLyric: async function (musicItem) {
    if (!musicItem || !isSignedIn()) return null;
    var tid = extractSpotifyId(musicItem.spotifyId || musicItem.id || "");
    if (!tid) return null;
    try {
      var res = await axios.get(SPCLIENT_LYRICS + encodeURIComponent(tid), {
        params: { format: "json", vocalRemoval: "false", market: "from_token" },
        headers: spHeaders(),
        timeout: 5500
      });
      var d = res.data;
      if (typeof d === "string") {
        try { d = JSON.parse(d); } catch (e) { return null; }
      }
      var lyr = d && d.lyrics;
      var lines = (lyr && Array.isArray(lyr.lines)) ? lyr.lines : [];
      var syncType = String((lyr && lyr.syncType) || "").toUpperCase();
      if (!lines.length || (syncType !== "SYLLABLE_SYNCED" && syncType !== "LINE_SYNCED")) return null;

      var out = [];
      for (var i = 0; i < lines.length; i++) {
        var ln = lines[i];
        var words = cleanText(ln && ln.words);
        if (!words) continue;
        var startMs = Number((ln && ln.startTimeMs) || 0);
        var lineTag = "[" + formatLrcTimestamp(startMs) + "]";
        if (syncType === "SYLLABLE_SYNCED" && Array.isArray(ln.syllables) && ln.syllables.length) {
          var chars = Array.from(words);
          var cursor = 0;
          var rendered = lineTag;
          var segs = 0;
          for (var j = 0; j < ln.syllables.length; j++) {
            var syl = ln.syllables[j];
            var n = Number((syl && syl.numChars) || 0);
            if (n > 0 && cursor < chars.length) {
              var end = Math.min(chars.length, cursor + n);
              rendered += "<" + formatLrcTimestamp((syl && syl.startTimeMs) || startMs) + ">" + chars.slice(cursor, end).join("");
              cursor = end;
              segs++;
            }
          }
          if (cursor < chars.length) rendered += chars.slice(cursor).join("");
          out.push(segs >= 2 ? rendered : (lineTag + words));
        } else {
          out.push(lineTag + words);
        }
      }
      if (out.length >= 2) return { rawLrc: out.join("\n") };
    } catch (e) {}
    return null;
  }
};
