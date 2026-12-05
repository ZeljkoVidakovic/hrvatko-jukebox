export const PRODUCT_NAME = 'Hrvatko Jukebox';
export const DEFAULT_PORT = 8787;
export const MDNS_SERVICE = '_hrvatko-jukebox._tcp';
export const ANDROID_APP_ID = 'com.hrvatko.jukebox';

export const AUDIO_EXTENSIONS = [
  'mp3',
  'flac',
  'm4a',
  'aac',
  'ogg',
  'oga',
  'opus',
  'wav',
  'wma',
  'aiff',
  'alac',
] as const;

export const BROWSER_PLAYABLE = new Set(['mp3', 'aac', 'm4a', 'ogg', 'oga', 'opus', 'wav', 'flac']);

export const NICKNAME_MIN = 1;
export const NICKNAME_MAX = 24;
export const MAX_USERS = 100;
export const MAX_WS_PER_USER = 3;
export const ADD_RATE_PER_MINUTE = 10;
export const LOGIN_FAILS_PER_IP = 5;
export const LOGIN_WINDOW_MS = 5 * 60 * 1000;
export const LOGIN_FAILS_GLOBAL = 20;
export const LOGIN_GLOBAL_WINDOW_MS = 60 * 60 * 1000;
export const ADMIN_SESSION_MS = 12 * 60 * 60 * 1000;
export const USER_TOKEN_MS = 30 * 24 * 60 * 60 * 1000;
export const STREAM_TOKEN_MS = 60 * 60 * 1000;
export const SCRYPT_N = 2 ** 15;
export const SCRYPT_R = 8;
export const SCRYPT_P = 1;
