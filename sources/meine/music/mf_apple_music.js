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

function hdAppleArtwork(url) {
  var u = String(url || "").trim().replace(/^http:\/\//i, "https://");
  if (!u) return "";
  return u.replace(/\/\d+x\d+bb\.(jpg|png|webp)/i, "/600x600bb.$1");
}

function verifyAudioSize(url) {
  var u = String(url || "").trim();
  if (!u || !/^https?:\/\//i.test(u)) return false;
  if (u.indexOf("/preview/") >= 0 || u.indexOf("audio-ssl.itunes.apple.com") >= 0) return false;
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

async function resolveITunesDuration(title, artist, rawId) {
  var numId = String(rawId || "").replace(/^am_[a-z]+_/, "").replace(/\D+/g, "");
  try {
    if (numId) {
      var lr = await axios.get("https://itunes.apple.com/lookup", {
        params: { id: numId, country: "vn", entity: "song" },
        headers: { "User-Agent": UA },
        timeout: 2200
      });
      var ld = lr.data;
      if (typeof ld === "string") { try { ld = JSON.parse(ld.trim()); } catch (e) {} }
      var lrows = (ld && Array.isArray(ld.results)) ? ld.results : [];
      for (var i = 0; i < lrows.length; i++) {
        var dSec = Math.round(Number((lrows[i] && lrows[i].trackTimeMillis) || 0) / 1000);
        if (dSec >= 45 && dSec <= 900) return dSec;
      }
    }
    var term = cleanText(title + " " + artist);
    if (!term) return 0;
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

async function fetchAppleStorefront(country, label) {
  try {
    var res = await axios.get("https://rss.applemarketingtools.com/api/v2/" + country + "/music/most-played/50/songs.json", {
      headers: { "User-Agent": UA },
      timeout: 7000
    });
    var d = res.data;
    if (typeof d === "string") { try { d = JSON.parse(d.trim()); } catch (e) {} }
    var rows = (d && d.feed && Array.isArray(d.feed.results)) ? d.feed.results : [];
    var metaMap = rows.length ? await hydrateAppleDurations(rows, country) : {};
    var mapped = rows.map(function (r) {
      var rid = String(r.id || "");
      var extra = metaMap[rid] || {};
      var rawDur = Number(r.duration || r.trackTimeMillis || 0);
      var parsedDur = rawDur > 10000 ? Math.round(rawDur / 1000) : Math.round(rawDur);
      return {
        id: "am_" + country + "_" + rid,
        title: cleanText(r.name || ""),
        artist: cleanText(r.artistName || ""),
        album: cleanText(r.collectionName || extra.album || label),
        artwork: hdAppleArtwork(r.artworkUrl100 || ""),
        duration: Number(extra.duration || parsedDur || 0)
      };
    }).filter(function (x) { return x.title; });
    if (mapped.length) return mapped;
  } catch (e) {}

  if (country === "vn") {
    try {
      var zr = await axios.get("https://mp3.zing.vn/xhr/chart-realtime", {
        params: { songId: 0, videoId: 0, albumId: 0, chart: "song", time: -1 },
        headers: { "User-Agent": UA, "Referer": "https://zingmp3.vn/" },
        timeout: 7500
      });
      var zd = zr.data;
      if (typeof zd === "string") { try { zd = JSON.parse(zd.trim()); } catch (e) {} }
      var zsongs = (zd && zd.data && Array.isArray(zd.data.song)) ? zd.data.song : [];
      if (zsongs.length) {
        return zsongs.slice(0, 50).map(function (s) {
          return {
            id: "am_zing_" + String(s.id || ""),
            title: cleanText(s.title || s.name || ""),
            artist: cleanText(s.artists_names || s.performer || "V-Pop"),
            album: cleanText((s.album && s.album.title) || label),
            artwork: String(s.thumbnail || "").replace(/^http:\/\//i, "https://").replace(/\/w\d+_r1x1_/g, "/w600_r1x1_"),
            duration: Number(s.duration || 0)
          };
        }).filter(function (x) { return x.title; });
      }
    } catch (e2) {}
  }

  var nePid = { us: "60198", gb: "180106", kr: "745956260", jp: "71385702", vn: "3778678" }[country] || "3778678";
  try {
    var nr = await axios.get("https://music.163.com/api/playlist/detail", {
      params: { id: nePid },
      headers: { "User-Agent": UA, "Referer": "https://music.163.com/" },
      timeout: 7500
    });
    var nd = nr.data;
    if (typeof nd === "string") { try { nd = JSON.parse(nd.trim()); } catch (e) {} }
    var tracks = (nd && nd.result && Array.isArray(nd.result.tracks)) ? nd.result.tracks : [];
    return tracks.slice(0, 50).map(function (t) {
      return {
        id: "am_wy_" + String(t.id || ""),
        title: cleanText(t.name || ""),
        artist: cleanText((t.artists || []).map(function (a) { return a.name; }).join(", ") || "Unknown"),
        album: cleanText((t.album && t.album.name) || label),
        artwork: String((t.album && t.album.picUrl) || "").replace(/^http:\/\//i, "https://"),
        duration: Math.round(Number(t.duration || 0) / 1000)
      };
    }).filter(function (x) { return x.title; });
  } catch (e3) {}
  return [];
}

module.exports = {
  platform: "Apple Music",
  author: "Meine Audio Team",
  version: "1.0.3",
  supportedSearchType: ["music"],
  cacheControl: "no-cache",

  getTopLists: async function () {
    return [
      {
        title: "Apple Music Charts (Việt Nam & Quốc Tế)",
        data: [
          {
            id: "vn",
            title: "Apple Music Top 50: Việt Nam",
            description: "BXH Apple Music Việt Nam · Full Track 320k/FLAC (Không Preview 30s)",
            coverImg: "https://is1-ssl.mzstatic.com/image/thumb/Features125/v4/94/0b/17/940b175f-022d-8f03-7d56-0b44f796a1fa/mza_11245659492344699770.png/600x600bb.jpg"
          },
          {
            id: "us",
            title: "Apple Music Top 50: USA",
            description: "BXH Apple Music Hoa Kỳ · Full Track 320k/FLAC",
            coverImg: "https://is1-ssl.mzstatic.com/image/thumb/Features115/v4/8c/4e/b5/8c4eb570-898a-b1a1-0270-e1267978f327/mza_15505921700807474615.png/600x600bb.jpg"
          },
          {
            id: "gb",
            title: "Apple Music Top 50: UK",
            description: "BXH Apple Music Anh · Full Track",
            coverImg: "https://is1-ssl.mzstatic.com/image/thumb/Features115/v4/8c/4e/b5/8c4eb570-898a-b1a1-0270-e1267978f327/mza_15505921700807474615.png/600x600bb.jpg"
          },
          {
            id: "kr",
            title: "Apple Music Top 50: Hàn Quốc",
            description: "BXH Apple Music Korea · K-Pop Full Track",
            coverImg: "https://is1-ssl.mzstatic.com/image/thumb/Features125/v4/30/80/99/3080998f-c20e-a76f-b97d-63c46909c08e/mza_13049540574351073862.png/600x600bb.jpg"
          },
          {
            id: "jp",
            title: "Apple Music Top 50: Nhật Bản",
            description: "BXH Apple Music Japan · J-Pop & Anime Full Track",
            coverImg: "https://is1-ssl.mzstatic.com/image/thumb/Features115/v4/b8/0d/e7/b80de72a-7dc1-891c-6a2b-358c84569e50/mza_548512497254695308.png/600x600bb.jpg"
          }
        ]
      }
    ];
  },

  getTopListDetail: async function (topListItem) {
    var country = (topListItem && topListItem.id) || "vn";
    var list = await fetchAppleStorefront(country, (topListItem && topListItem.title) || "Apple Music");
    return { isEnd: true, musicList: list };
  },

  search: async function (query, page, type) {
    if (type && type !== "music") return { isEnd: true, data: [] };
    var q = cleanText(query);
    if (!q) return { isEnd: true, data: [] };
    var p = Number(page || 1);
    var limit = 25;
    var offset = (p - 1) * limit;
    var data = [];
    try {
      var res = await axios.get("https://itunes.apple.com/search", {
        params: { term: q, country: "vn", media: "music", entity: "song", limit: limit, offset: offset },
        headers: { "User-Agent": UA },
        timeout: 7000
      });
      var d = res.data;
      if (typeof d === "string") { try { d = JSON.parse(d.trim()); } catch (e) {} }
      var rows = (d && Array.isArray(d.results)) ? d.results : [];
      data = rows.map(function (r) {
        return {
          id: "am_search_" + String(r.trackId || ""),
          title: cleanText(r.trackName || ""),
          artist: cleanText(r.artistName || ""),
          album: cleanText(r.collectionName || ""),
          artwork: hdAppleArtwork(r.artworkUrl100 || r.artworkUrl60 || ""),
          duration: Math.round(Number(r.trackTimeMillis || 0) / 1000)
        };
      }).filter(function (x) { return x.title; });
    } catch (e) {}

    if (!data.length) {
      try {
        var nr = await axios.post(
          "https://music.163.com/api/cloudsearch/pc",
          "s=" + encodeURIComponent(q) + "&type=1&offset=" + offset + "&limit=" + limit,
          { headers: { "User-Agent": UA, "Referer": "https://music.163.com/", "Content-Type": "application/x-www-form-urlencoded" }, timeout: 6500 }
        );
        var nd = nr.data;
        if (typeof nd === "string") { try { nd = JSON.parse(nd.trim()); } catch (e) {} }
        var nsongs = (nd && nd.result && Array.isArray(nd.result.songs)) ? nd.result.songs : [];
        data = nsongs.map(function (s) {
          var artArr = s.ar || s.artists || [];
          var alb = s.al || s.album || {};
          return {
            id: "am_wy_" + String(s.id || ""),
            title: cleanText(s.name || ""),
            artist: cleanText(artArr.map(function (a) { return a.name; }).join(", ") || "Unknown"),
            album: cleanText(alb.name || ""),
            artwork: String(alb.picUrl || "").replace(/^http:\/\//i, "https://"),
            duration: Math.round(Number(s.dt || s.duration || 0) / 1000)
          };
        }).filter(function (x) { return x.title; });
      } catch (e2) {}
    }

    return { isEnd: data.length < limit, data: data };
  },

  getMediaSource: async function (musicItem) {
    if (!musicItem) return null;
    var title = cleanText(musicItem.title || "");
    var artist = cleanText(musicItem.artist || "");
    var dur = Number(musicItem.duration || 0);
    if (dur <= 15) {
      dur = await resolveITunesDuration(title, artist, musicItem.id);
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
