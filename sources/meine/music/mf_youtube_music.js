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

function isYTMAuthSignedIn() {
  try {
    return typeof __meineMusicAuthStatus === "function"
      && !!(__meineMusicAuthStatus("youtube_music_vn") && __meineMusicAuthStatus("youtube_music_vn").signedIn);
  } catch (e) {
    return false;
  }
}

function walkYTMTracks(node, out, seen, playlistHints, depth) {
  if (!node || typeof node !== "object" || depth > 18 || out.length >= 60) return;

  if (node.musicResponsiveListItemRenderer) {
    var r = node.musicResponsiveListItemRenderer;
    var vid = (r.playlistItemData && r.playlistItemData.videoId)
      || (r.overlay && r.overlay.musicItemThumbnailOverlayRenderer && r.overlay.musicItemThumbnailOverlayRenderer.content && r.overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer && r.overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer.playNavigationEndpoint && r.overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer.playNavigationEndpoint.watchEndpoint && r.overlay.musicItemThumbnailOverlayRenderer.content.musicPlayButtonRenderer.playNavigationEndpoint.watchEndpoint.videoId)
      || "";
    if (vid && !seen[vid]) {
      var cols = Array.isArray(r.flexColumns) ? r.flexColumns : [];
      var rawTitle = (cols[0] && cols[0].musicResponsiveListItemFlexColumnRenderer && cols[0].musicResponsiveListItemFlexColumnRenderer.text && Array.isArray(cols[0].musicResponsiveListItemFlexColumnRenderer.text.runs))
        ? cols[0].musicResponsiveListItemFlexColumnRenderer.text.runs.map(function (x) { return x.text || ""; }).join("")
        : "";
      var metaRuns = (cols[1] && cols[1].musicResponsiveListItemFlexColumnRenderer && cols[1].musicResponsiveListItemFlexColumnRenderer.text && Array.isArray(cols[1].musicResponsiveListItemFlexColumnRenderer.text.runs))
        ? cols[1].musicResponsiveListItemFlexColumnRenderer.text.runs
        : [];
      var dur = 0;
      var artistParts = [];
      for (var mi = 0; mi < metaRuns.length; mi++) {
        var txt = cleanText(metaRuns[mi] && metaRuns[mi].text);
        if (!txt || txt === "•" || txt === "·") continue;
        if (/^\d{1,2}:\d{2}(?::\d{2})?$/.test(txt)) {
          dur = parseDurationText(txt);
        } else if (!/^(song|video|bài hát|single|album|ep)$/i.test(txt) && !/(views|plays|lượt)/i.test(txt)) {
          if (artistParts.length < 2) artistParts.push(txt);
        }
      }
      if (!dur && Array.isArray(r.fixedColumns) && r.fixedColumns[0]) {
        var fRuns = r.fixedColumns[0].musicResponsiveListItemFixedColumnRenderer && r.fixedColumns[0].musicResponsiveListItemFixedColumnRenderer.text && r.fixedColumns[0].musicResponsiveListItemFixedColumnRenderer.text.runs;
        if (Array.isArray(fRuns) && fRuns[0]) dur = parseDurationText(fRuns[0].text);
      }
      if (rawTitle) {
        seen[vid] = true;
        var cleanArt = cleanText(artistParts.join(", ").replace(/\s*-\s*Topic$/i, "") || "YouTube Music");
        var thumbs = (r.thumbnail && r.thumbnail.musicThumbnailRenderer && r.thumbnail.musicThumbnailRenderer.thumbnail && Array.isArray(r.thumbnail.musicThumbnailRenderer.thumbnail.thumbnails))
          ? r.thumbnail.musicThumbnailRenderer.thumbnail.thumbnails
          : [];
        var art = thumbs.length ? String(thumbs[thumbs.length - 1].url || "") : ("https://i.ytimg.com/vi/" + vid + "/hqdefault.jpg");
        out.push({
          id: "yt_" + vid,
          videoId: vid,
          url: "https://www.youtube.com/watch?v=" + vid,
          title: cleanSongTitle(rawTitle, cleanArt) || cleanText(rawTitle),
          rawTitle: cleanText(rawTitle),
          artist: cleanArt,
          album: "YouTube Music · For You",
          artwork: art,
          duration: dur
        });
      }
    }
    return;
  }

  if (node.musicTwoRowItemRenderer) {
    var tr = node.musicTwoRowItemRenderer;
    var titleRuns = (tr.title && Array.isArray(tr.title.runs)) ? tr.title.runs : [];
    var tTitle = cleanText(titleRuns.map(function (x) { return x.text || ""; }).join(""));
    var nav = tr.navigationEndpoint || {};
    if (nav.watchEndpoint && nav.watchEndpoint.videoId) {
      var wVid = String(nav.watchEndpoint.videoId);
      if (wVid && !seen[wVid] && tTitle) {
        seen[wVid] = true;
        var subRuns = (tr.subtitle && Array.isArray(tr.subtitle.runs)) ? tr.subtitle.runs : [];
        var subArtist = cleanText(subRuns.map(function (x) { return x.text || ""; }).filter(function (s) { return s && s !== "•" && s !== "·" && !/^(song|video|bài hát)$/i.test(s.trim()); }).slice(0, 2).join(", ")) || "YouTube Music";
        var tThumbs = (tr.thumbnailRenderer && tr.thumbnailRenderer.musicThumbnailRenderer && tr.thumbnailRenderer.musicThumbnailRenderer.thumbnail && Array.isArray(tr.thumbnailRenderer.musicThumbnailRenderer.thumbnail.thumbnails))
          ? tr.thumbnailRenderer.musicThumbnailRenderer.thumbnail.thumbnails
          : [];
        var tArt = tThumbs.length ? String(tThumbs[tThumbs.length - 1].url || "") : ("https://i.ytimg.com/vi/" + wVid + "/hqdefault.jpg");
        out.push({
          id: "yt_" + wVid,
          videoId: wVid,
          url: "https://www.youtube.com/watch?v=" + wVid,
          title: cleanSongTitle(tTitle, subArtist) || tTitle,
          rawTitle: tTitle,
          artist: subArtist,
          album: "YouTube Music · For You",
          artwork: tArt,
          duration: 0
        });
      }
    } else if (playlistHints && tTitle) {
      var pid = (nav.watchPlaylistEndpoint && nav.watchPlaylistEndpoint.playlistId)
        || (nav.browseEndpoint && nav.browseEndpoint.browseId)
        || "";
      if (pid) {
        playlistHints.push({ title: tTitle, id: String(pid), isWatchPlaylist: !!(nav.watchPlaylistEndpoint && nav.watchPlaylistEndpoint.playlistId) });
      }
    }
    return;
  }

  if (node.playlistPanelVideoRenderer && node.playlistPanelVideoRenderer.videoId) {
    var pv = node.playlistPanelVideoRenderer;
    var pVid = String(pv.videoId);
    if (!seen[pVid]) {
      var pTitle = (pv.title && Array.isArray(pv.title.runs)) ? pv.title.runs.map(function (x) { return x.text || ""; }).join("") : "";
      if (pTitle) {
        seen[pVid] = true;
        var pArtist = (pv.longBylineText && Array.isArray(pv.longBylineText.runs) && pv.longBylineText.runs[0] && pv.longBylineText.runs[0].text) || "YouTube Music";
        var pDur = parseDurationText(pv.lengthText && Array.isArray(pv.lengthText.runs) && pv.lengthText.runs[0] && pv.lengthText.runs[0].text);
        var pThumbs = (pv.thumbnail && Array.isArray(pv.thumbnail.thumbnails)) ? pv.thumbnail.thumbnails : [];
        var pArt = pThumbs.length ? String(pThumbs[pThumbs.length - 1].url || "") : ("https://i.ytimg.com/vi/" + pVid + "/hqdefault.jpg");
        var cleanPA = cleanText(pArtist.replace(/\s*-\s*Topic$/i, ""));
        out.push({
          id: "yt_" + pVid,
          videoId: pVid,
          url: "https://www.youtube.com/watch?v=" + pVid,
          title: cleanSongTitle(pTitle, cleanPA) || cleanText(pTitle),
          rawTitle: cleanText(pTitle),
          artist: cleanPA,
          album: "YouTube Music · Supermix",
          artwork: pArt,
          duration: pDur
        });
      }
    }
    return;
  }

  if (Array.isArray(node)) {
    for (var i = 0; i < node.length; i++) walkYTMTracks(node[i], out, seen, playlistHints, depth + 1);
  } else {
    var keys = Object.keys(node);
    for (var k = 0; k < keys.length; k++) walkYTMTracks(node[keys[k]], out, seen, playlistHints, depth + 1);
  }
}

