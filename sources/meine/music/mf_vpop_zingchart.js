"use strict";

var axios = require("axios");

var UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
var DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
var MIN_FULL_BYTES = 1200000;
var cachedSCClientId = null;
var ARTIST_NOISE_RE = /\b(?:official|topic|vevo|entertainment|channel|music|records|labels)\b/gi;
var UNWANTED_VARIANT_RE = /(?:^|\s)(remix|rmx|mix|vinahouse|karaoke|instrumental|off\s*vocal|cover|live|lofi|lo\s+fi|8d|nightcore|slowed|slow|sped\s+up|speed\s+up|speedup|spedup|mashup|mash\s+up|mash|bootleg|dj|edit|vip|acoustic|teaser|short\s+ver|reaction|nonstop|bass\s+boost|reverb|piano|guitar|beat|khong\s+loi|nhac\s+nen|che|parody|tiktok|1\s+hour|download|bgm|ost|ai|ver\s+2)(?=$|\s)/g;
var VN_DIACRITIC_RE = /[\u00c0-\u024f\u1e00-\u1eff]/;

function cleanText(s) {
  return String(s || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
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
  var s = String(raw || "")
    .replace(/\s*-\s*topic$/i, "")
    .replace(/([a-z0-9])vevo$/i, "$1")
    .replace(ARTIST_NOISE_RE, " ")
    .replace(/\s+/g, " ")
    .trim();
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
      var b = stripArtistNoise(pm[1]);
      var inn = stripArtistNoise(pm[2]);
      if (b) out.push(b);
      if (inn) out.push(inn);
    } else {
      out.push(s);
    }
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
      if (computeArtistOverlap(wantArtist, parts[0]).overlap >= 0.6) {
        best = Math.max(best, evalPair(tToks, tokenizeTrackWords(parts[1]), tClean, parts[1]));
      } else if (computeArtistOverlap(wantArtist, parts[1]).overlap >= 0.6) {
        best = Math.max(best, evalPair(tToks, tokenizeTrackWords(parts[0]), tClean, parts[0]));
      }
    }
  }
  return best;
}

