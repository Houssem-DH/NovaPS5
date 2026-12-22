import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { open } from '@tauri-apps/plugin-dialog'
import type { LibraryApi } from '@shared/types'

const ARCHIVES = ['zip', 'rar', '7z', 'tar', 'tgz', 'gz', 'xz']

function subscribe<T>(event: string, callback: (value: T) => void): () => void {
  const dispose = listen<T>(event, (message) => callback(message.payload))
  return () => void dispose.then((off) => off())
}

export const desktopApi: LibraryApi = {
  appInfo: () => invoke('app_info'),
  selectFolder: () => open({ directory: true, multiple: false }),
  selectArchive: () =>
    open({ multiple: false, filters: [{ name: 'PS5 dump archive', extensions: ARCHIVES }] }),
  detect: (sourcePath) => invoke('game_detect', { sourcePath }),
  list: () => invoke('library_list'),
  scan: () => invoke('library_scan'),
  onLibraryChanged: (callback) => subscribe('library:changed', callback),
  install: (req) => invoke('install_start', { req }),
  onInstallProgress: (callback) => subscribe('install:progress', callback),
  launch: (id) => invoke('game_launch', { id }),
  stop: (id) => invoke('game_stop', { id }),
  setDetails: (id, patch) => invoke('game_set_details', { id, patch }),
  trophies: (id) => invoke('game_trophies', { id }),
  activity: () => invoke('activity_overview'),
  saves: (id) => invoke('game_saves', { id }),
  backUpSaves: (id) => invoke('game_saves_back_up', { id }),
  restoreSaves: (id, name) => invoke('game_saves_restore', { id, name }),
  deleteSaveBackup: (id, name) => invoke('game_saves_delete', { id, name }),
  setFullscreen: (on) => invoke('window_set_fullscreen', { on }),
  onGameFailed: (callback) => subscribe('game:failed', callback),
  rename: (id, name) => invoke('game_rename', { id, name }),
  openFolder: (id) => invoke('game_open_folder', { id }),
  remove: (id) => invoke('game_remove', { id }),
  displays: () => invoke('app_displays'),
  gpus: () => invoke('app_gpus'),
  system: () => invoke('app_system'),
  session: (id) => invoke('game_session', { id }),
  diagnostics: (id) => invoke('game_diagnostics', { id }),
  screenshots: (id) => invoke('game_screenshots', { id }),
  performance: (id) => invoke('game_performance', { id }),
  setGameGraphics: (id, patch) => invoke('game_set_graphics', { id, patch }),
  setGameCompatibility: (id, patch) => invoke('game_set_compatibility', { id, patch }),
  trophyPackage: (id) => invoke('game_trophy_package', { id }),
  clearShaderCache: (id) => invoke('game_clear_shader_cache', { id }),
  // The install time makes a reinstall show its new art instead of the cached one.
  artUrl: (game, file) =>
    file ? `${convertFileSrc(`${game.installPath}/${file}`)}?v=${game.installedAt}` : null,
  runBootstrap: () => invoke('runtime_bootstrap'),
  onBootstrapStep: (callback) => subscribe('bootstrap:step', callback),
  setGamesDir: (dir) => invoke('settings_set_games_dir', { dir }),
  checkForUpdates: () => invoke('app_update_check'),
  openExternal: (url) => invoke('open_external', { url }),
  openDisplaySettings: () => invoke('open_display_settings'),
  storeRegions: () => invoke('store_regions'),
  storeSettings: () => invoke('store_settings_get'),
  storeSetSettings: (patch) => invoke('store_settings_set', { patch }),
  storeSearch: (query) => invoke('store_search', { query }),
  storeFeatured: () => invoke('store_featured'),
  storeLibrary: () => invoke('store_library'),
  storeAdd: (game) => invoke('store_add', { game }),
  storeRemove: (id) => invoke('store_remove', { id }),
  storeSetDownload: (id, url) => invoke('store_set_download', { id, url }),
  storeInstall: (id, target) => invoke('store_install', { id, target }),
  storeCancelDownload: (jobId) => invoke('store_cancel', { jobId }),
  onStoreProgress: (callback) => subscribe('store:progress', callback)
}

declare global {
  interface Window {
    api: LibraryApi
  }
}
window.api = desktopApi