async function postYTMInnerTube(path, payload) {
  try {
    var body = Object.assign({
      context: {
        client: {
          clientName: "WEB_REMIX",
          clientVersion: "1.20260401.01.00",
          hl: "vi",
          gl: "VN"
        }
      }
    }, payload || {});
    var res = await axios.post(
      "https://music.youtube.com/youtubei/v1/" + path + "?prettyPrint=false",
      body,
      {
        headers: {
          "Content-Type": "application/json",
          "User-Agent": DESKTOP_UA,
          "Origin": "https://music.youtube.com",
          "Referer": "https://music.youtube.com/",
          "X-YouTube-Client-Name": "67",
          "X-YouTube-Client-Version": "1.20260401.01.00"
        },
        timeout: 8000
      }
    );
    var d = res.data;
    if (typeof d === "string") { try { d = JSON.parse(d); } catch (e) { return null; } }
    return d;
  } catch (e) {
    return null;
  }
}

async function fetchYTMPersonalizedBrowse(browseId, mode) {
  var data = await postYTMInnerTube("browse", { browseId: browseId || "FEmusic_home" });
  var out = [];
  var seen = {};
  var playlistHints = [];
  if (data) walkYTMTracks(data, out, seen, playlistHints, 0);

  if (mode === "supermix") {
    var mixHint = null;
    for (var i = 0; i < playlistHints.length; i++) {
      if (/(supermix|my mix|tuyển tập|hỗn hợp|radio)/i.test(playlistHints[i].title)) {
        mixHint = playlistHints[i];
        break;
      }
    }
    if (mixHint) {
      var mixOut = [];
      var mixSeen = {};
      var mixResp = mixHint.isWatchPlaylist
        ? await postYTMInnerTube("next", { playlistId: mixHint.id, isAudioOnly: true })
        : await postYTMInnerTube("browse", { browseId: mixHint.id });
      if (mixResp) walkYTMTracks(mixResp, mixOut, mixSeen, null, 0);
      if (mixOut.length) return mixOut;
    }
    var rdmResp = await postYTMInnerTube("next", { playlistId: "RDTMAK5uy_kset8DisdE7LSD4TNjEVvrKRTmG7a56sY", isAudioOnly: true });
    if (rdmResp) {
      var rdmOut = [];
      walkYTMTracks(rdmResp, rdmOut, {}, null, 0);
      if (rdmOut.length) return rdmOut;
    }
  }

  if (!out.length && browseId === "FEmusic_liked_videos") {
    var lmData = await postYTMInnerTube("browse", { browseId: "VLLM" });
    if (lmData) walkYTMTracks(lmData, out, seen, null, 0);
  }
  return out;
}

