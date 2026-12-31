"use strict";

var axios = require("axios");

var UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
var DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
var MIN_FULL_BYTES = 1200000;
var cachedSCClientId = null;

function cleanText(s) {
  return String(s || "")
    .replace(/<[^>]+>/g, "")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/\s+/g, " ")
    .trim();
}

var ARTIST_NOISE_RE = /\b(?:official|topic|vevo|entertainment|channel|music|records|labels)\b/gi;
var UNWANTED_VARIANT_RE = /(?:^|\s)(remix|rmx|mix|vinahouse|karaoke|instrumental|off\s*vocal|cover|live|lofi|lo\s+fi|8d|nightcore|slowed|slow|sped\s+up|speed\s+up|speedup|spedup|mashup|mash\s+up|mash|bootleg|dj|edit|vip|acoustic|teaser|short\s+ver|reaction|nonstop|bass\s+boost|reverb|piano|guitar|beat|khong\s+loi|nhac\s+nen|che|parody|tiktok|1\s+hour|download|bgm|ost|ai|ver\s+2)(?=$|\s)/g;
var VN_DIACRITIC_RE = /[\u00c0-\u024f\u1e00-\u1eff]/;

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

function matchArtistSide(artist, side) {
  var cleanArt = stripArtistNoise(artist || "");
  if (!cleanArt || !side) return 0;
  var ov = computeArtistOverlap(cleanArt, side).overlap;
  if (ov >= 0.5) return ov;
  var aFold = normText(cleanArt);
  var sFold = normText(side);
  if (aFold.length >= 3 && sFold.length >= 3) {
    if (sFold === aFold || sFold.indexOf(aFold) >= 0 || aFold.indexOf(sFold) >= 0) return 0.85;
  }
  return ov;
}

function cleanSongTitle(raw, artist) {
  var t = cleanText(raw)
    .replace(/\s*[\(\[](?:official\s*(?:music\s*)?(?:video|mv|audio|lyric(?:s)?)|lyrics?\s*video|visualizer|hd|4k|audio|mv)[^\)\]]*[\)\]]/gi, "")
    .trim();

  // Handle pipe-delimited YouTube MV titles (e.g. "SƠN TÙNG M-TP | NƠI NÀY CÓ ANH | OFFICIAL MV")
  if (t.indexOf("|") >= 0) {
    var pipeNoiseRe = /^(?:official(?:\s+music)?\s*(?:video|mv|audio|lyric(?:s)?)|lyrics?\s*video|visualizer|audio|mv|hd|4k|full\s*(?:mv|audio|hd)|m\/v)$/i;
    var pipeParts = t.split(/\s*\|\s*/).map(function (p) { return p.trim(); }).filter(function (p) { return p && !pipeNoiseRe.test(p); });
    if (pipeParts.length === 1) {
      t = pipeParts[0];
    } else if (pipeParts.length >= 2) {
      if (artist) {
        var p0Score = matchArtistSide(artist, pipeParts[0]);
        var p1Score = matchArtistSide(artist, pipeParts[1]);
        if (p0Score >= 0.5 && p0Score > p1Score) t = pipeParts[1];
        else if (p1Score >= 0.5 && p1Score > p0Score) t = pipeParts[0];
        else t = pipeParts[0];
      } else {
        t = pipeParts[0];
      }
    }
  }

  // Strip trailing "- Official MV / Official Audio" suffix before splitting artist/title
  t = t.replace(/\s+[-–—]\s+(?:official\s*(?:music\s*)?(?:video|mv|audio|lyric(?:s)?)|lyrics?\s*video|visualizer|audio|mv|hd|4k).*$/i, "").trim();

  // NEVER blindly slice after " - "! Compare LHS & RHS against artist/author.
  var parts = t.split(/\s+[-–—]\s+/);
  if (parts.length === 2) {
    var lhs = parts[0].trim();
    var rhs = parts[1].trim();
    if (lhs.length >= 1 && rhs.length >= 1 && artist) {
      var lhsArt = matchArtistSide(artist, lhs);
      var rhsArt = matchArtistSide(artist, rhs);
      if (rhsArt >= 0.5 && rhsArt > lhsArt) return lhs;
      if (lhsArt >= 0.5 && lhsArt > rhsArt) return rhs;
    }
  }
  return t;
}

