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
  return String(s || "").replace(/\s+/g, " ").trim();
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

function hdCover(url) {
  var u = String(url || "").trim().replace(/^http:\/\//i, "https://");
  if (!u) return "";
  return u.indexOf("?") < 0 ? u + "?param=500y500" : u;
}

function verifyAudioSize(url) {
  var u = String(url || "").trim();
  if (!u || !/^https?:\/\//i.test(u) || u.indexOf("/preview/") >= 0) return false;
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

async function fallbackSoundCloud(title, artist, targetDur) {
  var cid = await getSCClientId();
  if (!cid) return null;
  try {
    var res = await axios.get("https://api-v2.soundcloud.com/search/tracks", {
      params: { q: cleanText(title + " " + artist), limit: 12, client_id: cid },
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
    var sr = await axios.get(best.tc.url + sep + "client_id=" + encodeURIComponent(cid), { headers: { "User-Agent": DESKTOP_UA }, timeout: 5500 });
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

module.exports = {
  platform: "NetEase Hi-Fi (FLAC · 320k)",
  author: "Meine Audio Team",
  version: "1.1.1",
  supportedSearchType: ["music"],
  cacheControl: "no-cache",

  getTopLists: async function () {
    return [
      {
        title: "Bảng Xếp Hạng Hi-Fi",
        data: [
          { id: "3778678", title: "BXH Nhạc Hot 200", description: "Top 200 ca khúc thịnh hành nhất · Hỗ trợ FLAC Lossless & 320k MP3", coverImg: "https://p2.music.126.net/pcYHpMkdC69VVvWiynNklA==/109951166952713766.jpg?param=500y500" },
          { id: "19723756", title: "BXH Đang Lên (Soaring 100)", description: "Top 100 bài hát tăng trưởng nhanh nhất hôm nay", coverImg: "https://p1.music.126.net/rIi7Qzy2i2Y_1Lan7plblg==/109951166952706342.jpg?param=500y500" },
          { id: "3779629", title: "BXH Nhạc Mới 100", description: "100 bài hát phát hành mới nổi bật nhất", coverImg: "https://p1.music.126.net/wVmyNS6b_0Nn-y6AX8UbpQ==/109951166952686384.jpg?param=500y500" },
          { id: "60198", title: "Billboard & US-UK Hot", description: "Nhạc Âu Mỹ đình đám chất lượng Hi-Fi", coverImg: "https://p2.music.126.net/EBRqPmY8k8qyVHyF8AyjdQ==/18641120139148117.jpg?param=500y500" },
          { id: "745956260", title: "K-Pop Thịnh Hành", description: "Top bài hát Hàn Quốc chất lượng cao", coverImg: "https://p1.music.126.net/u_8c2vL0g5B-zM37eS0f9A==/109951165611417794.jpg?param=500y500" },
          { id: "71385702", title: "ACG & Anime OST", description: "Nhạc phim Anime & Game chất lượng Lossless", coverImg: "https://p2.music.126.net/p5nS5v3-e6R3x7w2-k4Y2g==/109951165611412242.jpg?param=500y500" }
        ]
      }
    ];
  },

  getTopListDetail: async function (topListItem) {
    var pid = (topListItem && topListItem.id) || "3778678";
    var res = await axios.get("https://music.163.com/api/playlist/detail", {
      params: { id: pid },
      headers: { "User-Agent": UA, "Referer": "https://music.163.com/" },
      timeout: 8000
    });
    var d = res.data;
    if (typeof d === "string") { try { d = JSON.parse(d); } catch (e) {} }
    var tracks = (d && d.result && Array.isArray(d.result.tracks)) ? d.result.tracks : [];
    var musicList = tracks.slice(0, 100).map(function (t) {
      return {
        id: String(t.id),
        title: cleanText(t.name),
        artist: cleanText((t.artists || []).map(function (a) { return a.name; }).join(", ") || "Unknown"),
        album: cleanText((t.album && t.album.name) || ""),
        artwork: hdCover((t.album && t.album.picUrl) || ""),
        duration: Math.round(Number(t.duration || 0) / 1000)
      };
    }).filter(function (x) { return x.title; });
    return { isEnd: true, musicList: musicList };
  },

  search: async function (query, page, type) {
    if (type && type !== "music") return { isEnd: true, data: [] };
    var q = cleanText(query);
    if (!q) return { isEnd: true, data: [] };
    var p = Number(page || 1);
    var limit = 25;
    var offset = (p - 1) * limit;
    var res = await axios.post(
      "https://music.163.com/api/cloudsearch/pc",
      "s=" + encodeURIComponent(q) + "&type=1&offset=" + offset + "&limit=" + limit,
      {
        headers: { "User-Agent": UA, "Referer": "https://music.163.com/", "Content-Type": "application/x-www-form-urlencoded" },
        timeout: 7000
      }
    );
    var d = res.data;
    if (typeof d === "string") { try { d = JSON.parse(d.trim()); } catch (e) {} }
    var songs = (d && d.result && Array.isArray(d.result.songs)) ? d.result.songs : [];
    var data = songs.map(function (s) {
      var artArr = s.ar || s.artists || [];
      var alb = s.al || s.album || {};
      return {
        id: String(s.id),
        title: cleanText(s.name),
        artist: cleanText(artArr.map(function (a) { return a.name; }).join(", ") || "Unknown"),
        album: cleanText(alb.name || ""),
        artwork: hdCover(alb.picUrl || ""),
        duration: Math.round(Number(s.dt || s.duration || 0) / 1000)
      };
    }).filter(function (x) { return x.title; });
    return { isEnd: data.length < limit, data: data };
  },

  getMediaSource: async function (musicItem) {
    if (!musicItem) return null;
    // Direct strict 4-gate SoundCloud full-track resolver (defunct yy.kxwa.top removed)
    return await fallbackSoundCloud(musicItem.title || "", musicItem.artist || "", Number(musicItem.duration || 0));
  },

  getLyric: async function (musicItem) {
    if (!musicItem || !musicItem.id) return null;
    try {
      var res = await axios.get("https://music.163.com/api/song/lyric", {
        params: { id: String(musicItem.id), lv: -1, tv: -1 },
        headers: { "User-Agent": UA, "Referer": "https://music.163.com/" },
        timeout: 6000
      });
      var d = res.data;
      if (typeof d === "string") { try { d = JSON.parse(d); } catch (e) {} }
      var rawLrc = (d && d.lrc && d.lrc.lyric) ? String(d.lrc.lyric) : "";
      var translation = (d && d.tlyric && d.tlyric.lyric) ? String(d.tlyric.lyric) : "";
      if (rawLrc) return { rawLrc: rawLrc, translation: translation || undefined };
    } catch (e) {}
    return null;
  }
};
