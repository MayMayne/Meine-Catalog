"use strict";

var axios = require("axios");

var DESKTOP_UA = "Mozilla/5.0 (Macintosh; Intel Mac OS X 14_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
var cachedClientId = null;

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

function hdCover(url) {
  var u = String(url || "").trim();
  if (!u) return "";
  return u.replace("-large.", "-t500x500.").replace("-t200x200.", "-t500x500.").replace("-badge.", "-t500x500.");
}

async function getClientId() {
  try {
    if (typeof __nativeSoundCloudClientID === "function") {
      var n = __nativeSoundCloudClientID();
      if (n) { cachedClientId = String(n); return cachedClientId; }
    }
    if (typeof globalThis !== "undefined" && globalThis.__scClientId) {
      cachedClientId = String(globalThis.__scClientId);
      return cachedClientId;
    }
  } catch (e) {}
  if (cachedClientId) return cachedClientId;
  try {
    var htmlRes = await axios.get("https://soundcloud.com", { headers: { "User-Agent": DESKTOP_UA }, timeout: 5500 });
    var scripts = String(htmlRes.data || "").match(/https:\/\/a-v2\.sndcdn\.com\/assets\/[^"']+\.js/g) || [];
    var tail = scripts.slice(-5).reverse();
    for (var i = 0; i < tail.length; i++) {
      try {
        var jsRes = await axios.get(tail[i], { headers: { "User-Agent": DESKTOP_UA }, timeout: 4500 });
        var m = String(jsRes.data || "").match(/client_id\s*[:=]\s*["']([a-zA-Z0-9]{24,40})["']/);
        if (m && m[1]) {
          cachedClientId = m[1];
          return cachedClientId;
        }
      } catch (e) {}
    }
  } catch (e) {}
  return null;
}

function pickFullTranscoding(tr) {
  if (!tr || tr.policy === "SNIP" || tr.monetization_model === "SUB_HIGH_TIER") return null;
  var durSec = Math.round(Number(tr.duration || 0) / 1000);
  if (durSec < 60) return null; // Reject 30s previews & short clips
  var tcs = (tr.media && Array.isArray(tr.media.transcodings)) ? tr.media.transcodings : [];
  var hlsMp4 = null;
  for (var i = 0; i < tcs.length; i++) {
    var tc = tcs[i];
    if (!tc || !tc.url || tc.snipped) continue;
    var uLow = String(tc.url).toLowerCase();
    if (uLow.indexOf("/preview/") >= 0 || uLow.indexOf("encrypted") >= 0) continue;
    var proto = String((tc.format && tc.format.protocol) || "").toLowerCase();
    var mime = String((tc.format && tc.format.mime_type) || "").toLowerCase();
    if (proto.indexOf("encrypted") >= 0 || mime.indexOf("ogg") >= 0 || mime.indexOf("opus") >= 0) continue;
    if (proto === "progressive") return tc;
    // Skip hls:audio/mpegurl and hls:audio/mpeg (404 on SoundCloud) — only accept unencrypted hls with audio/mp4 (aac)
    if (!hlsMp4 && proto === "hls" && mime.indexOf("audio/mp4") >= 0 && mime.indexOf("mpegurl") < 0) hlsMp4 = tc;
  }
  return hlsMp4;
}

function mapTrack(tr, albumFallback) {
  var pick = pickFullTranscoding(tr);
  if (!pick) return null;
  return {
    id: String(tr.id),
    title: cleanText(tr.title),
    artist: cleanText((tr.user && tr.user.username) || "SoundCloud"),
    album: cleanText((tr.publisher_metadata && tr.publisher_metadata.album_title) || tr.genre || albumFallback || "SoundCloud Full-Track"),
    artwork: hdCover(tr.artwork_url || (tr.user && tr.user.avatar_url) || ""),
    duration: Math.round(Number(tr.duration || 0) / 1000),
    _tcUrl: pick.url
  };
}

async function queryFullTracks(query, limit, offset, albumLabel, filterUnrequestedVariants) {
  var cid = await getClientId();
  if (!cid) return [];
  var res = await axios.get("https://api-v2.soundcloud.com/search/tracks", {
    params: { q: query, limit: limit || 30, offset: offset || 0, client_id: cid },
    headers: { "User-Agent": DESKTOP_UA },
    timeout: 7500
  });
  var col = (res.data && Array.isArray(res.data.collection)) ? res.data.collection : [];
  var wantVariants = filterUnrequestedVariants ? extractVariantSet(query) : null;
  var out = [];
  for (var i = 0; i < col.length; i++) {
    var item = mapTrack(col[i], albumLabel);
    if (!item) continue;
    if (wantVariants) {
      var candVariants = extractVariantSet(item.title);
      var blocked = false;
      for (var tag in candVariants) {
        if (!wantVariants[tag]) { blocked = true; break; }
      }
      if (blocked) continue;
      if (computeVnDiacriticMismatchCount(query, item.title).mismatches > 0) continue;
    }
    out.push(item);
  }
  return out;
}

function getSCAuthStatus() {
  try {
    if (typeof __meineMusicAuthStatus === "function") {
      var st = __meineMusicAuthStatus("mf_soundcloud_full");
      if (st && typeof st === "object") return st;
    }
  } catch (e) {}
  return { signedIn: false, userId: "" };
}

function isSCAuthSignedIn() {
  return !!getSCAuthStatus().signedIn;
}

async function fetchSCForYou(mode) {
  var cid = await getClientId();
  if (!cid) return [];
  var out = [];
  var seen = {};
  function pushTrack(tr, label) {
    var mapped = mapTrack(tr, label);
    if (mapped && !seen[mapped.id]) {
      seen[mapped.id] = true;
      out.push(mapped);
    }
  }

  try {
    if (mode === "sc_foryou_mixed") {
      var msRes = await axios.get("https://api-v2.soundcloud.com/mixed-selections", {
        params: { client_id: cid, limit: 12 },
        headers: { "User-Agent": DESKTOP_UA },
        timeout: 7500
      });
      var selections = (msRes.data && Array.isArray(msRes.data.collection)) ? msRes.data.collection : [];
      var stubIds = [];
      for (var si = 0; si < selections.length; si++) {
        var pls = (selections[si] && selections[si].items && Array.isArray(selections[si].items.collection)) ? selections[si].items.collection : [];
        for (var pi = 0; pi < pls.length; pi++) {
          var trs = Array.isArray(pls[pi] && pls[pi].tracks) ? pls[pi].tracks : [];
          for (var ti = 0; ti < trs.length; ti++) {
            var t = trs[ti];
            if (!t || !t.id) continue;
            var mapped = mapTrack(t, "Mixed For You");
            if (mapped && !seen[mapped.id]) {
              seen[mapped.id] = true;
              out.push(mapped);
            } else if (!t.media && stubIds.length < 35) {
              stubIds.push(String(t.id));
            }
          }
        }
      }
      if (out.length < 25 && stubIds.length) {
        var hyd = await axios.get("https://api-v2.soundcloud.com/tracks", {
          params: { ids: stubIds.slice(0, 30).join(","), client_id: cid },
          headers: { "User-Agent": DESKTOP_UA },
          timeout: 7000
        });
        var arr = Array.isArray(hyd.data) ? hyd.data : [];
        for (var hi = 0; hi < arr.length; hi++) pushTrack(arr[hi], "Mixed For You");
      }
      return out;
    }

    if (mode === "sc_foryou_stream") {
      var stRes = await axios.get("https://api-v2.soundcloud.com/stream", {
        params: { client_id: cid, limit: 40 },
        headers: { "User-Agent": DESKTOP_UA },
        timeout: 7500
      });
      var stCol = (stRes.data && Array.isArray(stRes.data.collection)) ? stRes.data.collection : [];
      for (var i = 0; i < stCol.length; i++) {
        var row = stCol[i];
        if (row && row.track) pushTrack(row.track, "SoundCloud Stream");
        else if (row && row.playlist && Array.isArray(row.playlist.tracks)) {
          for (var j = 0; j < row.playlist.tracks.length; j++) pushTrack(row.playlist.tracks[j], "SoundCloud Stream");
        }
      }
      return out;
    }

    if (mode === "sc_foryou_likes") {
      var uid = String(getSCAuthStatus().userId || "").trim();
      if (!uid) {
        var meRes = await axios.get("https://api-v2.soundcloud.com/me", {
          params: { client_id: cid },
          headers: { "User-Agent": DESKTOP_UA },
          timeout: 6500
        });
        uid = String((meRes.data && meRes.data.id) || "").trim();
      }
      if (!uid) return [];
      var lkRes = await axios.get("https://api-v2.soundcloud.com/users/" + encodeURIComponent(uid) + "/track_likes", {
        params: { client_id: cid, limit: 40 },
        headers: { "User-Agent": DESKTOP_UA },
        timeout: 7500
      });
      var lkCol = (lkRes.data && Array.isArray(lkRes.data.collection)) ? lkRes.data.collection : [];
      for (var li = 0; li < lkCol.length; li++) {
        var lrow = lkCol[li];
        pushTrack((lrow && lrow.track) || lrow, "SoundCloud Likes");
      }
      return out;
    }
  } catch (e) {}
  return out;
}

module.exports = {
  platform: "SoundCloud Full-Track",
  author: "Meine Audio Team",
  version: "1.1.0",
  supportedSearchType: ["music"],
  cacheControl: "no-cache",

  getTopLists: async function () {
    var groups = [];
    if (isSCAuthSignedIn()) {
      groups.push({
        title: "Đề xuất cho bạn",
        data: [
          { id: "sc_foryou_mixed", title: "Mixed For You · Daily Drops", description: "Playlist & ca khúc tuyển chọn cá nhân hóa trên SoundCloud (100% trọn bài)", coverImg: "https://i1.sndcdn.com/artworks-000604569081-9t9d0m-t500x500.jpg" },
          { id: "sc_foryou_stream", title: "Stream (Đang theo dõi)", description: "Bản phát hành & repost mới nhất từ nghệ sĩ bạn theo dõi", coverImg: "https://i1.sndcdn.com/artworks-000632411220-8a1b2c-t500x500.jpg" },
          { id: "sc_foryou_likes", title: "Bài hát đã thích (Likes)", description: "Kho nhạc bạn đã thả tim trên SoundCloud (lọc 100% bản đầy đủ)", coverImg: "https://i1.sndcdn.com/artworks-000557941620-0q0k0l-t500x500.jpg" }
        ]
      });
    }

    groups.push({
      title: "SoundCloud Full-Track (Lọc 100% Bản Đầy Đủ)",
      data: [
        { id: "vpop_hot", title: "V-Pop & Nhạc Việt Full-Track", description: "Nhạc trẻ Việt Nam, Indie & Ballad trọn bài (đã lọc 100% bản preview 30s)", coverImg: "https://i1.sndcdn.com/artworks-000604569081-9t9d0m-t500x500.jpg" },
        { id: "vn_lofi", title: "Lofi & Chill Việt Nam", description: "Nhạc Lofi, Acoustic & Chill thư giãn trọn bài", coverImg: "https://i1.sndcdn.com/artworks-000557941620-0q0k0l-t500x500.jpg" },
        { id: "vinahouse", title: "Vinahouse & EDM Remix Việt", description: "Remix, Nonstop & EDM Việt chất lượng cao", coverImg: "https://i1.sndcdn.com/artworks-000512121011-2j3k4l-t500x500.jpg" },
        { id: "global_pop", title: "US-UK & Global Full-Track", description: "Pop, R&B & Electronic quốc tế trọn bài không giới hạn", coverImg: "https://i1.sndcdn.com/artworks-000632411220-8a1b2c-t500x500.jpg" }
      ]
    });

    return groups;
  },

  getTopListDetail: async function (topListItem) {
    var id = (topListItem && topListItem.id) || "vpop_hot";
    if (id.indexOf("sc_foryou_") === 0 && isSCAuthSignedIn()) {
      var personal = await fetchSCForYou(id);
      if (personal.length) {
        return { isEnd: true, musicList: personal };
      }
    }
    var queries = {
      vpop_hot: ["nhac tre viet nam", "V-Pop Full-Track", 420],
      vn_lofi: ["lofi chill viet nam", "Lofi & Chill Việt Nam", 600],
      vinahouse: ["vinahouse viet nam", "Vinahouse Remix", 0],
      global_pop: ["pop trending", "Global Full-Track", 420]
    };
    var cfg = queries[id] || queries.vpop_hot;
    var list = await queryFullTracks(cfg[0], 35, 0, cfg[1], false);
    if (cfg[2] > 0) {
      var filtered = list.filter(function (x) { return x.duration > 0 && x.duration <= cfg[2]; });
      if (filtered.length >= 8) list = filtered;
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
    var list = await queryFullTracks(q, limit, offset, "SoundCloud Full-Track", true);
    return { isEnd: list.length < 10, data: list };
  },

  getMediaSource: async function (musicItem) {
    if (!musicItem) return null;
    var cid = await getClientId();
    if (!cid) return null;
    var tcUrl = musicItem._tcUrl || "";
    var matchedTitle = cleanText(musicItem.title || "");
    var matchedArtist = cleanText(musicItem.artist || "");
    var matchedDuration = Number(musicItem.duration || 0);
    if (!tcUrl && musicItem.id) {
      try {
        var rawScId = String(musicItem.id).replace(/^sc_/i, "");
        var trRes = await axios.get("https://api-v2.soundcloud.com/tracks/" + encodeURIComponent(rawScId), {
          params: { client_id: cid },
          headers: { "User-Agent": DESKTOP_UA },
          timeout: 6500
        });
        var pick = pickFullTranscoding(trRes.data);
        if (pick) {
          tcUrl = pick.url;
          if (trRes.data && trRes.data.title) matchedTitle = cleanText(trRes.data.title);
          if (trRes.data && trRes.data.user && trRes.data.user.username) matchedArtist = cleanText(trRes.data.user.username);
          if (trRes.data && trRes.data.duration) matchedDuration = Math.round(Number(trRes.data.duration) / 1000);
        }
      } catch (e) {}
    }
    if (!tcUrl || tcUrl.indexOf("/preview/") >= 0 || tcUrl.toLowerCase().indexOf("encrypted") >= 0) return null;
    var sep = tcUrl.indexOf("?") >= 0 ? "&" : "?";
    var res = await axios.get(tcUrl + sep + "client_id=" + encodeURIComponent(cid), {
      headers: { "User-Agent": DESKTOP_UA },
      timeout: 6500
    });
    if (res.data && res.data.url && String(res.data.url).indexOf("http") === 0) {
      return {
        url: String(res.data.url),
        headers: { "User-Agent": DESKTOP_UA },
        matchedTitle: matchedTitle,
        matchedArtist: matchedArtist,
        matchedDuration: matchedDuration
      };
    }
    return null;
  }
};
