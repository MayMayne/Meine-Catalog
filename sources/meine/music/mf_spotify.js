"use strict";

var axios = require("axios");

var UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
var DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
var MIN_FULL_BYTES = 1200000;
var cachedSCClientId = null;
var spotifyCoverCache = {};
var ARTIST_NOISE_RE = /\b(?:official|topic|vevo|entertainment|channel|music|records|labels)\b/gi;
var UNWANTED_VARIANT_RE = /(?:^|\s)(remix|rmx|mix|vinahouse|karaoke|instrumental|off\s*vocal|cover|live|lofi|lo\s+fi|8d|nightcore|slowed|slow|sped\s+up|speed\s+up|speedup|spedup|mashup|mash\s+up|mash|bootleg|dj|edit|vip|acoustic|teaser|short\s+ver|reaction|nonstop|bass\s+boost|reverb|piano|guitar|beat|khong\s+loi|nhac\s+nen|che|parody|tiktok|1\s+hour|download|bgm|ost|ai|ver\s+2)(?=$|\s)/g;
var VN_DIACRITIC_RE = /[\u00c0-\u024f\u1e00-\u1eff]/;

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
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[đĐ]/g, "d")
    .toLowerCase()
    .replace(/[^a-z0-9\u4e00-\u9fff\u3040-\u30ff\uac00-\ud7af\u0400-\u04ff]+/g, " ")
    .trim();
}

