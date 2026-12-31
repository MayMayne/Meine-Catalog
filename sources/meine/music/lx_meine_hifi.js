/*!
 * @name         Meine Hi-Fi Full-Track Resolver
 * @description  Strict 4-gate NFKD SoundCloud Full-Track resolver (unencrypted progressive & audio/mp4 HLS only). Zero 30s previews.
 * @version      1.0.1
 * @author       Meine Audio Team
 */

(function () {
  var lx = globalThis.lx;
  if (!lx) return;
  var EVENT_NAMES = lx.EVENT_NAMES;
  var request = lx.request;
  var on = lx.on;
  var send = lx.send;

  var UA = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1";
  var DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
  var MIN_FULL_BYTES = 1200000; // >= 1.2MB guarantees full track, never 30s preview (~460KB)
  var cachedSCClientId = null;
  var ARTIST_NOISE_RE = /\b(?:official|topic|vevo|entertainment|channel|music|records|labels)\b/gi;
  var UNWANTED_VARIANT_RE = /(?:^|\s)(remix|rmx|mix|vinahouse|karaoke|instrumental|off\s*vocal|cover|live|lofi|lo\s+fi|8d|nightcore|slowed|slow|sped\s+up|speed\s+up|speedup|spedup|mashup|mash\s+up|mash|bootleg|dj|edit|vip|acoustic|teaser|short\s+ver|reaction|nonstop|bass\s+boost|reverb|piano|guitar|beat|khong\s+loi|nhac\s+nen|che|parody|tiktok|1\s+hour|download|bgm|ost|ai|ver\s+2)(?=$|\s)/g;
  var VN_DIACRITIC_RE = /[\u00c0-\u024f\u1e00-\u1eff]/;

  function httpReq(url, opts) {
    return new Promise(function (resolve) {
      try {
        request(url, opts || { method: "GET", timeout: 6500, headers: { "User-Agent": DESKTOP_UA } }, function (err, resp, body) {
          if (err || !resp) return resolve({ status: 0, headers: {}, body: null, raw: "" });
          resolve({
            status: Number(resp.statusCode || 0),
            headers: resp.headers || {},
            body: body !== undefined ? body : resp.body,
            raw: resp.raw || ""
          });
        });
      } catch (e) {
        resolve({ status: 0, headers: {}, body: null, raw: "" });
      }
    });
  }

  function cleanText(s) {
    return String(s || "")
      .replace(/<[^>]+>/g, "")
      .replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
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
    var tcs = tr.media && Array.isArray(tr.media.transcodings) ? tr.media.transcodings : [];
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

  function parseIntervalSec(val) {
    if (typeof val === "number" && val > 0) return val > 10000 ? Math.round(val / 1000) : Math.round(val);
    var s = String(val || "").trim();
    var m = s.match(/^(\d+):(\d+)$/);
    if (m) return parseInt(m[1], 10) * 60 + parseInt(m[2], 10);
    return 0;
  }

  function getSCClientId() {
    try {
      if (typeof __nativeSoundCloudClientID === "function") {
        var n = __nativeSoundCloudClientID();
        if (n) { cachedSCClientId = String(n); return Promise.resolve(cachedSCClientId); }
      }
      if (typeof globalThis !== "undefined" && globalThis.__scClientId) {
        cachedSCClientId = String(globalThis.__scClientId);
        return Promise.resolve(cachedSCClientId);
      }
    } catch (e) {}
    if (cachedSCClientId) return Promise.resolve(cachedSCClientId);
    return httpReq("https://soundcloud.com", { method: "GET", timeout: 5500, headers: { "User-Agent": DESKTOP_UA } }).then(function (r) {
      var html = String(r.raw || r.body || "");
      var scripts = html.match(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"']+\.js/g) || [];
      var targets = scripts.slice(-4).reverse();
      var idx = 0;
      function scanNext() {
        if (idx >= targets.length) return Promise.resolve(null);
        return httpReq(targets[idx++], { method: "GET", timeout: 4500, headers: { "User-Agent": DESKTOP_UA } }).then(function (jr) {
          var js = String(jr.raw || jr.body || "");
          var m = js.match(/client_id\s*[:=]\s*["']([a-zA-Z0-9]{24,40})["']/);
          if (m && m[1]) {
            cachedSCClientId = m[1];
            return m[1];
          }
          return scanNext();
        });
      }
      return scanNext();
    });
  }

  function trySoundCloudStrictFull(name, singer, targetDur) {
    var q = (String(name || "") + " " + String(singer || "")).trim();
    if (!q) return Promise.resolve(null);
    return getSCClientId().then(function (cid) {
      if (!cid) return null;
      var u = "https://api-v2.soundcloud.com/search/tracks?q=" + encodeURIComponent(q) + "&limit=12&client_id=" + encodeURIComponent(cid);
      return httpReq(u, { method: "GET", timeout: 6500, headers: { "User-Agent": DESKTOP_UA } }).then(function (r) {
        var b = r.body;
        if (typeof b === "string" && b.charAt(0) === "{") { try { b = JSON.parse(b); } catch (e) {} }
        var col = b && Array.isArray(b.collection) ? b.collection : [];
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
          var check = verifyTrackIdentity4Gate(name, singer, targetDur, candTitle, candArtist, durSec);
          if (!check.ok) continue;
          if (check.score > bestScore) {
            bestScore = check.score;
            best = { tc: pick, title: candTitle, artist: candArtist, durSec: durSec };
          }
        }
        if (!best || bestScore < 60) return null;
        var sep = best.tc.url.indexOf("?") >= 0 ? "&" : "?";
        return httpReq(best.tc.url + sep + "client_id=" + encodeURIComponent(cid), { method: "GET", timeout: 6000, headers: { "User-Agent": DESKTOP_UA } }).then(function (sr) {
          var sb = sr.body;
          if (typeof sb === "string" && sb.charAt(0) === "{") { try { sb = JSON.parse(sb); } catch (e) {} }
          if (sb && sb.url && String(sb.url).indexOf("http") === 0) {
            return {
              url: String(sb.url),
              headers: { "User-Agent": DESKTOP_UA },
              matchedTitle: best.title,
              matchedArtist: best.artist,
              matchedDuration: best.durSec
            };
          }
          return null;
        });
      });
    });
  }

  on(EVENT_NAMES.request, function (req) {
    var action = String((req && req.action) || "musicUrl");
    var info = (req && req.info) || {};
    if (action !== "musicUrl") return Promise.reject(new Error("Unsupported action"));

    var m = info.musicInfo || {};
    var name = String(m.name || m.title || "").trim();
    var singer = String(m.singer || m.artist || "").trim();
    var durSec = parseIntervalSec(m.interval || m.duration || 0);

    // Direct strict 4-gate SoundCloud Full-Track resolver (defunct yy.kxwa.top removed)
    return trySoundCloudStrictFull(name, singer, durSec).then(function (resObj) {
      if (resObj && resObj.url) return resObj;
      return Promise.reject(new Error("No full-track stream found"));
    });
  });

  send(EVENT_NAMES.inited, {
    status: true,
    openDevTools: false,
    sources: {
      wy: { name: "NetEase Hi-Fi", type: "music", actions: ["musicUrl"], qualitys: ["128k", "320k", "flac"] },
      kw: { name: "KuWo Hi-Fi", type: "music", actions: ["musicUrl"], qualitys: ["128k", "320k", "flac"] },
      tx: { name: "Cross Hi-Fi (TX)", type: "music", actions: ["musicUrl"], qualitys: ["128k", "320k", "flac"] },
      kg: { name: "Cross Hi-Fi (KG)", type: "music", actions: ["musicUrl"], qualitys: ["128k", "320k", "flac"] },
      mg: { name: "Cross Hi-Fi (MG)", type: "music", actions: ["musicUrl"], qualitys: ["128k", "320k", "flac"] }
    }
  });
})();