function verifyTrackIdentity4Gate(wantTitle, wantArtist, targetDur, candTitle, candArtist, candDur) {
  if (!wantTitle || !candTitle) return { ok: false, score: 0 };
  var wTags = extractVariantSet(wantTitle);
  var cTags = extractVariantSet(candTitle);
  for (var tag in cTags) {
    if (!wTags[tag]) return { ok: false, score: 0 };
  }
  var titleF1 = computeTitleF1(wantTitle, candTitle, wantArtist);
  if (titleF1 < 0.72) return { ok: false, score: 0 };
  var artCheck = computeArtistOverlap(wantArtist, candArtist);
  var effectiveArtistOverlap = artCheck.overlap;
  var uploaderWaived = false;
  if (artCheck.required && effectiveArtistOverlap < 0.6) {
    var titleParts = stripTitleMeta(candTitle).split(/\s+[-–—]\s+/);
    if (titleParts.length === 2) {
      var leftArt = computeArtistOverlap(wantArtist, titleParts[0]).overlap;
      var rightArt = computeArtistOverlap(wantArtist, titleParts[1]).overlap;
      var bestSide = Math.max(leftArt, rightArt);
      var otherTitle = leftArt >= rightArt ? titleParts[1] : titleParts[0];
      var otherF1 = computeTitleF1(wantTitle, otherTitle, "");
      var otherVn = computeVnDiacriticMismatchCount(stripTitleMeta(wantTitle), otherTitle);
      if (bestSide >= 0.75 && otherF1 >= 0.92 && otherVn.mismatches === 0) {
        effectiveArtistOverlap = bestSide;
        uploaderWaived = true;
      }
    }
  }
  if (artCheck.required && effectiveArtistOverlap < 0.6) return { ok: false, score: 0 };
  var cDur = Number(candDur || 0);
  var tDur = Number(targetDur || 0);
  if (cDur > 0 && cDur < 45) return { ok: false, score: 0 };
  if (tDur > 15 && cDur > 0 && Math.abs(cDur - tDur) > 12) return { ok: false, score: 0 };
  var vnCheck = computeVnDiacriticMismatchCount(stripTitleMeta(wantTitle), stripTitleMeta(candTitle));
  var score = Math.round(titleF1 * 70) + (artCheck.required ? Math.round(effectiveArtistOverlap * 30) : 12) - vnCheck.mismatches * 18 - (uploaderWaived ? 8 : 0);
  if (tDur > 15 && cDur > 0) {
    var diff = Math.abs(cDur - tDur);
    score += diff <= 4 ? 24 : Math.max(0, 16 - diff);
  }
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

function upgradeZingCover(url) {
  var u = String(url || "").trim();
  if (!u) return "";
  if (u.indexOf("//") === 0) u = "https:" + u;
  else if (u.indexOf("http://") === 0) u = u.replace("http://", "https://");
  else if (u.indexOf("http") !== 0) u = "https://photo-resize-zmp3.zmdcdn.me/" + u.replace(/^\/+/, "");
  return u.replace(/\/w\d+_r1x1_/g, "/w600_r1x1_").replace(/\/w\d+\//g, "/w600/");
}

function upgradeAppleCover(url) {
  var u = String(url || "").trim();
  if (!u) return "";
  return u.replace(/\/\d+x\d+bb\.(jpg|png|webp)/i, "/600x600bb.$1");
}

function upgradeNetEaseCover(url) {
  var u = String(url || "").trim().replace(/^http:\/\//i, "https://");
  if (!u) return "";
  if (u.indexOf("?") < 0) return u + "?param=500y500";
  return u;
}

function upgradeSCCover(url) {
  var u = String(url || "").trim();
  if (!u) return "";
  return u.replace("-large.", "-t500x500.").replace("-t200x200.", "-t500x500.").replace("-badge.", "-t500x500.");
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
      if (n) {
        cachedSCClientId = String(n);
        return cachedSCClientId;
      }
    }
    if (typeof globalThis !== "undefined" && globalThis.__scClientId) {
      cachedSCClientId = String(globalThis.__scClientId);
      return cachedSCClientId;
    }
  } catch (e) {}
  if (cachedSCClientId) return cachedSCClientId;
  try {
    var htmlRes = await axios.get("https://soundcloud.com", { headers: { "User-Agent": DESKTOP_UA }, timeout: 5500 });
    var html = String(htmlRes.data || "");
    var scripts = html.match(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"']+\.js/g) || [];
    var tail = scripts.slice(-4).reverse();
    for (var i = 0; i < tail.length; i++) {
      try {
        var jsRes = await axios.get(tail[i], { headers: { "User-Agent": DESKTOP_UA }, timeout: 4500 });
        var m = String(jsRes.data || "").match(/client_id\s*[:=]\s*["']([a-zA-Z0-9]{24,40})["']/);
        if (m && m[1]) {
          cachedSCClientId = m[1];
          return cachedSCClientId;
        }
      } catch (e) {}
    }
  } catch (e) {}
  return null;
}

async function searchNetEaseSongs(query, limit) {
  try {
    var res = await axios.post(
      "https://music.163.com/api/cloudsearch/pc",
      "s=" + encodeURIComponent(query) + "&type=1&offset=0&limit=" + (limit || 10),
      {
        headers: {
          "User-Agent": UA,
          "Referer": "https://music.163.com/",
          "Content-Type": "application/x-www-form-urlencoded"
        },
        timeout: 6500
      }
    );
    var d = res.data;
    if (typeof d === "string") { try { d = JSON.parse(d.trim()); } catch (e) {} }
    var raw = (d && d.result && Array.isArray(d.result.songs)) ? d.result.songs : [];
    return raw.map(function (s) {
      return {
        id: s.id,
        name: s.name,
        artists: s.ar || s.artists || [],
        album: s.al || s.album || {},
        duration: s.dt || s.duration || 0
      };
    });
  } catch (e) {
    return [];
  }
}

function verifyAudioSize(url) {
  var u = String(url || "").trim();
  if (!u || !/^https?:\/\//i.test(u) || u.indexOf("/preview/") >= 0) return false;
  return true;
}

async function resolveSoundCloudStrictFull(title, artist, targetDur) {
  var cid = await getSCClientId();
  if (!cid) return null;
  var queries = [];
  var fullQ = cleanText((title || "") + " " + (artist || ""));
  if (fullQ) queries.push(fullQ);
  if (title && cleanText(title) !== fullQ) queries.push(cleanText(title));

  for (var qi = 0; qi < queries.length; qi++) {
    try {
      var res = await axios.get("https://api-v2.soundcloud.com/search/tracks", {
        params: { q: queries[qi], limit: 14, client_id: cid },
        headers: { "User-Agent": DESKTOP_UA },
        timeout: 6500
      });
      var col = (res.data && Array.isArray(res.data.collection)) ? res.data.collection : [];
      var best = null;
      var bestScore = -999;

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

      if (best && bestScore >= 60) {
        var sep = best.tc.url.indexOf("?") >= 0 ? "&" : "?";
        var sr = await axios.get(best.tc.url + sep + "client_id=" + encodeURIComponent(cid), {
          headers: { "User-Agent": DESKTOP_UA },
          timeout: 6000
        });
        if (sr.data && sr.data.url && String(sr.data.url).indexOf("http") === 0) {
          return {
            url: String(sr.data.url),
            headers: { "User-Agent": DESKTOP_UA },
            matchedTitle: best.title,
            matchedArtist: best.artist,
            matchedDuration: best.duration
          };
        }
      }
    } catch (e) {}
  }
  return null;
}

async function fetchZingChartTop100() {
  var res = await axios.get("https://mp3.zing.vn/xhr/chart-realtime", {
    params: { songId: 0, videoId: 0, albumId: 0, chart: "song", time: -1 },
    headers: { "User-Agent": UA, "Referer": "https://zingmp3.vn/" },
    timeout: 8000
  });
  var songs = (res.data && res.data.data && Array.isArray(res.data.data.song)) ? res.data.data.song : [];
  return songs.map(function (s) {
    var t = cleanText(s.title || s.name || "");
    var a = cleanText(s.artists_names || (s.performer || "V-Pop"));
    var nativeId = String(s.id || s.code || "").trim();
    return {
      id: "zing_" + (nativeId || ("h_" + stableContentHash(t, a))),
      title: t,
      artist: a,
      album: cleanText((s.album && s.album.title) || "BXH #zingchart Top 100"),
      artwork: upgradeZingCover(s.thumbnail || (s.album && s.album.thumbnail) || ""),
      duration: Number(s.duration || 0),
      _zingLrc: s.lyric || s.lyricLink || "",
      _src: "zing"
    };
  }).filter(function (x) { return x.title; });
}

async function fetchAppleTopVN() {
  var res = await axios.get("https://rss.applemarketingtools.com/api/v2/vn/music/most-played/50/songs.json", {
    headers: { "User-Agent": UA },
    timeout: 8000
  });
  var rows = (res.data && res.data.feed && Array.isArray(res.data.feed.results)) ? res.data.feed.results : [];
  var metaMap = rows.length ? await hydrateAppleDurations(rows, "vn") : {};
  return rows.map(function (r) {
    var t = cleanText(r.name || "");
    var a = cleanText(r.artistName || "V-Pop");
    var rid = String(r.id || "").trim();
    var extra = metaMap[rid] || {};
    var rawDur = Number(r.duration || r.trackTimeMillis || 0);
    var parsedDur = rawDur > 10000 ? Math.round(rawDur / 1000) : Math.round(rawDur);
    return {
      id: "applevn_" + (rid || ("h_" + stableContentHash(t, a))),
      title: t,
      artist: a,
      album: cleanText(r.collectionName || extra.album || "Top 50 Apple Music Việt Nam"),
      artwork: upgradeAppleCover(r.artworkUrl100 || ""),
      duration: Number(extra.duration || parsedDur || 0),
      _src: "apple"
    };
  }).filter(function (x) { return x.title; });
}

async function fetchSCVietnamPlaylist(query, albumLabel) {
  var cid = await getSCClientId();
  if (!cid) return [];
  var res = await axios.get("https://api-v2.soundcloud.com/search/tracks", {
    params: { q: query, limit: 35, client_id: cid },
    headers: { "User-Agent": DESKTOP_UA },
    timeout: 7500
  });
  var col = (res.data && Array.isArray(res.data.collection)) ? res.data.collection : [];
  var out = [];
  for (var i = 0; i < col.length; i++) {
    var tr = col[i];
    var pick = pickValidSCTranscoding(tr);
    if (!pick) continue;
    var durSec = Math.round(Number(tr.duration || 0) / 1000);
    if (durSec < 90 || durSec > 600) continue;
    out.push({
      id: "sc_" + String(tr.id),
      title: cleanText(tr.title),
      artist: cleanText((tr.user && tr.user.username) || "V-Pop"),
      album: albumLabel,
      artwork: upgradeSCCover(tr.artwork_url || (tr.user && tr.user.avatar_url) || ""),
      duration: durSec,
      _scTranscode: pick.url,
      _src: "sc"
    });
  }
  return out;
}

module.exports = {
  platform: "BXH Nhạc Việt · ZingChart",
  author: "Meine Audio Team",
  version: "1.0.2",
  supportedSearchType: ["music"],
  cacheControl: "no-cache",

  getTopLists: async function () {
    return [
      {
        title: "Bảng Xếp Hạng Việt Nam",
        data: [
          {
            id: "zing_vn_100",
            title: "#zingchart Top 100 Việt Nam",
            description: "100 bài hát thịnh hành nhất Việt Nam cập nhật theo thời gian thực · Full Track 320k/FLAC",
            coverImg: "https://photo-zmp3.zmdcdn.me/cover/3/2/a/3/32a35f4d26ee56366397c09953f6c269.jpg"
          },
          {
            id: "apple_vn_50",
            title: "Top 50 Apple Music Việt Nam",
            description: "50 ca khúc được nghe nhiều nhất tại Việt Nam trên Apple Music · Full Track",
            coverImg: "https://is1-ssl.mzstatic.com/image/thumb/Features125/v4/94/0b/17/940b175f-022d-8f03-7d56-0b44f796a1fa/mza_11245659492344699770.png/600x600bb.jpg"
          },
          {
            id: "vpop_hot_ballad",
            title: "Nhạc Trẻ & Ballad Việt Hot",
            description: "Tuyển tập V-Pop Ballad, Indie & Hit Việt nghe trọn bài không giới hạn",
            coverImg: "https://photo-resize-zmp3.zmdcdn.me/w600_r1x1_jpeg/cover/8/3/6/c/836cf31f036fb8f89b78cfd07cd78d94.jpg"
          },
          {
            id: "vpop_lofi_chill",
            title: "V-Pop Lofi & Chill Đêm Khuya",
            description: "Nhạc Việt Lofi, Acoustic & Chill thư giãn Full Track",
            coverImg: "https://photo-resize-zmp3.zmdcdn.me/w600_r1x1_jpeg/cover/4/5/4/9/45493e859cdf749c75a722b23338b9c1.jpg"
          }
        ]
      }
    ];
  },

  getTopListDetail: async function (topListItem) {
    var id = (topListItem && topListItem.id) || "zing_vn_100";
    var list = [];
    if (id === "zing_vn_100") {
      list = await fetchZingChartTop100();
      if (!list.length) list = await fetchAppleTopVN();
    } else if (id === "apple_vn_50") {
      list = await fetchAppleTopVN();
    } else if (id === "vpop_hot_ballad") {
      list = await fetchSCVietnamPlaylist("nhac tre viet nam ballad hot 2025 2026", "Nhạc Trẻ & Ballad Việt Hot");
    } else if (id === "vpop_lofi_chill") {
      list = await fetchSCVietnamPlaylist("vpop lofi chill acoustic viet nam", "V-Pop Lofi & Chill");
    }
    return {
      isEnd: true,
      musicList: list
    };
  },

  search: async function (query, page, type) {
    if (type && type !== "music") return { isEnd: true, data: [] };
    var q = cleanText(query);
    if (!q) return { isEnd: true, data: [] };
    var p = Number(page || 1);
    var results = [];
    var seen = {};

    // 1) ZingMP3 Autocomplete (Page 1: ultra-accurate Vietnamese song titles & artists)
    if (p === 1) {
      try {
        var zr = await axios.get("https://ac.zingmp3.vn/v1/web/ac-suggestions", {
          params: { num: 12, query: q },
          headers: { "User-Agent": UA, "Referer": "https://zingmp3.vn/" },
          timeout: 5500
        });
        var items = (zr.data && zr.data.data && Array.isArray(zr.data.data.items)) ? zr.data.data.items : [];
        for (var i = 0; i < items.length; i++) {
          var grp = items[i];
          var arr = Array.isArray(grp.suggestions) ? grp.suggestions : [];
          for (var j = 0; j < arr.length; j++) {
            var s = arr[j];
            if (Number(s.type) !== 1 || !s.title) continue;
            var cleanT = cleanText(s.title);
            var art = Array.isArray(s.artists) ? s.artists.map(function (a) { return a.name; }).join(", ") : cleanText(s.artistsNames || "V-Pop");
            var cleanA = cleanText(art || "V-Pop");
            var k = normText(cleanT) + "|" + normText(cleanA);
            if (seen[k]) continue;
            seen[k] = true;
            var zNativeId = String(s.id || s.encodeId || "").trim();
            results.push({
              id: "zing_" + (zNativeId || ("h_" + stableContentHash(cleanT, cleanA))),
              title: cleanT,
              artist: cleanA,
              album: "ZingMP3 Việt Nam",
              artwork: upgradeZingCover(s.thumb || s.thumbnail || ""),
              duration: Number(s.duration || 0),
              _zingLrc: s.lyricLink || s.lyric || "",
              lyricLink: s.lyricLink || undefined,
              _src: "zing"
            });
          }
        }
      } catch (e) {}
    }

    // 2) NetEase Search (FLAC/320k catalog including V-Pop, US-UK, K-Pop, C-Pop)
    try {
      var neSongs = await searchNetEaseSongs(q, 15);
      for (var n = 0; n < neSongs.length; n++) {
        var ns = neSongs[n];
        var nArt = (ns.artists || []).map(function (a) { return a.name; }).join(", ") || "Unknown";
        var nk = normText(ns.name) + "|" + normText(nArt);
        if (seen[nk]) continue;
        seen[nk] = true;
        results.push({
          id: "wy_" + String(ns.id),
          title: cleanText(ns.name),
          artist: cleanText(nArt),
          album: cleanText((ns.album && ns.album.name) || ""),
          artwork: upgradeNetEaseCover((ns.album && ns.album.picUrl) || ""),
          duration: Math.round(Number(ns.duration || 0) / 1000),
          _wyId: String(ns.id),
          _src: "wy"
        });
      }
    } catch (e) {}

    // 3) SoundCloud Strict Full-Track Supplement (great for indie V-Pop / new VN releases)
    if (results.length < 10) {
      var scItems = await fetchSCVietnamPlaylist(q, "SoundCloud Full-Track");
      for (var c = 0; c < scItems.length; c++) {
        var sc = scItems[c];
        var sk = normText(sc.title) + "|" + normText(sc.artist);
        if (seen[sk]) continue;
        seen[sk] = true;
        results.push(sc);
      }
    }

    return {
      isEnd: p >= 2 || results.length < 10,
      data: results
    };
  },

  getMediaSource: async function (musicItem) {
    if (!musicItem) return null;
    var title = cleanText(musicItem.title || "");
    var artist = cleanText(musicItem.artist || "");
    var dur = Number(musicItem.duration || 0);

    // Fast path 1: Direct SoundCloud full transcoding
    if (musicItem._scTranscode) {
      var cid = await getSCClientId();
      if (cid) {
        try {
          var sep = musicItem._scTranscode.indexOf("?") >= 0 ? "&" : "?";
          var sr = await axios.get(musicItem._scTranscode + sep + "client_id=" + encodeURIComponent(cid), {
            headers: { "User-Agent": DESKTOP_UA },
            timeout: 6000
          });
          if (sr.data && sr.data.url && String(sr.data.url).indexOf("http") === 0) {
            return {
              url: String(sr.data.url),
              headers: { "User-Agent": DESKTOP_UA },
              matchedTitle: title,
              matchedArtist: artist,
              matchedDuration: dur
            };
          }
        } catch (e) {}
      }
    }

    if (dur <= 15) {
      dur = await resolveITunesDuration(title, artist);
    }

    // Strict 4-gate SoundCloud Full-Track resolver (defunct yy.kxwa.top & blind Bilibili list[0] removed)
    var scResolved = await resolveSoundCloudStrictFull(title, artist, dur);
    if (scResolved) return scResolved;

    return null;
  },

  getLyric: async function (musicItem) {
    if (!musicItem) return null;
    // 1) Official ZingMP3 LRC if embedded from ZingChart or autocomplete
    var zLrcUrl = musicItem._zingLrc || musicItem.lyricLink || "";
    if (zLrcUrl && String(zLrcUrl).indexOf("http") === 0) {
      try {
        var zr = await axios.get(String(zLrcUrl), { headers: { "User-Agent": UA, "Referer": "https://zingmp3.vn/" }, timeout: 5500 });
        if (zr.data && typeof zr.data === "string" && zr.data.indexOf("[0") >= 0) {
          return { rawLrc: zr.data };
        }
      } catch (e) {}
    }
    // 2) LrcMux Word-Synced ELRC
    try {
      var lr = await axios.get("https://api.lrc.cx/jsonapi", {
        params: {
          title: cleanText(musicItem.title || ""),
          artist: cleanText(musicItem.artist || ""),
          duration: Number(musicItem.duration || 0) || undefined
        },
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