function stableContentHash(title, artist) {
  var key = normText(title) + "|" + normText(artist);
  var h1 = 0x811c9dc5, h2 = 0x9e3779b9;
  for (var i = 0; i < key.length; i++) {
    var c = key.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= (c + i);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return ("00000000" + (h1 >>> 0).toString(16)).slice(-8) + ("00000000" + (h2 >>> 0).toString(16)).slice(-8);
}

function normVnAccented(s) {
  return cleanText(s)
    .normalize("NFKC")
    .toLowerCase()
    .replace(/òa/g, "oà").replace(/óa/g, "oá").replace(/ỏa/g, "oả").replace(/õa/g, "oã").replace(/ọa/g, "oạ")
    .replace(/òe/g, "oè").replace(/óe/g, "oé").replace(/ỏe/g, "oẻ").replace(/õe/g, "oẽ").replace(/ọe/g, "oẹ")
    .replace(/ùy/g, "uỳ").replace(/úy/g, "uý").replace(/ủy/g, "uỷ").replace(/ũy/g, "uỹ").replace(/ụy/g, "uỵ");
}

function tokenizeAccentedWords(s) {
  var f = normVnAccented(s);
  if (!f) return [];
  return f.match(/[a-z0-9\u00c0-\u024f\u1e00-\u1eff\u0400-\u04ff]+|[\u4e00-\u9fff]|[\u3040-\u30ff]+|[\uac00-\ud7af]+/g) || [];
}

function computeVnDiacriticMismatchCount(rawA, rawB) {
  var aNorm = normVnAccented(rawA);
  var bNorm = normVnAccented(rawB);
  if (!VN_DIACRITIC_RE.test(aNorm) || !VN_DIACRITIC_RE.test(bNorm)) return { mismatches: 0, matched: 0 };
  var aWords = tokenizeAccentedWords(aNorm);
  var bWords = tokenizeAccentedWords(bNorm);
  var aMap = {}, bMap = {}, i, fk;
  for (i = 0; i < aWords.length; i++) {
    fk = normText(aWords[i]);
    if (!fk) continue;
    if (!aMap[fk]) aMap[fk] = {};
    aMap[fk][aWords[i]] = true;
  }
  for (i = 0; i < bWords.length; i++) {
    fk = normText(bWords[i]);
    if (!fk) continue;
    if (!bMap[fk]) bMap[fk] = {};
    bMap[fk][bWords[i]] = true;
  }
  var mismatches = 0, matched = 0;
  for (var k in aMap) {
    if (!bMap[k]) continue;
    matched++;
    var same = false;
    for (var aw in aMap[k]) {
      if (bMap[k][aw]) { same = true; break; }
    }
    if (!same) mismatches++;
  }
  return { mismatches: mismatches, matched: matched };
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
    else if (norm === "rmx") norm = "remix";
    else if (norm === "speed up" || norm === "speedup" || norm === "spedup") norm = "sped up";
    else if (norm === "slow") norm = "slowed";
    else if (norm === "mash up" || norm === "mash") norm = "mashup";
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
  var tClean = stripTitleMeta(wantTitle);
  var tToks = tokenizeTrackWords(tClean);
  var cClean = stripTitleMeta(candTitle);
  var cToks = tokenizeTrackWords(cClean);
  if (!tToks.length || !cToks.length) return 0;
  function evalPair(a, b, aRaw, bRaw) {
    if (!a.length || !b.length) return 0;
    var ac = a.join(""), bc = b.join("");
    var f1 = (ac.length >= 4 && ac === bc) ? 1.0 : tokenSetF1(a, b);
    if (a.length >= 2 && b.length > a.length) {
      if ((" " + b.join(" ") + " ").indexOf(" " + a.join(" ") + " ") < 0) f1 *= 0.72;
    }
    var vn = computeVnDiacriticMismatchCount(aRaw, bRaw);
    if (vn.mismatches > 0 && vn.matched > 0) {
      f1 = Math.max(0, f1 * (1 - (vn.mismatches * 0.85) / Math.max(1, vn.matched)));
    }
    return f1;
  }
  var best = evalPair(tToks, cToks, tClean, cClean);
  if (wantArtist) {
    var parts = cClean.split(/\s+[-–—]\s+/);
    if (parts.length === 2) {
      if (computeArtistOverlap(wantArtist, parts[0]).overlap >= 0.6) best = Math.max(best, evalPair(tToks, tokenizeTrackWords(parts[1]), tClean, parts[1]));
      else if (computeArtistOverlap(wantArtist, parts[1]).overlap >= 0.6) best = Math.max(best, evalPair(tToks, tokenizeTrackWords(parts[0]), tClean, parts[0]));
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
  var uploaderWaived = false;
  if (artCheck.required && effArt < 0.6) {
    var tp = stripTitleMeta(candTitle).split(/\s+[-–—]\s+/);
    if (tp.length === 2) {
      var la = computeArtistOverlap(wantArtist, tp[0]).overlap, ra = computeArtistOverlap(wantArtist, tp[1]).overlap;
      var bs = Math.max(la, ra);
      var otherTitle = la >= ra ? tp[1] : tp[0];
      var otherF1 = computeTitleF1(wantTitle, otherTitle, "");
      var otherVn = computeVnDiacriticMismatchCount(stripTitleMeta(wantTitle), otherTitle);
      if (bs >= 0.75 && otherF1 >= 0.92 && otherVn.mismatches === 0) {
        effArt = bs;
        uploaderWaived = true;
      }
    }
  }
  if (artCheck.required && effArt < 0.6) return { ok: false, score: 0 };
  var cDur = Number(candDur || 0), tDur = Number(targetDur || 0);
  if (cDur > 0 && cDur < 45) return { ok: false, score: 0 };
  if (tDur > 15 && cDur > 0 && Math.abs(cDur - tDur) > 12) return { ok: false, score: 0 };
  var vnCheck = computeVnDiacriticMismatchCount(stripTitleMeta(wantTitle), stripTitleMeta(candTitle));
  var score = Math.round(titleF1 * 70) + (artCheck.required ? Math.round(effArt * 30) : 12) - vnCheck.mismatches * 18 - (uploaderWaived ? 8 : 0);
  if (tDur > 15 && cDur > 0) { var diff = Math.abs(cDur - tDur); score += diff <= 4 ? 24 : Math.max(0, 16 - diff); }
  return { ok: true, score: Math.max(0, score) };
}

function pickValidSCTranscoding(tr) {
  if (!tr || tr.policy === "SNIP" || tr.monetization_model === "SUB_HIGH_TIER") return null;
  var tcs = (tr.media && Array.isArray(tr.media.transcodings)) ? tr.media.transcodings : [];
  var hlsMp4 = null;
  for (var j = 0; j < tcs.length; j++) {
    var tc = tcs[j];
    if (!tc || !tc.url || tc.snipped) continue;
    var uLow = String(tc.url).toLowerCase();
    if (uLow.indexOf("/preview/") >= 0 || uLow.indexOf("encrypted") >= 0) continue;
    var proto = String((tc.format && tc.format.protocol) || "").toLowerCase();
    var mime = String((tc.format && tc.format.mime_type) || "").toLowerCase();
    if (proto.indexOf("encrypted") >= 0 || mime.indexOf("ogg") >= 0 || mime.indexOf("opus") >= 0) continue;
    if (proto === "progressive") return tc;
    if (!hlsMp4 && proto === "hls" && mime.indexOf("audio/mp4") >= 0 && mime.indexOf("mpegurl") < 0) hlsMp4 = tc;
  }
  return hlsMp4;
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

async function hydrateAppleDurations(rows, country) {
  var ids = [];
  for (var i = 0; i < rows.length; i++) {
    var rawId = String((rows[i] && rows[i].id) || "").replace(/\D+/g, "");
    if (rawId) ids.push(rawId);
  }
  if (!ids.length) return {};
  try {
    var lr = await axios.get("https://itunes.apple.com/lookup", {
      params: { id: ids.join(","), country: country || "vn", entity: "song" },
      headers: { "User-Agent": UA },
      timeout: 3500
    });
    var ld = lr.data;
    if (typeof ld === "string") { try { ld = JSON.parse(ld.trim()); } catch (e) {} }
    var res = (ld && Array.isArray(ld.results)) ? ld.results : [];
    var map = {};
    for (var j = 0; j < res.length; j++) {
      var it = res[j];
      if (!it || !it.trackId) continue;
      map[String(it.trackId)] = {
        duration: Math.round(Number(it.trackTimeMillis || 0) / 1000),
        album: cleanText(it.collectionName || "")
      };
    }
    return map;
  } catch (e) {
    return {};
  }
}

async function resolveITunesDuration(title, artist) {
  var term = cleanText(title + " " + artist);
  if (!term) return 0;
  try {
    var sr = await axios.get("https://itunes.apple.com/search", {
      params: { term: term, country: "vn", media: "music", entity: "song", limit: 5 },
      headers: { "User-Agent": UA },
      timeout: 2200
    });
    var sd = sr.data;
    if (typeof sd === "string") { try { sd = JSON.parse(sd.trim()); } catch (e) {} }
    var srows = (sd && Array.isArray(sd.results)) ? sd.results : [];
    for (var j = 0; j < srows.length; j++) {
      var r = srows[j];
      var sec = Math.round(Number((r && r.trackTimeMillis) || 0) / 1000);
      if (sec < 45 || sec > 900) continue;
      if (verifyTrackIdentity4Gate(title, artist, 0, r.trackName || "", r.artistName || "", sec).ok) return sec;
    }
  } catch (e) {}
  return 0;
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
      var pick = pickValidSCTranscoding(tr);
      if (!pick) continue;
      var durSec = Math.round(Number(tr.duration || 0) / 1000);
      if (durSec < 45 || durSec > 900) continue;
      var candTitle = cleanText(tr.title || "");
      var candArtist = cleanText((tr.user && tr.user.username) || "");
      var check = verifyTrackIdentity4Gate(title, artist, targetDur, candTitle, candArtist, durSec);
      if (!check.ok) continue;
      if (check.score > bestScore) {
        bestScore = check.score;
        best = { tc: pick, title: candTitle, artist: candArtist, duration: durSec };
      }
    }
    if (!best || bestScore < 60) return null;
    var sep = best.tc.url.indexOf("?") >= 0 ? "&" : "?";
    var sr = await axios.get(best.tc.url + sep + "client_id=" + encodeURIComponent(cid), { headers: { "User-Agent": DESKTOP_UA }, timeout: 6000 });
    if (sr.data && sr.data.url && String(sr.data.url).indexOf("http") === 0) {
      return {
        url: String(sr.data.url),
        headers: { "User-Agent": DESKTOP_UA },
        matchedTitle: best.title,
        matchedArtist: best.artist,
        matchedDuration: best.duration
      };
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

    return tracks.map(function (tr) {
      var title = cleanText(tr.title || "");
      var artist = cleanText(String(tr.subtitle || "").replace(/\u00a0/g, " "));
      var uri = String(tr.uri || "");
      var tid = uri.indexOf("spotify:track:") === 0 ? uri.replace("spotify:track:", "") : String(tr.id || "").trim();
      var idPart = tid || ("h_" + stableContentHash(title, artist));
      var rawDur = Number(tr.duration || 0);
      var durSec = rawDur > 10000 ? Math.round(rawDur / 1000) : Math.round(rawDur);
      return {
        id: "sp_" + idPart,
        title: title,
        artist: artist,
        album: cleanText((entity && entity.name) || "Spotify"),
        artwork: cover,
        duration: durSec
      };
    }).filter(function (x) { return x.title; });
  } catch (e) { return []; }
}

module.exports = {
  platform: "Spotify",
  author: "Meine Audio Team",
  version: "1.0.3",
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
        var metaMap = rows.length ? await hydrateAppleDurations(rows, "vn") : {};
        list = rows.map(function (x) {
          var t = cleanText(x.name || ""), a = cleanText(x.artistName || "");
          var rid = String(x.id || "").trim();
          var extra = metaMap[rid] || {};
          var rawDur = Number(x.duration || x.trackTimeMillis || 0);
          var parsedDur = rawDur > 10000 ? Math.round(rawDur / 1000) : Math.round(rawDur);
          return {
            id: "sp_fb_" + (rid || ("h_" + stableContentHash(t, a))),
            title: t,
            artist: a,
            album: cleanText(x.collectionName || extra.album || "Spotify"),
            artwork: hdCover(x.artworkUrl100),
            duration: Number(extra.duration || parsedDur || 0)
          };
        }).filter(function (x) { return x.title; });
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
        var t = cleanText(r.trackName || ""), a = cleanText(r.artistName || "");
        var k = normText(t) + "|" + normText(a);
        if (!t || seen[k]) return;
        seen[k] = true;
        out.push({
          id: "sp_it_" + (String(r.trackId || "").trim() || ("h_" + stableContentHash(t, a))),
          title: t,
          artist: a,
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
            id: "sp_dz_" + (String(it.id || "").trim() || ("h_" + stableContentHash(t, a))),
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
    if (dur <= 15) {
      dur = await resolveITunesDuration(title, artist);
    }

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
