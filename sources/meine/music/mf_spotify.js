"use strict";

var axios = require("axios");

var UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
var DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
var MIN_FULL_BYTES = 1200000;
var cachedSCClientId = null;
var spotifyCoverCache = {};
var ARTIST_NOISE_RE = /\b(?:official|topic|vevo|entertainment|channel|music|records|labels)\b/gi;
var UNWANTED_VARIANT_RE = /(?:^|\s)(remix|mix|vinahouse|karaoke|instrumental|off\s*vocal|cover|live|lofi|lo\s+fi|8d|nightcore|slowed|sped\s+up|speed\s+up|mashup|mash\s+up|bootleg|dj|edit|vip|acoustic|teaser|short\s+ver|reaction|nonstop|bass\s+boost|reverb)(?=$|\s)/g;

function cleanText(s) {
  return String(s || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

function normText(s) {
  return cleanText(s)
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .replace(/[^a-z0-9\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff]+/g, " ")
    .trim();
}

function tokenizeTrackWords(s) {
  var f = normText(s);
  if (!f) return [];
  return f.match(/[a-z0-9\u0400-\u04ff]+|[\u4e00-\u9fff]|[\u3040-\u30ff]+|[\uac00-\ud7af]+/g) || [];
}

function tokenSetF1(toksA, toksB) {
  if (!toksA.length || !toksB.length) return 0;
  var mapA = {}, mapB = {}, sizeA = 0, sizeB = 0, inter = 0, i;
  for (i = 0; i < toksA.length; i++) { if (!mapA[toksA[i]]) { mapA[toksA[i]] = 1; sizeA++; } }
  for (i = 0; i < toksB.length; i++) { if (!mapB[toksB[i]]) { mapB[toksB[i]] = 1; sizeB++; } }
  for (var k in mapA) { if (mapB[k]) inter++; }
  return (2 * inter) / (sizeA + sizeB);
}

function stripArtistNoise(raw) {
  var s = String(raw || "").replace(/\s*-\s*topic$/i, "").replace(/([a-z0-9])vevo$/i, "$1").replace(ARTIST_NOISE_RE, " ").replace(/\s+/g, " ").trim();
  if (/^(?:unknown(?:\s+artist)?|various(?:\s+artists)?|topic|official|vevo|entertainment|records|labels|channel|youtube(?:\s+music)?|soundcloud|music|n\/a|none|null|undefined)$/i.test(s)) return "";
  return s;
}

function splitArtistSegs(raw) {
  var cleaned = String(raw || "").replace(/&amp;/gi, "&").replace(/\s*(?:\bfeat\.?|\bft\.?|\bfeaturing|\bwith)\s+/gi, ",");
  var parts = cleaned.split(/[,&/;+|×]|\s+x\s+/i);
  var out = [];
  for (var i = 0; i < parts.length; i++) {
    var s = stripArtistNoise(parts[i]);
    if (!s) continue;
    var pm = /^([^(]+)\(([^)]+)\)\s*$/.exec(s);
    if (pm) {
      var b = stripArtistNoise(pm[1]), inn = stripArtistNoise(pm[2]);
      if (b) out.push(b);
      if (inn) out.push(inn);
    } else { out.push(s); }
  }
  return out;
}

function computeArtistOverlap(wantArtist, candArtist) {
  var tSegs = splitArtistSegs(wantArtist);
  if (!tSegs.length) return { required: false, overlap: 1.0 };
  var cSegs = splitArtistSegs(candArtist);
  if (!cSegs.length) return { required: true, overlap: 0.0 };
  var best = 0;
  for (var i = 0; i < tSegs.length; i++) {
    var tToks = tokenizeTrackWords(tSegs[i]);
    if (!tToks.length) continue;
    var tComp = tToks.join("");
    for (var j = 0; j < cSegs.length; j++) {
      var cToks = tokenizeTrackWords(cSegs[j]);
      if (!cToks.length) continue;
      if (tComp.length >= 4 && tComp === cToks.join("")) return { required: true, overlap: 1.0 };
      var f1 = tokenSetF1(tToks, cToks);
      if (f1 > best) best = f1;
    }
  }
  var fullF1 = tokenSetF1(tokenizeTrackWords(tSegs.join(" ")), tokenizeTrackWords(cSegs.join(" ")));
  if (fullF1 > best) best = fullF1;
  return { required: true, overlap: best };
}

function extractVariantSet(rawTitle) {
  var f = normText(rawTitle);
  var tags = {};
  if (!f) return tags;
  UNWANTED_VARIANT_RE.lastIndex = 0;
  var m;
  while ((m = UNWANTED_VARIANT_RE.exec(f)) !== null) {
    var norm = m[1].replace(/\s+/g, " ");
    if (norm === "lo fi") norm = "lofi";
    else if (norm === "speed up") norm = "sped up";
    else if (norm === "mash up") norm = "mashup";
    else if (norm === "offvocal") norm = "off vocal";
    tags[norm] = true;
  }
  return tags;
}

function stripTitleMeta(raw) {
  return cleanText(raw)
    .replace(/\s*[\(\[](?:official\s*(?:music\s*)?(?:video|mv|audio|lyric(?:s)?)|lyrics?\s*video|visualizer|hd|4k|320\s*kbps|lossless|flac|mv|audio)[^\)\]]*[\)\]]/gi, "")
    .replace(/\s*[\(\[](?:feat\.?|ft\.?|featuring|with|prod\.?\s*by)\b[^\)\]]*[\)\]]/gi, "")
    .replace(/\s*[\(\[](?:explicit|clean|original|album|single|standard|deluxe|bonus|remaster(?:ed)?)(?:\s+(?:ver\.?|version|edition|\d{4}))?[^\)\]]*[\)\]]/gi, "")
    .replace(/\s+(?:feat\.?|ft\.?|featuring)\s+.+$/i, "")
    .replace(/\s*\|\s*(?:official|mv|lyric|audio).*$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function computeTitleF1(wantTitle, candTitle, wantArtist) {
  var tToks = tokenizeTrackWords(stripTitleMeta(wantTitle));
  var cClean = stripTitleMeta(candTitle);
  var cToks = tokenizeTrackWords(cClean);
  if (!tToks.length || !cToks.length) return 0;
  function evalPair(a, b) {
    if (!a.length || !b.length) return 0;
    var ac = a.join(""), bc = b.join("");
    if (ac.length >= 4 && ac === bc) return 1.0;
    var f1 = tokenSetF1(a, b);
    if (a.length >= 2 && b.length > a.length) {
      if ((" " + b.join(" ") + " ").indexOf(" " + a.join(" ") + " ") < 0) f1 *= 0.72;
    }
    return f1;
  }
  var best = evalPair(tToks, cToks);
  if (wantArtist) {
    var parts = cClean.split(/\s+[-–—]\s+/);
    if (parts.length === 2) {
      if (computeArtistOverlap(wantArtist, parts[0]).overlap >= 0.6) best = Math.max(best, evalPair(tToks, tokenizeTrackWords(parts[1])));
      else if (computeArtistOverlap(wantArtist, parts[1]).overlap >= 0.6) best = Math.max(best, evalPair(tToks, tokenizeTrackWords(parts[0])));
    }
  }
  return best;
}

function verifyTrackIdentity4Gate(wantTitle, wantArtist, targetDur, candTitle, candArtist, candDur) {
  if (!wantTitle || !candTitle) return { ok: false, score: 0 };
  var wTags = extractVariantSet(wantTitle), cTags = extractVariantSet(candTitle);
  for (var tag in cTags) { if (!wTags[tag]) return { ok: false, score: 0 }; }
  var titleF1 = computeTitleF1(wantTitle, candTitle, wantArtist);
  if (titleF1 < 0.72) return { ok: false, score: 0 };
  var artCheck = computeArtistOverlap(wantArtist, candArtist);
  var effArt = artCheck.overlap;
  if (artCheck.required && effArt < 0.6) {
    var tp = stripTitleMeta(candTitle).split(/\s+[-–—]\s+/);
    if (tp.length === 2) {
      var la = computeArtistOverlap(wantArtist, tp[0]).overlap, ra = computeArtistOverlap(wantArtist, tp[1]).overlap;
      var bs = Math.max(la, ra);
      if (bs >= 0.6 && computeTitleF1(wantTitle, la >= ra ? tp[1] : tp[0], "") >= 0.72) effArt = bs;
    }
  }
  if (artCheck.required && effArt < 0.6) return { ok: false, score: 0 };
  var cDur = Number(candDur || 0), tDur = Number(targetDur || 0);
  if (cDur > 0 && cDur < 45) return { ok: false, score: 0 };
  if (tDur > 15 && cDur > 0 && Math.abs(cDur - tDur) > 12) return { ok: false, score: 0 };
  var score = Math.round(titleF1 * 70) + (artCheck.required ? Math.round(effArt * 30) : 12);
  if (tDur > 15 && cDur > 0) { var diff = Math.abs(cDur - tDur); score += diff <= 4 ? 24 : Math.max(0, 16 - diff); }
  return { ok: true, score: score };
}

function hdCover(u) {
  var s = String(u || "").trim().replace(/^http:\/\//i, "https://");
  if (!s) return "";
  s = s.replace(/\/\d+x\d+bb\.(jpg|png|webp)/i, "/600x600bb.$1");
  s = s.replace(/^https:\/\/image-cdn-[^/]+\.spotifycdn\.com\/image\//i, "https://i.scdn.co/image/");
  s = s.replace("ab67616d00001e02", "ab67616d0000b273");
  s = s.replace("ab67616d00004851", "ab67616d0000b273");
  return s;
}

function verifyAudioSize(url) {
  var u = String(url || "").trim();
  if (!u || !/^https?:\/\//i.test(u)) return false;
  if (u.indexOf("/preview/") >= 0 || u.indexOf("p.scdn.co/mp3-preview") >= 0) return false;
  return true;
}

async function getSCClientId() {
  try {
    if (typeof __nativeSoundCloudClientID === "function") {
      var n = __nativeSoundCloudClientID();
      if (n) { cachedSCClientId = String(n); return cachedSCClientId; }
    }
    if (typeof globalThis !== "undefined" && globalThis.__scClientId) {
      cachedSCClientId = String(globalThis.__scClientId);
      return cachedSCClientId;
    }
  } catch (e) {}
  if (cachedSCClientId) return cachedSCClientId;
  try {
    var htmlRes = await axios.get("https://soundcloud.com", { headers: { "User-Agent": DESKTOP_UA }, timeout: 5500 });
    var scripts = String(htmlRes.data || "").match(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"']+\.js/g) || [];
    var tail = scripts.slice(-4).reverse();
    for (var i = 0; i < tail.length; i++) {
      try {
        var jsRes = await axios.get(tail[i], { headers: { "User-Agent": DESKTOP_UA }, timeout: 4500 });
        var m = String(jsRes.data || "").match(/client_id\s*[:=]\s*["']([a-zA-Z0-9]{24,40})["']/);
        if (m && m[1]) { cachedSCClientId = m[1]; return cachedSCClientId; }
      } catch (e) {}
    }
  } catch (e) {}
  return null;
}

async function resolveViaSoundCloudFull(title, artist, targetDur) {
  var cid = await getSCClientId();
  if (!cid) return null;
  var q = cleanText(title + " " + artist);
  try {
    var res = await axios.get("https://api-v2.soundcloud.com/search/tracks", {
      params: { q: q, limit: 12, client_id: cid },
      headers: { "User-Agent": DESKTOP_UA },
      timeout: 6500
    });
    var col = (res.data && Array.isArray(res.data.collection)) ? res.data.collection : [];
    var best = null, bestScore = -999;
    for (var i = 0; i < col.length; i++) {
      var tr = col[i];
      if (!tr || tr.policy === "SNIP" || tr.monetization_model === "SUB_HIGH_TIER") continue;
      var durSec = Math.round(Number(tr.duration || 0) / 1000);
      if (durSec < 45 || durSec > 900) continue;
      var tcs = (tr.media && Array.isArray(tr.media.transcodings)) ? tr.media.transcodings : [];
      var pick = null;
      for (var j = 0; j < tcs.length; j++) {
        var tc = tcs[j];
        if (!tc || !tc.url || tc.url.indexOf("/preview/") >= 0) continue;
        if (String((tc.format && tc.format.mime_type) || "").indexOf("ogg") >= 0) continue;
        if (tc.format && tc.format.protocol === "progressive") { pick = tc; break; }
        if (!pick && tc.format && tc.format.protocol === "hls") pick = tc;
      }
      if (!pick) continue;
      var check = verifyTrackIdentity4Gate(title, artist, targetDur, tr.title || "", (tr.user && tr.user.username) || "", durSec);
      if (!check.ok) continue;
      if (check.score > bestScore) { bestScore = check.score; best = pick; }
    }
    if (!best || bestScore < 60) return null;
    var sep = best.url.indexOf("?") >= 0 ? "&" : "?";
    var sr = await axios.get(best.url + sep + "client_id=" + encodeURIComponent(cid), { headers: { "User-Agent": DESKTOP_UA }, timeout: 6000 });
    if (sr.data && sr.data.url && String(sr.data.url).indexOf("http") === 0) {
      return { url: String(sr.data.url), headers: { "User-Agent": DESKTOP_UA } };
    }
  } catch (e) {}
  return null;
}

async function fetchSpotifyTrackCover(trackId, fallbackCover) {
  if (!trackId) return fallbackCover;
  if (spotifyCoverCache[trackId]) return spotifyCoverCache[trackId];
  try {
    var r = await axios.get("https://open.spotify.com/oembed", {
      params: { url: "https://open.spotify.com/track/" + trackId },
      headers: { "User-Agent": DESKTOP_UA },
      timeout: 2200
    });
    var d = r.data;
    if (typeof d === "string") { try { d = JSON.parse(d); } catch (e) {} }
    var thumb = d && d.thumbnail_url ? hdCover(d.thumbnail_url) : "";
    if (thumb) {
      spotifyCoverCache[trackId] = thumb;
      return thumb;
    }
  } catch (e) {}
  return fallbackCover;
}

async function fetchSpotifyEmbedPlaylist(playlistId, fallbackCover) {
  try {
    var res = await axios.get("https://open.spotify.com/embed/playlist/" + encodeURIComponent(playlistId), {
      headers: { "User-Agent": DESKTOP_UA, "Accept-Language": "vi-VN,vi;q=0.9,en;q=0.8" },
      timeout: 5500
    });
    var html = String(res.data || "");
    var m = html.match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
    if (!m || !m[1]) return [];
    var data = JSON.parse(m[1]);
    var entity = data && data.props && data.props.pageProps && data.props.pageProps.state && data.props.pageProps.state.data && data.props.pageProps.state.data.entity;
    var tracks = (entity && Array.isArray(entity.trackList)) ? entity.trackList : [];
    var cover = fallbackCover;
    if (entity && entity.coverArt && Array.isArray(entity.coverArt.sources) && entity.coverArt.sources[0] && entity.coverArt.sources[0].url) {
      cover = entity.coverArt.sources[0].url;
    } else if (entity && entity.visualIdentity && Array.isArray(entity.visualIdentity.image) && entity.visualIdentity.image[0] && entity.visualIdentity.image[0].url) {
      cover = entity.visualIdentity.image[0].url;
    }
    cover = hdCover(cover) || fallbackCover;

    return tracks.map(function (tr, idx) {
      var uri = String(tr.uri || ("sp_" + playlistId + "_" + idx));
      var tid = uri.indexOf("spotify:track:") === 0 ? uri.replace("spotify:track:", "") : "";
      var idPart = tid || ("row_" + playlistId + "_" + idx);
      return {
        id: "sp_" + idPart,
        title: cleanText(tr.title || ""),
        artist: cleanText(String(tr.subtitle || "").replace(/\u00a0/g, " ")),
        album: cleanText((entity && entity.name) || "Spotify"),
        artwork: cover,
        duration: Math.round(Number(tr.duration || 0) / 1000)
      };
    }).filter(function (x) { return x.title; });
  } catch (e) { return []; }
}

module.exports = {
  platform: "Spotify",
  author: "Meine Audio Team",
  version: "1.0.0",
  supportedSearchType: ["music"],
  cacheControl: "no-cache",

  getTopLists: async function () {
    return [
      {
        title: "Spotify Việt Nam & Toàn Cầu",
        data: [
          {
            id: "37i9dQZEVXbLdGSmz6xilI",
            title: "Top 50 - Việt Nam",
            description: "Spotify Daily Top Songs Vietnam · Full Track 320k/FLAC (No Previews)",
            coverImg: "https://charts-images.scdn.co/assets/locale_en/regional/daily/region_vn_default.jpg"
          },
          {
            id: "37i9dQZEVXbK4fwx2r07XW",
            title: "Viral 50 - Việt Nam",
            description: "Các ca khúc lan truyền nhanh nhất tại Việt Nam trên Spotify",
            coverImg: "https://charts-images.scdn.co/assets/locale_en/viral/daily/region_vn_default.jpg"
          },
          {
            id: "37i9dQZF1DX0F4i7Q9pshJ",
            title: "Hot Hits Vietnam",
            description: "Những ca khúc V-Pop & quốc tế hot nhất Việt Nam",
            coverImg: "https://charts-images.scdn.co/assets/locale_en/regional/daily/region_vn_default.jpg"
          },
          {
            id: "37i9dQZEVXbMDoHDwVN2tF",
            title: "Top 50 - Global",
            description: "Spotify Daily Top 50 Worldwide · Full Track 320k/FLAC",
            coverImg: "https://charts-images.scdn.co/assets/locale_en/regional/daily/region_global_default.jpg"
          },
          {
            id: "37i9dQZEVXbLiRSasKsNU9",
            title: "Viral 50 - Global",
            description: "Top 50 Viral Toàn Cầu · Full Track",
            coverImg: "https://charts-images.scdn.co/assets/locale_en/viral/daily/region_global_default.jpg"
          }
        ]
      }
    ];
  },

  getTopListDetail: async function (topListItem) {
    var pid = (topListItem && topListItem.id) || "37i9dQZEVXbLdGSmz6xilI";
    var cov = (topListItem && topListItem.coverImg) || "https://charts-images.scdn.co/assets/locale_en/regional/daily/region_vn_default.jpg";
    var list = await fetchSpotifyEmbedPlaylist(pid, cov);
    if (!list.length) {
      try {
        var r = await axios.get("https://rss.applemarketingtools.com/api/v2/vn/music/most-played/50/songs.json", { headers: { "User-Agent": UA }, timeout: 6500 });
        var rows = (r.data && r.data.feed && r.data.feed.results) || [];
        list = rows.map(function (x) {
          return { id: "sp_fb_" + x.id, title: cleanText(x.name), artist: cleanText(x.artistName), album: cleanText(x.collectionName || "Spotify"), artwork: hdCover(x.artworkUrl100), duration: 0 };
        });
      } catch (e) {}
    }
    return { isEnd: true, musicList: list };
  },

  search: async function (query, page, type) {
    if (type && type !== "music") return { isEnd: true, data: [] };
    var q = cleanText(query);
    if (!q) return { isEnd: true, data: [] };
    var p = Number(page || 1);
    var limit = 25;
    var offset = (p - 1) * limit;
    var out = [], seen = {};

    try {
      var res = await axios.get("https://itunes.apple.com/search", {
        params: { term: q, country: "vn", media: "music", entity: "song", limit: limit, offset: offset },
        headers: { "User-Agent": UA },
        timeout: 8000
      });
      var d = res.data;
      if (typeof d === "string") { try { d = JSON.parse(d.trim()); } catch (e) {} }
      var rows = (d && Array.isArray(d.results)) ? d.results : [];
      rows.forEach(function (r) {
        var k = normText(r.trackName) + "|" + normText(r.artistName);
        if (!r.trackName || seen[k]) return;
        seen[k] = true;
        out.push({
          id: "sp_it_" + String(r.trackId || ""),
          title: cleanText(r.trackName || ""),
          artist: cleanText(r.artistName || ""),
          album: cleanText(r.collectionName || ""),
          artwork: hdCover(r.artworkUrl100 || r.artworkUrl60 || ""),
          duration: Math.round(Number(r.trackTimeMillis || 0) / 1000)
        });
      });
    } catch (e) {}

    if (out.length < 10) {
      try {
        var dz = await axios.get("https://api.deezer.com/search", { params: { q: q, index: offset, limit: limit }, headers: { "User-Agent": UA }, timeout: 6500 });
        var drows = (dz.data && Array.isArray(dz.data.data)) ? dz.data.data : [];
        drows.forEach(function (it) {
          var t = cleanText(it.title || ""), a = cleanText((it.artist && it.artist.name) || "");
          var k = normText(t) + "|" + normText(a);
          if (!t || seen[k]) return;
          seen[k] = true;
          out.push({
            id: "sp_dz_" + String(it.id || ""),
            title: t,
            artist: a,
            album: cleanText((it.album && it.album.title) || ""),
            artwork: (it.album && (it.album.cover_big || it.album.cover_medium)) || "",
            duration: Number(it.duration || 0)
          });
        });
      } catch (e2) {}
    }
    return { isEnd: out.length < limit, data: out };
  },

  getMediaSource: async function (musicItem) {
    if (!musicItem) return null;
    var title = cleanText(musicItem.title || "");
    var artist = cleanText(musicItem.artist || "");
    var dur = Number(musicItem.duration || 0);

    var sc = await resolveViaSoundCloudFull(title, artist, dur);
    if (sc) return sc;

    return null;
  },

  getLyric: async function (musicItem) {
    if (!musicItem) return null;
    try {
      var lr = await axios.get("https://api.lrc.cx/jsonapi", {
        params: { title: cleanText(musicItem.title || ""), artist: cleanText(musicItem.artist || ""), duration: Number(musicItem.duration || 0) || undefined },
        headers: { "User-Agent": UA },
        timeout: 6000
      });
      var ld = lr.data;
      if (Array.isArray(ld) && ld[0] && (ld[0].lrc_ttml || ld[0].lrc)) return { rawLrc: String(ld[0].lrc_ttml || ld[0].lrc) };
      if (typeof ld === "string" && ld.trim().length > 15) return { rawLrc: ld.trim() };
      if (ld && typeof ld === "object") {
        var lrc = ld.lrc_ttml || ld.ttml || ld.richSyncedLyrics || ld.yrc || ld.krc || ld.qrc || ld.elrc || ld.syncedLyrics || ld.lrc || ld.plainLyrics || "";
        if (lrc) return { rawLrc: String(lrc) };
      }
    } catch (e) {}
    return null;
  }
};
