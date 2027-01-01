"use strict";
const axios = require("axios");

const MXM_BASE = "https://apic-appmobile.musixmatch.com/ws/1.1";
const MXM_UA = "Musixmatch/2024.11 (iPhone; iOS 17.5; Scale/3.00)";
const MXM_HEADERS = {
  "User-Agent": MXM_UA,
  Cookie: "AWSELB=0; AWSELBCORS=0",
  Accept: "application/json"
};
const ok = () => true;

let cachedToken = "";
let tokenExpiresAt = 0;

function clean(s) {
  return String(s || "")
    .replace(/\.(mp3|flac|m4a|wav|aac|ogg|opus)$/i, "")
    .replace(/^\d{1,3}\s*[-._)]\s*/, "")
    .replace(/\s*[\(\[](?:official\s*(?:music\s*)?(?:video|mv|audio|lyrics?)|lyrics?\s*video|hd|4k|320\s*kbps|lossless|flac)[^\)\]]*[\)\]]/gi, "")
    .replace(/\s+-\s+topic$/i, "")
    .replace(/\s+/g, " ")
    .trim();
}

function fmtSec(sec) {
  const s = Math.max(0, Number(sec) || 0);
  const m = Math.floor(s / 60);
  const rem = (s - m * 60).toFixed(2).padStart(5, "0");
  return `${String(m).padStart(2, "0")}:${rem}`;
}

function richSyncToElrc(richSyncBody) {
  let arr;
  try {
    arr = typeof richSyncBody === "string" ? JSON.parse(richSyncBody) : richSyncBody;
  } catch {
    return "";
  }
  if (!Array.isArray(arr) || !arr.length) return "";
  const lines = [];
  for (const row of arr) {
    if (!row || typeof row !== "object") continue;
    const ts = Number(row.ts);
    if (!Number.isFinite(ts) || ts < 0) continue;
    const tokens = Array.isArray(row.l) ? row.l : [];
    if (tokens.length > 0) {
      let line = `[${fmtSec(ts)}] `;
      for (const tok of tokens) {
        const ch = String(tok?.c ?? "");
        const off = Number(tok?.o) || 0;
        if (!ch) continue;
        if (/^\s+$/.test(ch)) {
          line += ch;
        } else {
          line += `<${fmtSec(ts + off)}>${ch}`;
        }
      }
      const te = Number(row.te);
      if (Number.isFinite(te) && te > ts) {
        line += `<${fmtSec(te)}>`;
      }
      lines.push(line.trimEnd());
    } else if (row.x) {
      lines.push(`[${fmtSec(ts)}] ${String(row.x).trim()}`);
    }
  }
  return lines.join("\n").trim();
}

async function getToken(force) {
  const now = Date.now();
  if (!force && cachedToken && now < tokenExpiresAt) return cachedToken;
  try {
    const r = await axios.get(`${MXM_BASE}/token.get`, {
      params: { app_id: "mac-ios-v2.0", format: "json" },
      headers: MXM_HEADERS,
      timeout: 5500,
      validateStatus: ok
    });
    const j = typeof r.data === "string" ? JSON.parse(r.data) : r.data;
    const tok = String(j?.message?.body?.user_token || "").trim();
    if (tok && tok.length > 10 && !tok.toLowerCase().includes("upgradeonly")) {
      cachedToken = tok;
      tokenExpiresAt = now + 20 * 60 * 1000;
      return tok;
    }
  } catch {}
  return "";
}

async function mxmGet(endpoint, params) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const tok = await getToken(attempt === 1);
    if (!tok) return null;
    try {
      const r = await axios.get(`${MXM_BASE}/${endpoint}`, {
        params: { app_id: "mac-ios-v2.0", format: "json", usertoken: tok, ...params },
        headers: MXM_HEADERS,
        timeout: 6000,
        validateStatus: ok
      });
      if (r.status !== 200 || !r.data) continue;
      const j = typeof r.data === "string" ? JSON.parse(r.data) : r.data;
      const code = Number(j?.message?.header?.status_code || 0);
      if (code === 401 || code === 403) {
        cachedToken = "";
        tokenExpiresAt = 0;
        continue;
      }
      if (code === 200) return j?.message?.body || null;
      return null;
    } catch {}
  }
  return null;
}

