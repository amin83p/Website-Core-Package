'use strict';

const mediaLibrary = require('./schoolDailyFeatureMediaLibraryService');
const payItForwardService = require('./payItForwardService');

const MAX_PLAYLIST_TRACKS = 50;
const MS_MIN = 0;
const MS_MAX = 120000;

const DEFAULT_PRESENTATION = Object.freeze({
  preShowMs: 2000,
  spotlightMs: 2200,
  modalDisplayMs: 10000,
  postCloseMs: 2000,
  idleResumeMs: 5000
});

const DEFAULT_AUDIO_LIMITS = Object.freeze({
  maxFileMb: 2,
  maxPlaylistTotalMb: 20
});

const MB_MIN = 1;
const MB_MAX_FILE = 50;
const MB_MAX_PLAYLIST_TOTAL = 500;

function cleanString(value, max = 260) {
  const text = String(value ?? '').replace(/\0/g, '').trim();
  if (!text) return '';
  return text.length > max ? text.slice(0, max) : text;
}

function clampMs(value, fallback) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number.parseInt(String(value).trim(), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(MS_MIN, Math.min(MS_MAX, n));
}

function normalizePlaylistTrack(raw, order) {
  if (!raw || typeof raw !== 'object') return null;
  const url = cleanString(raw.url, 2000);
  if (!url) return null;
  return {
    url,
    fileName: cleanString(raw.fileName || raw.name || raw.originalName, 260) || 'Audio track',
    mimeType: cleanString(raw.mimeType || raw.mimetype, 120),
    sizeBytes: Number.isFinite(Number(raw.sizeBytes))
      ? Math.max(0, Math.floor(Number(raw.sizeBytes)))
      : (Number.isFinite(Number(raw.size)) ? Math.max(0, Math.floor(Number(raw.size))) : 0),
    source: cleanString(raw.source, 32) || 'library',
    order: Number.isFinite(Number(order)) ? Math.max(0, Math.floor(Number(order))) : 0
  };
}

function clampMb(value, fallback, maxCap = MB_MAX_FILE) {
  if (value === undefined || value === null || value === '') return fallback;
  const n = Number.parseInt(String(value).trim(), 10);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(MB_MIN, Math.min(maxCap, n));
}

function normalizeAudioLimits(raw = {}) {
  const base = raw && typeof raw === 'object' ? raw : {};
  return {
    maxFileMb: clampMb(base.maxFileMb, DEFAULT_AUDIO_LIMITS.maxFileMb, MB_MAX_FILE),
    maxPlaylistTotalMb: clampMb(
      base.maxPlaylistTotalMb,
      DEFAULT_AUDIO_LIMITS.maxPlaylistTotalMb,
      MB_MAX_PLAYLIST_TOTAL
    )
  };
}

function normalizePresentation(raw = {}) {
  const base = raw && typeof raw === 'object' ? raw : {};
  return {
    preShowMs: clampMs(base.preShowMs, DEFAULT_PRESENTATION.preShowMs),
    spotlightMs: clampMs(base.spotlightMs, DEFAULT_PRESENTATION.spotlightMs),
    modalDisplayMs: clampMs(base.modalDisplayMs, DEFAULT_PRESENTATION.modalDisplayMs),
    postCloseMs: clampMs(base.postCloseMs, DEFAULT_PRESENTATION.postCloseMs),
    idleResumeMs: clampMs(base.idleResumeMs, DEFAULT_PRESENTATION.idleResumeMs)
  };
}

function normalizeFromStored(raw = {}) {
  const base = raw && typeof raw === 'object' ? raw : {};
  const list = Array.isArray(base.audioPlaylist) ? base.audioPlaylist : [];
  const audioPlaylist = list
    .map((row, index) => normalizePlaylistTrack(row, index))
    .filter(Boolean)
    .slice(0, MAX_PLAYLIST_TRACKS)
    .map((row, index) => ({ ...row, order: index }));
  return {
    audioPlaylist,
    presentation: normalizePresentation(base.presentation),
    audioLimits: normalizeAudioLimits(base.audioLimits)
  };
}

function resolveSettings(patch = {}) {
  return normalizeFromStored({
    audioPlaylist: patch.audioPlaylist,
    presentation: { ...DEFAULT_PRESENTATION, ...(patch.presentation && typeof patch.presentation === 'object' ? patch.presentation : {}) },
    audioLimits: patch.audioLimits
  });
}

async function validateAndNormalizeInput(user, body = {}) {
  const input = body && typeof body === 'object' ? body : {};
  const tracks = Array.isArray(input.audioPlaylist) ? input.audioPlaylist : [];
  if (tracks.length > MAX_PLAYLIST_TRACKS) {
    const error = new Error(`Playlist cannot exceed ${MAX_PLAYLIST_TRACKS} tracks.`);
    error.statusCode = 400;
    throw error;
  }
  const normalizedTracks = tracks
    .map((row, index) => normalizePlaylistTrack(row, index))
    .filter(Boolean);
  if (normalizedTracks.length !== tracks.length) {
    const error = new Error('Each playlist track must include a valid audio URL.');
    error.statusCode = 400;
    throw error;
  }
  const changes = normalizedTracks.map((ref) => ['audio', { ...ref, source: ref.source || 'library' }]);
  if (changes.length) {
    await mediaLibrary.validatePayItForwardMedia(user, changes);
    changes.forEach(([, ref], index) => {
      normalizedTracks[index].sizeBytes = ref.sizeBytes ?? normalizedTracks[index].sizeBytes;
    });
  }
  const presentation = normalizePresentation(input.presentation);
  const audioLimits = normalizeAudioLimits(input.audioLimits);

  const maxFileBytes = audioLimits.maxFileMb * 1024 * 1024;
  const maxPlaylistBytes = audioLimits.maxPlaylistTotalMb * 1024 * 1024;
  let playlistTotal = 0;
  for (const track of normalizedTracks) {
    const size = Number(track.sizeBytes || 0);
    if (size > maxFileBytes) {
      const error = new Error(`Each playlist audio file must be ${audioLimits.maxFileMb} MB or smaller.`);
      error.statusCode = 400;
      throw error;
    }
    playlistTotal += size;
  }
  if (playlistTotal > maxPlaylistBytes) {
    const error = new Error(
      `Playlist audio total must be ${audioLimits.maxPlaylistTotalMb} MB or smaller (current selection is about ${Math.ceil(playlistTotal / (1024 * 1024))} MB).`
    );
    error.statusCode = 400;
    throw error;
  }

  return {
    audioPlaylist: normalizedTracks.map((row, index) => ({ ...row, order: index })),
    presentation,
    audioLimits
  };
}

async function resolveAudioMaxFileMbForOrg(activeOrgId, fallbackMb = DEFAULT_AUDIO_LIMITS.maxFileMb) {
  const payItForwardGallerySettingsModel = require('../../models/school/payItForwardGallerySettingsModel');
  const stored = await payItForwardGallerySettingsModel.getForOrg(activeOrgId);
  const limits = normalizeAudioLimits(stored?.audioLimits);
  return limits.maxFileMb || fallbackMb;
}

module.exports = {
  DEFAULT_PRESENTATION,
  DEFAULT_AUDIO_LIMITS,
  MAX_PLAYLIST_TRACKS,
  resolveSettings,
  normalizeFromStored,
  normalizeAudioLimits,
  validateAndNormalizeInput,
  resolveAudioMaxFileMbForOrg
};