function parseDurationText(txt) {
  var parts = String(txt || "").trim().split(":").map(function (n) { return parseInt(n, 10) || 0; });
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

function walkRenderers(node, out) {
  if (!node || typeof node !== "object") return;
  if (node.videoRenderer && node.videoRenderer.videoId) {
    out.push(node.videoRenderer);
    return;
  }
  if (Array.isArray(node)) {
    for (var i = 0; i < node.length; i++) walkRenderers(node[i], out);
  } else {
    var keys = Object.keys(node);
    for (var k = 0; k < keys.length; k++) walkRenderers(node[keys[k]], out);
  }
}

async function searchYTM(query) {
  try {
    var res = await axios.post(
      "https://www.youtube.com/youtubei/v1/search?prettyPrint=false",
      {
        context: { client: { clientName: "WEB", clientVersion: "2.20241126.01.00", hl: "vi", gl: "VN" } },
        query: cleanText(query),
        params: "EgIQAQ%3D%3D"
      },
      { headers: { "Content-Type": "application/json", "User-Agent": DESKTOP_UA }, timeout: 8000 }
    );
    var vrs = [];
    walkRenderers(res.data, vrs);
    var seen = {}, list = [];
    for (var i = 0; i < vrs.length; i++) {
      var v = vrs[i];
      var vid = String(v.videoId || "");
      if (!vid || seen[vid]) continue;
      seen[vid] = true;
      var dur = parseDurationText(v.lengthText && v.lengthText.simpleText);
      var rawTitle = (v.title && v.title.runs && v.title.runs.map(function (r) { return r.text; }).join("")) || "";
      if (!rawTitle) continue;
      if (dur > 0 && (dur < 60 || dur > 540)) continue; // skip <60s previews and >9m mashup compilations
      if (/tuyển tập|liên khúc|những bản hit|full album|1 hour/i.test(rawTitle)) continue;
      var artist = (v.ownerText && v.ownerText.runs && v.ownerText.runs[0] && v.ownerText.runs[0].text) || "YouTube Music";
      artist = artist.replace(/\s*-\s*Topic$/i, "").replace(/\s*Official$/i, "").trim();
      var cleanArtist = cleanText(artist);
      var cleanedTitle = cleanSongTitle(rawTitle, cleanArtist) || cleanText(rawTitle);
      var thumbs = (v.thumbnail && Array.isArray(v.thumbnail.thumbnails)) ? v.thumbnail.thumbnails : [];
      var art = thumbs.length ? String(thumbs[thumbs.length - 1].url || "") : ("https://i.ytimg.com/vi/" + vid + "/hqdefault.jpg");
      list.push({
        id: "yt_" + vid,
        videoId: vid,
        url: "https://www.youtube.com/watch?v=" + vid,
        title: cleanedTitle,
        rawTitle: cleanText(rawTitle),
        artist: cleanArtist,
        album: "YouTube Music",
        artwork: art,
        duration: dur
      });
    }
    return list;
  } catch (e) { return []; }
}

function verifyAudioSize(url) {
  var u = String(url || "").trim();
  if (!u || !/^https?:\/\//i.test(u) || u.indexOf("/preview/") >= 0) return false;
  return true;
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
  var cTitle = cleanSongTitle(title, artist);
  var q = cleanText(cTitle + " " + artist);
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
      var check = verifyTrackIdentity4Gate(cTitle, artist, targetDur, candTitle, candArtist, durSec);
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

module.exports = {
  platform: "YouTube Music",
  author: "Meine Audio Team",
  version: "1.0.3",
  supportedSearchType: ["music"],
  cacheControl: "no-cache",

  getTopLists: async function () {
    return [
      {
        title: "YouTube Music Việt Nam & Toàn Cầu",
        data: [
          {
            id: "yt_vpop",
            title: "V-Pop Thịnh Hành YouTube VN",
            q: "Sơn Tùng M-TP HIEUTHUHAI Official Music Video",
            description: "Các ca khúc V-Pop lượt xem cao nhất trên YouTube Việt Nam · Full Track",
            coverImg: "https://i.ytimg.com/vi/6t-MjBazs3o/hqdefault.jpg"
          },
          {
            id: "yt_vinahouse",
            title: "Nhạc Trẻ Remix & Vinahouse Hot",
            q: "Tăng Duy Tân Hòa Minzy Official Audio",
            description: "Remix sôi động & Hit V-Pop Việt Nam · Full Track",
            coverImg: "https://i.ytimg.com/vi/xypzMU5mMPY/hqdefault.jpg"
          },
          {
            id: "yt_lofi_vn",
            title: "Lofi & Ballad Chill Việt Nam",
            q: "Đen Vâu Vũ Hà Anh Tuấn Official MV",
            description: "Ballad Acoustic & Rap Chill Việt Nam thịnh hành",
            coverImg: "https://i.ytimg.com/vi/FN7ALfpGxiI/hqdefault.jpg"
          },
          {
            id: "yt_global",
            title: "US-UK & Global Top Music",
            q: "Taylor Swift The Weeknd Official Audio",
            description: "Nhạc quốc tế mới phát hành nổi bật trên YouTube Music",
            coverImg: "https://i.ytimg.com/vi/kffacxfA7G4/hqdefault.jpg"
          }
        ]
      }
    ];
  },

  getTopListDetail: async function (topListItem) {
    var q = (topListItem && topListItem.q) || "Sơn Tùng M-TP Official MV";
    var list = await searchYTM(q);
    return { isEnd: true, musicList: list };
  },

  search: async function (query, page, type) {
    if (type && type !== "music") return { isEnd: true, data: [] };
    if (Number(page || 1) > 1) return { isEnd: true, data: [] };
    var q = cleanText(query);
    if (!q) return { isEnd: true, data: [] };
    var list = await searchYTM(q + " Official Audio");
    if (!list.length) list = await searchYTM(q);
    return { isEnd: true, data: list };
  },

  getMediaSource: async function (musicItem) {
    if (!musicItem) return null;
    var artist = cleanText(musicItem.artist || "");
    var title = cleanSongTitle(musicItem.title || "", artist);
    var dur = Number(musicItem.duration || 0);

    var sc = await resolveViaSoundCloudFull(title, artist, dur);
    if (sc) return sc;

    return null;
  },

  getLyric: async function (musicItem) {
    if (!musicItem) return null;
    try {
      var artist = cleanText(musicItem.artist || "");
      var lr = await axios.get("https://api.lrc.cx/jsonapi", {
        params: { title: cleanSongTitle(musicItem.title || "", artist), artist: artist, duration: Number(musicItem.duration || 0) || undefined },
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