async function fetchLyricByTrackId(trackId, hasRich, hasSub) {
  if (!trackId) return "";
  if (hasRich !== 0) {
    const rb = await mxmGet("track.richsync.get", { track_id: String(trackId) });
    const rawRich = String(rb?.richsync?.richsync_body || "").trim();
    if (rawRich && !rawRich.toLowerCase().includes("wob gopini")) {
      const elrc = richSyncToElrc(rawRich);
      if (elrc.length > 20) return elrc;
    }
  }
  if (hasSub !== 0) {
    const sb = await mxmGet("track.subtitle.get", { track_id: String(trackId), subtitle_format: "lrc" });
    const rawSub = String(sb?.subtitle?.subtitle_body || "").trim();
    if (rawSub && rawSub.includes("[") && !rawSub.toLowerCase().includes("wob gopini")) {
      return rawSub;
    }
  }
  return "";
}

async function search(query, page) {
  if (page && page > 1) return { isEnd: true, data: [] };
  const raw = String(query || "").trim();
  if (!raw) return { isEnd: true, data: [] };
  const parts = raw.split(/\s+[-–—|]\s+/);
  const title = parts.length >= 2 ? clean(parts[0]) : clean(raw);
  const artist = parts.length >= 2 ? clean(parts.slice(1).join(" ")) : "";

  const rows = [];
  const seen = new Set();

  // 1) Try exact matcher first when title+artist are clearly separated
  if (artist) {
    const mb = await mxmGet("matcher.track.get", { q_track: title, q_artist: artist });
    const mt = mb?.track;
    if (mt?.track_id && (mt.has_richsync || mt.has_subtitles)) {
      const tid = String(mt.track_id);
      seen.add(tid);
      rows.push({
        id: "mxm_" + tid,
        trackId: tid,
        title: String(mt.track_name || title),
        artist: String(mt.artist_name || artist),
        album: String(mt.album_name || ""),
        duration: Math.round(Number(mt.track_length) || 0),
        hasRich: Number(mt.has_richsync) || 0,
        hasSub: Number(mt.has_subtitles) || 0
      });
    }
  }

  // 2) Search synced tracks by relevance (q_track_artist when unsplit; never sort by global rating!)
  const sParams = {
    f_has_subtitles: "1",
    page_size: "8",
    page: "1"
  };
  if (artist) {
    sParams.q_track = title;
    sParams.q_artist = artist;
  } else {
    sParams.q_track_artist = title;
  }
  const sb = await mxmGet("track.search", sParams);
  const list = Array.isArray(sb?.track_list) ? sb.track_list : [];
  for (const wrap of list) {
    const t = wrap?.track;
    if (!t?.track_id) continue;
    const tid = String(t.track_id);
    if (seen.has(tid)) continue;
    seen.add(tid);
    rows.push({
      id: "mxm_" + tid,
      trackId: tid,
      title: String(t.track_name || ""),
      artist: String(t.artist_name || ""),
      album: String(t.album_name || ""),
      duration: Math.round(Number(t.track_length) || 0),
      hasRich: Number(t.has_richsync) || 0,
      hasSub: Number(t.has_subtitles) || 0
    });
  }
  return { isEnd: true, data: rows.slice(0, 8) };
}

async function getLyric(item) {
  if (!item) return { rawLrc: "" };
  let tid = String(item.trackId || "").trim();
  if (!tid && String(item.id || "").startsWith("mxm_")) tid = String(item.id).slice(4);
  if (tid) {
    const lrc = await fetchLyricByTrackId(tid, item.hasRich, item.hasSub);
    if (lrc) return { rawLrc: lrc };
  }
  const title = clean(item.title || item.name || "");
  const artist = clean(item.artist || item.singer || "");
  if (!title) return { rawLrc: "" };
  const mParams = { q_track: title };
  if (artist) mParams.q_artist = artist;
  const dur = Math.round(Number(item.duration) || 0);
  if (dur > 10) mParams.q_duration = String(dur);
  const mb = await mxmGet("matcher.track.get", mParams);
  const mt = mb?.track;
  if (mt?.track_id) {
    const lrc = await fetchLyricByTrackId(mt.track_id, mt.has_richsync, mt.has_subtitles);
    if (lrc) return { rawLrc: lrc };
  }
  const sr = await search(artist ? `${title} - ${artist}` : title, 1);
  for (const r of (sr.data || []).slice(0, 3)) {
    const lrc = await fetchLyricByTrackId(r.trackId, r.hasRich, r.hasSub);
    if (lrc) return { rawLrc: lrc };
  }
  return { rawLrc: "" };
}

module.exports = {
  platform: "Musixmatch",
  version: "1.0.0",
  author: "Meine",
  srcUrl: "https://cdn.jsdelivr.net/gh/MayMayne/Meine-Catalog@main/sources/meine/music/mf_lrc_musixmatch.js",
  supportedSearchType: ["music", "lyric"],
  search,
  getLyric
};