module.exports = {
  platform: "YouTube Music",
  author: "Meine Audio Team",
  version: "1.1.0",
  supportedSearchType: ["music"],
  cacheControl: "no-cache",

  getTopLists: async function () {
    var groups = [];
    if (isYTMAuthSignedIn()) {
      groups.push({
        title: "Đề xuất cho bạn",
        data: [
          {
            id: "ytm_home",
            browseId: "FEmusic_home",
            title: "Đề xuất cho bạn (Home Mix)",
            description: "Gợi ý cá nhân hóa trực tiếp từ trang chủ YouTube Music của bạn",
            coverImg: "https://i.ytimg.com/vi/6t-MjBazs3o/hqdefault.jpg"
          },
          {
            id: "ytm_supermix",
            browseId: "FEmusic_home",
            mode: "supermix",
            title: "My Supermix",
            description: "Danh sách trộn cá nhân theo gu nghe nhạc trên YouTube Music",
            coverImg: "https://i.ytimg.com/vi/xypzMU5mMPY/hqdefault.jpg"
          },
          {
            id: "ytm_liked",
            browseId: "FEmusic_liked_videos",
            title: "Bài hát đã thích (Liked Music)",
            description: "Kho bài hát bạn đã nhấn Thích trên tài khoản YouTube Music",
            coverImg: "https://i.ytimg.com/vi/FN7ALfpGxiI/hqdefault.jpg"
          },
          {
            id: "ytm_listen_again",
            browseId: "FEmusic_listen_again",
            title: "Nghe lại (Listen Again)",
            description: "Những ca khúc bạn nghe gần đây trên YouTube Music",
            coverImg: "https://i.ytimg.com/vi/kffacxfA7G4/hqdefault.jpg"
          }
        ]
      });
    }

    groups.push({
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
    });
    return groups;
  },

  getTopListDetail: async function (topListItem) {
    if (topListItem && topListItem.browseId && isYTMAuthSignedIn()) {
      var personal = await fetchYTMPersonalizedBrowse(topListItem.browseId, topListItem.mode || "");
      if (personal.length) {
        return { isEnd: true, musicList: personal };
      }
    }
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

  getMediaSource: async function () {
    // Direct YouTube videoId playback is handled natively by MeineNativeMusicEngine.resolveYouTubeInnerTubeAudio.
    // Never silently cross-search SoundCloud or other platforms (prevents duration/lyrics desync).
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
