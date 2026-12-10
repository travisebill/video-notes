// Video Notes PWA Service Worker
// 策略：app shell (HTML/CSS/JS/icons) cache-first；JSON 資料 network-first 帶 fallback cache
//
// v1.6-pwa: bump cache version to flush stale app shell after fixing Telegram WebView crash
//           — 2026-07-14: 修 YouTube iframe 預載導致 145 個 WebGL context 超過 mobile 上限
//             + Telegram WebView 崩潰重整 → 改 lazy binding `:src="expanded[video.id] ? getYouTubeEmbedUrl(video) : ''"`
//             + 加 `loading="lazy"` 確保 scroll 內才 load iframe
//             + SW bump 強制所有使用者重抓新 index.html
//           — 詳見 AGENTS.md「Telegram WebView 崩潰」章節
//
// v2.0-pwa: bump cache version to fix jsDelivr 24h cache 延遲（2026-08-01 禮士 UX 反饋）
//           — 改 app.js 抓 .md / transcripts / spoken_script 改走 RAW_BASE（raw GitHub，永遠最新）
//           — getAudioUrl 仍走 CDN_BASE（jsDelivr 因為 audio streaming 需要 Range request 支援，raw GitHub 不支援）
//           — bump CACHE_VERSION 強制 activate 清 APP_SHELL_CACHE + RUNTIME_CACHE，下次開啟 reload 重新 fetch JSON
//           — 詳見 AGENTS.md「video-notes Pages SW cache bump SOP」章節
//
// v2.6-pwa: bump cache version after 2026-09-27 章節 timestamp render bug 修正
//           — docs/app.js chapterLink extension: minutes 由 \d{1,2} 放寬到 \d{1,3}，並新增 H:MM:SS 支援
//           — 原本 >59min 影片（如 2:46:30 Rick Rubin）的章節時間 87:47 會被錯拆成 link(8:47) + 尾巴 "7:47"
//           — app.js binary content 改變 → 必須 bump CACHE_VERSION 觸發 SW activate 清舊 cache
//           — 跟 app.js 的 AUDIO_CACHE_BUST 同步，兩者永遠要一起 bump
// v2.5-pwa: bump cache version after 2026-08-23 Brian Greene 口播稿 # 開頭檔頭重 TTS（4:37 新版）
//           — audio binary content 改變，但 URL pattern 不變 → 必須 bump CACHE_VERSION 觸發 SW activate 清舊 app.js cache
//           — 強制瀏覽器 reload 重新 fetch app.js（含新 AUDIO_CACHE_BUST）→ audio URL 加新 query string
//           — jsDelivr 看到 query string 不同 → 不走舊 cache → 拿新 audio
//           — 跟 app.js 的 AUDIO_CACHE_BUST 同步，兩者永遠要一起 bump
// v2.4-pwa: bump cache version to fix jsDelivr 7-day audio cache（2026-08-20 禮士 UX 反饋）
//           — 實測：jsDelivr @main 對 audio/mpeg 的 cache-control = max-age=604800 (7天)，不是 24h
//           — 改 app.js getAudioUrl 加 ?v=v2.4-pwa query string cache-bust，強制瀏覽器視為新 URL 重新 fetch
//           — audio URL pattern 變動 → 必須 bump CACHE_VERSION 觸發 SW activate 清舊 app.js cache
//           — 跟 app.js 的 AUDIO_CACHE_BUST 同步，兩者永遠要一起 bump
//           — 詳見 AGENTS.md「Pages audio cache 7-day bug (2026-08-20 立)」章節
// 2026-10-06：bump CACHE_VERSION（新增 🎬 解說動畫 tab，app.js binary content 改變）
//           — 必須與 app.js 的 AUDIO_CACHE_BUST 同步 bump，兩者永遠要一起改
//           — 否則舊 app-shell cache 會讓使用者拿到沒有 explainer tab 的舊版 index.html
//
// 2026-10-06 (v2)：bump CACHE_VERSION（SDD 解說片換版：旁白音色修正 613s→687s，binary 42.3MB→55.4MB）
//           — video-notes.json 的 duration/poster 改變 → network-first 下次開啟就會拉到新 JSON
//           — 但 R2 的 mp4/poster URL pattern 不變、binary 卻換了，瀏覽器 HTTP cache 會拿舊檔
//             → JSON 內兩者都加 ?v=2 cache-bust
//           — 依 SOP 與 app.js 的 AUDIO_CACHE_BUST 同步 bump
// 2026-11-14：bump CACHE_VERSION（Dr. David Perlmutter 口播稿重錄 → app.js binary content 改變）
//           — 與 app.js 的 AUDIO_CACHE_BUST 同步 bump，兩者永遠要一起改
// 2026-11-14 (v2)：bump CACHE_VERSION（Perlmutter 逐字稿/筆記內容修正 → SW cache-first 需清舊稿）
//           — 與 app.js 的 AUDIO_CACHE_BUST 同步 bump，兩者永遠要一起改
// 2026-11-14 (v3)：bump CACHE_VERSION（跨 part 術語統一 → SW cache-first 需清舊稿）
//           — 與 app.js 的 AUDIO_CACHE_BUST 同步 bump，兩者永遠要一起改
// 2026-11-14 (v4)：bump CACHE_VERSION（audio CDN 改走 raw.githubusercontent + 新增音檔 network-only 分支）
//           — 與 app.js 的 AUDIO_CACHE_BUST 同步 bump，兩者永遠要一起改
// 2026-11-14 (v5)：bump CACHE_VERSION（音效標記統一 → 逐字稿內容改變，SW cache-first 需清舊稿）
//           — 與 app.js 的 AUDIO_CACHE_BUST 同步 bump，兩者永遠要一起改
// 2026-11-14 (v5)：bump CACHE_VERSION（逐字稿改用 part2 最終版 → 內容改變，SW cache-first 需清舊稿）
//           — 與 app.js 的 AUDIO_CACHE_BUST 同步 bump，兩者永遠要一起改
// 2026-11-30：bump CACHE_VERSION（新增聚焦360 Jeremy Utley 筆記 + 逐字稿語言歸屬重建 + 三格式音檔）
//           — 逐字稿/筆記內容改變，SW cache-first 需清舊稿
// 2026-11-30 (v2)：bump CACHE_VERSION（聚焦360 逐字稿語言歸屬重建 + 金句逐字對齊 + EO 原片連結 + 口播稿改寫重錄）
//           — 逐字稿/筆記內容改變，SW cache-first 需清舊稿
//           — 與 app.js 的 AUDIO_CACHE_BUST 同步 bump，兩者永遠要一起改
// 2026-11-30 (v3)：bump CACHE_VERSION（筆記金句逐字稿重建 + 原始來源影片欄位改名 original_video_url）
//           — .md / .txt 走 raw.githubusercontent 落到下方 app shell cache-first，需清舊快取
//           — 與 app.js 的 AUDIO_CACHE_BUST 同步 bump，兩者永遠要一起改
// 2026-12-10：bump CACHE_VERSION（新增 Dr. Tina Seelig 好運筆記 + 逐字稿 + 三格式音檔）
//           — 新增 .md / .txt 與音檔 → SW cache-first 需清舊快取
//           — 與 app.js 的 AUDIO_CACHE_BUST 同步 bump，兩者永遠要一起改
// 2026-12-10 (v2)：bump CACHE_VERSION（Seelig 筆記事實修正後重建：概念表補回 51 條 + Section 19 標題 + 報紙實驗措辭對齊逐字稿）
//           — .md / .txt 走 raw.githubusercontent 落到下方 runtime cache-first，需清舊稿
//           — 與 app.js 的 AUDIO_CACHE_BUST 同步 bump，兩者永遠要一起改
// 2026-12-10 (v3)：bump CACHE_VERSION（Seelig 音檔導覽時長改為 ffprobe 動態實測，4 分 41 秒 → 4 分 56 秒）
//           — .md 走 raw.githubusercontent cache-first，需清舊稿
//           — 與 app.js 的 AUDIO_CACHE_BUST 同步 bump，兩者永遠要一起改
// 2026-12-10 (v4)：bump CACHE_VERSION（筆記內 ../audio/… 相對連結改寫成 RAW_BASE 絕對 URL）
//           — 修 Pages 站上音檔導覽連結 404（瀏覽器解析成 travisebill.github.io/audio/…）
//           — app.js binary content 改變 → 必須 bump CACHE_VERSION
//           — 與 app.js 的 AUDIO_CACHE_BUST 同步 bump，兩者永遠要一起改
// 2026-12-10 (v5)：bump CACHE_VERSION（Seelig 概念表補回第 52 條「驚喜（Surprise）」）
//           — 筆記 .md 走 raw.githubusercontent 落到 runtime cache-first，需清舊稿
//           — 與 app.js 的 AUDIO_CACHE_BUST 同步 bump，兩者永遠要一起改
// 2026-12-10 (v6)：bump CACHE_VERSION（Seelig 延伸閱讀段用字對齊逐字稿：《Ingenious, the Innovation Engine》、《The Power of Moments》（《決定性瞬間的力量》）、作者名 Viktor Frankl）
//           — 筆記 .md 走 raw.githubusercontent 落到 runtime cache-first，需清舊稿
//           — 與 app.js 的 AUDIO_CACHE_BUST 同步 bump，兩者永遠要一起改
const CACHE_VERSION = 'v2026-12-10-seelig6';
const APP_SHELL_CACHE = `app-shell-${CACHE_VERSION}`;
const RUNTIME_CACHE = `runtime-${CACHE_VERSION}`;

// 2026-07-23: SW URL base 統一用 jsDelivr (per AGENTS.md 永久教訓 #3)
// 原來用 self.location.href (GitHub Pages)，但 .md / audio / transcripts 檔
// 在 repo 根目錄，不在 docs/ 內，Pages 永遠 404 → 改 jsDelivr CDN_BASE
// 重要：必須有尾斜線！URL constructor 把 'video-notes@main' 當 file segment，
// 沒尾斜線會把 '人物訪談/xxx.md' 解析成 .../travisebill/人物訪談/xxx.md (404) 
// 而非 .../travisebill/video-notes@main/人物訪談/xxx.md
const CDN_BASE = 'https://cdn.jsdelivr.net/gh/travisebill/video-notes@main/';
const cdnUrl = (path) => path ? new URL(path, CDN_BASE).href : null;

// Phase 1 P1-T7: Import shared SW message type constants + JSDoc typedef companion file
// importScripts loads synchronously and exposes SW_MESSAGES as global var in SW scope
importScripts('./types/sw-message.js');

// ════════════════════════════════════════════════════════════════════════════
// IDB helpers (Phase 1) — cached DB instance + meta key-value access
// ════════════════════════════════════════════════════════════════════════════

let _dbInstance = null;
async function getDB() {
  if (!_dbInstance) _dbInstance = await openVideoNotesDB();
  return _dbInstance;
}

async function getMetaValue(key) {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meta', 'readonly');
    const req = tx.objectStore('meta').get(key);
    req.onsuccess = () => resolve(req.result?.value ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function setMetaValue(key, value) {
  const db = await getDB();
  return new Promise((resolve, reject) => {
    const tx = db.transaction('meta', 'readwrite');
    tx.objectStore('meta').put({ key, value, updated_at: new Date().toISOString() });
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// ════════════════════════════════════════════════════════════════════════════
// Phase 2 P2-T5: shouldSkipSeed() 1h dedupe
// ════════════════════════════════════════════════════════════════════════════

/**
 * Returns true if meta.last_seeded_at exists and is < 1h old.
 * Per spec §5.3 + plan P2-T1b — 1h dedupe for auto-cache trigger.
 * Used by Phase 2 P2-T1 to avoid re-seeding on every json fetch.
 *
 * @returns {Promise<boolean>}
 */
async function shouldSkipSeed() {
  const last = await getMetaValue('last_seeded_at');
  if (!last) return false;
  const ageMs = Date.now() - new Date(last).getTime();
  return ageMs < 60 * 60 * 1000; // 1 hour
}

// ════════════════════════════════════════════════════════════════════════════
// Phase 2 P2-T1: Auto-cache 3-source trigger orchestration
// ════════════════════════════════════════════════════════════════════════════

/**
 * Run auto-cache with 1h dedupe via shouldSkipSeed() (P2-T5).
 * 3 trigger sources fire this with `source` label:
 *   (a) 'seed'       — at end of handleSeedIndexedDB
 *   (b) 'json_fetch' — at end of fetch handler JSON route
 *   (c) 'activate'   — from SW activate → requestIdleCallback
 *
 * Per plan §Phase 2 P2-T1 + spec §5.4.
 * Uses handleCacheVideo({id}) (P1-T2) inner cache path; rejects if any
 * uncaught error so 1h stamp updates and emitAutoCacheDone() still run.
 *
 * @param {string} source
 * @returns {Promise<{cached?:number, eligible?:number, failed?:number, skipped?:boolean, reason?:string, bytes?:number, duration_ms?:number, error?:string}>}
 */
async function runAutoCache(source) {
  if (await shouldSkipSeed()) {
    console.log(`[SW P2-T1] auto-cache skipped (source=${source}) — 1h dedupe via last_seeded_at`);
    return { skipped: true, reason: '1h_dedupe' };
  }

  const start = Date.now();
  let cached = 0;
  let failed = 0;
  let bytes = 0;

  try {
    const db = await getDB();
    const videos = await new Promise((resolve, reject) => {
      const req = db.transaction('videos', 'readonly').objectStore('videos').getAll();
      req.onsuccess = () => resolve(req.result || []);
      req.onerror = () => reject(req.error);
    });

    // Eligible: 有 video_url（或 id fallback）+ auto_cached !== false（預設全部 eligible）
    const eligible = videos.filter((v) =>
      v && v.id && (v.video_url || v.id) && v.auto_cached !== false
    );

    if (!eligible.length) {
      console.log(`[SW P2-T1] no eligible videos (source=${source})`);
      // Still stamp last_seeded_at — avoids re-scanning every fetch
      await setMetaValue('last_seeded_at', new Date().toISOString());
      return { skipped: true, reason: 'no_eligible' };
    }

    for (const v of eligible) {
      try {
        const result = await handleCacheVideo({ id: v.id });
        if (result.ok) {
          cached++;
          // rough byte estimate: markdown ~20KB + thumbnail ~10KB
          bytes += 30000;
        } else {
          failed++;
        }
      } catch (err) {
        failed++;
        console.warn(`[SW P2-T1] ${v.id} cache failed:`, err);
      }
    }

    const duration_ms = Date.now() - start;
    await setMetaValue('last_seeded_at', new Date().toISOString());

    // Phase 2 P2-T4: ShouldNotify 24h dedupe (per spec §5.4)
    const newVideosCount = cached;
    const should_notify = await shouldNotify(newVideosCount);
    await emitAutoCacheDone(cached, bytes, duration_ms, failed > 0, should_notify);
    if (should_notify) {
      await markNotified();
      console.log(`[SW P2-T4] notification stamped (newVideos=${newVideosCount})`);
    }

    console.log(`[SW P2-T1] auto-cache done (source=${source}, ${cached}/${eligible.length} cached, ${failed} failed, shouldNotify=${should_notify}, ~${bytes}B, ${duration_ms}ms)`);
    return { cached, eligible: eligible.length, failed, bytes, duration_ms };
  } catch (err) {
    console.error(`[SW P2-T1] auto-cache error (source=${source}):`, err);
    return { error: String(err) };
  }
}

// ════════════════════════════════════════════════════════════════════════════
// Phase 2 P2-T2: LRU eviction + mutex (always-on per spec §5.4/§5.5)
// ════════════════════════════════════════════════════════════════════════════

// Module-level mutex — set true while a batch is in-flight so LRU skips
// (avoids racing deletes with videos currently being cached).
let _lruMutex = false;

/**
 * Phase 2 P2-T2: LRU eviction with always-on trigger + mutex.
 * Per spec §5.5:
 *   Pre-condition 1: no in-progress batch (mutex)
 *   Pre-condition 2: usage > 80% of quota
 *   LRU rule:
 *     - Only evict auto_cached=true AND status in ('cached', 'partial')
 *     - Never touch manual_cached=true videos (P2-T3 invariant)
 *   Algorithm:
 *     1. Skip if batch in flight
 *     2. storage.estimate() — skip if usage < 80%
 *     3. Build candidate list (videos join cache_status)
 *     4. Sort by last_accessed ascending (oldest first)
 *     5. Delete from cache buckets + reset cache_status to 'pending'
 *        until usage < 60% of quota
 *     6. emitLRUEvicted(count, freed_bytes) (P1-T6 helper)
 *
 * Fire-and-forget callers: handleCacheVideo (standalone), handleCacheBatch
 * (after batch finishes). Errors logged but never thrown.
 *
 * @returns {Promise<{skipped?: boolean, reason?: string, count?: number, freed?: number, error?: string}>}
 */
async function tryLRU() {
  if (_lruMutex) {
    return { skipped: true, reason: 'batch_in_progress' };
  }

  try {
    if (!navigator.storage || !navigator.storage.estimate) {
      return { skipped: true, reason: 'no_storage_api' };
    }
    const { usage = 0, quota = Infinity } = await navigator.storage.estimate();
    if (quota === Infinity || quota === 0) {
      return { skipped: true, reason: 'no_quota_info' };
    }
    const usageRatio = usage / quota;
    if (usageRatio < 0.8) {
      return { skipped: true, reason: 'under_threshold', usage, quota, ratio: usageRatio };
    }

    const db = await getDB();

    // Build candidate list via videos + cache_status join
    const candidates = await new Promise((resolve, reject) => {
      const tx = db.transaction(['videos', 'cache_status'], 'readonly');
      const videosReq = tx.objectStore('videos').getAll();
      const statusReq = tx.objectStore('cache_status').getAll();
      tx.oncomplete = () => {
        const statusMap = {};
        for (const e of (statusReq.result || [])) statusMap[e.id] = e;
        const result = [];
        for (const v of (videosReq.result || [])) {
          // Phase 2 P2-T3 contract (by-design verification, honored in P2-T2):
          //   manual_cached=true videos are SACRED and NEVER evicted by LRU.
          //   Combined with !v.auto_cached check, only auto-cached videos
          //   whose status is 'cached' or 'partial' are eligible — manual ⬇️
          //   videos are preserved even under storage pressure.
          if (!v || !v.auto_cached || v.manual_cached) continue;
          const cs = statusMap[v.id];
          if (cs && (cs.status === 'cached' || cs.status === 'partial')) {
            result.push(v);
          }
        }
        resolve(result);
      };
      tx.onerror = () => reject(tx.error);
    });

    // Sort ascending by last_accessed (oldest first; missing → epoch 0)
    candidates.sort((a, b) => (a.last_accessed || 0) - (b.last_accessed || 0));

    const cacheNames = await caches.keys();
    const targetBuckets = cacheNames.filter((n) => n === 'markdown-v1' || n === 'thumbnails-v1');
    let count = 0;
    let freed = 0;

    for (const v of candidates) {
      // Re-check quota after each eviction (stop when under 60%)
      const cur = await navigator.storage.estimate();
      if (cur.usage / cur.quota < 0.6) break;

      const urls = [];
      if (v.note_path) urls.push(cdnUrl(v.note_path));
      const ytId = extractYouTubeId(v.video_url);
      if (ytId) urls.push(`https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`);

      for (const cn of targetBuckets) {
        const cache = await caches.open(cn);
        for (const u of urls) {
          const resp = await cache.match(u);
          if (resp) {
            try {
              const blob = await resp.blob();
              freed += blob.size;
            } catch (_) { /* size unknown; continue */ }
            await cache.delete(u);
          }
        }
      }
      count++;

      // Reset cache_status entry to 'pending' so UI shows it as cacheable again
      await new Promise((res, rej) => {
        const tx = db.transaction('cache_status', 'readwrite');
        const store = tx.objectStore('cache_status');
        const getReq = store.get(v.id);
        getReq.onsuccess = () => {
          const entry = getReq.result || { id: v.id };
          entry.id = v.id;
          entry.status = 'pending';
          entry.markdown_status = 'pending';
          entry.thumbnail_status = 'pending';
          store.put(entry);
        };
        tx.oncomplete = () => res();
        tx.onerror = () => rej(tx.error);
      });
    }

    // P2-T2: stamp last_lru_at for debug (per IDB meta schema v2)
    await setMetaValue('last_lru_at', new Date().toISOString());

    if (count > 0) {
      await emitLRUEvicted(count, freed);
      console.log(`[SW P2-T2] LRU evicted ${count}, ~${freed}B freed (start ratio ${(usageRatio * 100).toFixed(1)}%)`);
    } else {
      console.log(`[SW P2-T2] LRU no-op: 0 evicted (start ratio ${(usageRatio * 100).toFixed(1)}%)`);
    }
    return { count, freed, startRatio: usageRatio };
  } catch (err) {
    console.error('[SW P2-T2] LRU error:', err);
    return { error: String(err) };
  }
}

// ════════════════════════════════════════════════════════════════════════════
// Phase 2 P2-T3: manual_cached contract (by-design verification)
// Phase 2 P2-T4: ShouldNotify 24h cooldown + meta.last_auto_cache_notification
// ════════════════════════════════════════════════════════════════════════════

/**
 * Phase 2 P2-T4: shouldNotify(newVideosCount) — per spec §5.4 notification dedupe rule:
 *   1. newVideosCount === 0 → false  (no notification if nothing new, regardless of time)
 *   2. last notif < 24h ago → false  (dedupe fatigue prevention)
 *   3. last notif >= 24h ago AND newVideos > 0 → true
 *
 * Used by runAutoCache to decide whether the frontend should show
 * the "✨ 自動下載 N 支新影片" banner (Phase 4 P4-T6 consumer).
 *
 * @param {number} newVideosCount - count of videos cached in this run
 * @returns {Promise<boolean>}
 */
async function shouldNotify(newVideosCount) {
  if (!newVideosCount || newVideosCount === 0) return false;
  const last = await getMetaValue('last_auto_cache_notification');
  if (last) {
    const ageMs = Date.now() - new Date(last).getTime();
    if (ageMs < 24 * 60 * 60 * 1000) return false; // < 24h: still in dedupe window
  }
  return true;
}

/** Stamp meta.last_auto_cache_notification = now (call after a true shouldNotify). */
async function markNotified() {
  await setMetaValue('last_auto_cache_notification', new Date().toISOString());
}

// Phase 0 P0-T1: IndexedDB schema v2 (initial setup — pre-existing sw.js had no IDB code)
const DB_NAME = 'video-notes';
const DB_VERSION = 2;
const LOCAL_JSON_URL = './data/video-notes.json';

function openVideoNotesDB() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = (event) => {
      const db = req.result;
      const oldVersion = event.oldVersion;
      // v0 → v2: initial schema setup
      if (oldVersion < 1) {
        // meta store (key-value) — Phase 1 SEED_INDEXEDDB + SW activate sentinel (P1-T8)
        if (!db.objectStoreNames.contains('meta')) {
          db.createObjectStore('meta', { keyPath: 'key' });
        }
        // settings store (key-value) — Phase 5 Settings Panel persistence (T5e)
        if (!db.objectStoreNames.contains('settings')) {
          db.createObjectStore('settings', { keyPath: 'key' });
        }
        // videos store — Phase 1 SEED_INDEXEDDB upserts here
        if (!db.objectStoreNames.contains('videos')) {
          const videosStore = db.createObjectStore('videos', { keyPath: 'id' });
          videosStore.createIndex('upload_date', 'upload_date', { unique: false });
          videosStore.createIndex('last_accessed', 'last_accessed', { unique: false });
        }
        // cache_status store — Phase 1 CACHE_VIDEO updates
        if (!db.objectStoreNames.contains('cache_status')) {
          db.createObjectStore('cache_status', { keyPath: 'id' });
        }
        // sync_queue store — Phase 1 CACHE_BATCH + CANCEL_BATCH scheduler
        if (!db.objectStoreNames.contains('sync_queue')) {
          const syncQueue = db.createObjectStore('sync_queue', { keyPath: 'id' });
          syncQueue.createIndex('batch_id', 'batch_id', { unique: false });
        }
      }
      // v1 → v2 migration reserved for future v1.0 → v2 schema upgrade
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

const APP_SHELL_URLS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.webmanifest',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './icons/favicon-32.png',
  './icons/favicon-64.png',
  './icons/favicon-128.png',
  './icons/apple-touch-icon.png',
  // CDN dependencies (Alpine.js / Fuse.js / marked.js / DOMPurify / Pico.css)
  'https://cdn.jsdelivr.net/npm/@picocss/pico@2/css/pico.min.css',
  'https://cdn.jsdelivr.net/npm/alpinejs@3.14.1/dist/cdn.min.js',
  'https://cdn.jsdelivr.net/npm/fuse.js@7.0.0',
  'https://cdn.jsdelivr.net/npm/marked@12.0.0/marked.min.js',
  'https://cdn.jsdelivr.net/npm/dompurify@3.0.8/dist/purify.min.js',
];

// 安裝：precache app shell
self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(APP_SHELL_CACHE).then((cache) => {
      return cache.addAll(APP_SHELL_URLS.map((url) => new Request(url, { cache: 'reload' })))
        .catch((err) => {
          console.warn('[SW] 部分 app shell 快取失敗（可能 CDN 問題）:', err);
        });
    }).then(() => self.skipWaiting())
  );
});

// 啟用：清掉舊版 cache
self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((cacheNames) => {
      return Promise.all(
        cacheNames
          .filter((name) => name !== APP_SHELL_CACHE && name !== RUNTIME_CACHE)
          .map((name) => caches.delete(name))
      );
    }).then(() => openVideoNotesDB())
     .then(async () => {
       // Phase 1 P1-T9: SW activate sentinel check (per M-11, moved from P6)
       // First activation (previousVersion === null): skip mismatch check
       // Mismatch (previousVersion !== SENTINEL_VERSION): clear cache buckets
       // (Phase 6 recoverFromStaleState() will own IDB reset + re-SEED)
       const SENTINEL_VERSION = 'v2.0-offline';
       const previousVersion = await getMetaValue('sw_version');
       if (previousVersion !== null && previousVersion !== SENTINEL_VERSION) {
         console.warn('[SW P1-T9] sw_version mismatch detected, clearing cache buckets');
         for (const name of await caches.keys()) {
           if (name === 'markdown-v1' || name === 'thumbnails-v1') {
             await caches.delete(name);
           }
         }
       }
     })

     .then(() => setMetaValue('sw_version', 'v2.0-offline'))  // P1-T8
     .then(() => self.clients.claim())
     .then(() => {
       // Phase 2 P2-T1 hook (c): trigger auto-cache on SW activate idle — fire-and-forget; doesn't block activate event
       const triggerIdle = () => runAutoCache('activate').catch((err) =>
         console.warn('[SW P2-T1] activate trigger failed:', err)
       );
       if ('requestIdleCallback' in self) {
         self.requestIdleCallback(triggerIdle, { timeout: 5000 });
       } else {
         setTimeout(triggerIdle, 1000);
       }
     })
  );
});

// Fetch 處理
self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // 1. JSON metadata：network-first，只 cache LOCAL_JSON_URL（避免 canonicalization — P0-T2 + P0-T3 fix）
  const localJsonAbsolute = new URL(LOCAL_JSON_URL, self.location.href).href;
  if (url.href === localJsonAbsolute ||
      (url.pathname.endsWith('/data/video-notes.json') && url.hostname === self.location.hostname)) {
    event.respondWith(
      fetch(request)
        .then((response) => {
          const clone = response.clone();
          caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, clone));
          // Phase 2 P2-T1 hook (b): trigger auto-cache after JSON fetch — fire-and-forget; doesn't block client response
          runAutoCache('json_fetch').catch((err) =>
            console.warn('[SW P2-T1] json_fetch trigger failed:', err)
          );
          return response;
        })
        .catch(() => caches.match(request).then((cached) => cached || new Response('{}', {
          status: 503,
          headers: { 'Content-Type': 'application/json' }
        })))
    );
    return;
  }

  // 2. CDN 資源（Alpine.js / Fuse.js / marked.js / DOMPurify / Pico.css）：cache-first
  if (url.hostname === 'cdn.jsdelivr.net') {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok) {
            const clone = response.clone();
            caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, clone));
          }
          return response;
        });
      })
    );
    return;
  }

  // 3. YouTube 縮圖（i.ytimg.com）：cache-first（節省流量）
  if (url.hostname === 'i.ytimg.com') {
    event.respondWith(
      caches.match(request).then((cached) => {
        if (cached) return cached;
        return fetch(request).then((response) => {
          if (response.ok) {
            const clone = response.clone();
            // 只快取成功回應（避免 cache 404）
            caches.open(RUNTIME_CACHE).then((cache) => cache.put(request, clone));
          }
          return response;
        }).catch(() => new Response('', { status: 504 }));
      })
    );
    return;
  }

  // 3.5 raw.githubusercontent 音檔：network-only，不進 Cache Storage
  //     2026-11-14 教訓：audio 改走 raw.githubusercontent（jsDelivr 對 audio/ 子樹回 403，package > 50MB）
  //       - 不 cache：音檔最大 34MB，寫進 Cache Storage 會撐爆 Storage quota
  //       - 不 cache-first：audio element 會發 Range 請求做 seek，cache-first 回整包 200 會破壞拖曳定位
  //       - 直接 pass-through 給瀏覽器 HTTP cache（raw 回 max-age=300）
  if (url.hostname === 'raw.githubusercontent.com' && /\.(opus|mp3|m4a|ogg|wav)$/i.test(url.pathname)) {
    event.respondWith(fetch(request));
    return;
  }

  // 4. App shell（HTML/CSS/JS/icons）：cache-first，背景更新
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request).then((response) => {
        if (response.ok) {
          const clone = response.clone();
          caches.open(APP_SHELL_CACHE).then((cache) => cache.put(request, clone));
        }
        return response;
      }).catch(() => cached);  // 離線 fallback cache

      return cached || networkFetch;
    })
  );
});

// ════════════════════════════════════════════════════════════════════════════
// Message handlers — Phase 1 P1-T1 (SEED_INDEXEDDB)
// ════════════════════════════════════════════════════════════════════════════

/**
 * Phase 1 P1-T1: SEED_INDEXEDDB handler
 * Spec §5.3 — 7-step SOP:
 *   1. Frontend init() loads video-notes.json + postMessage SEED_INDEXEDDB(videos[])
 *   2. SW: upsert videos[] to IDB videos store (id as primary key)
 *   3. SW: backfill cache_status for new entries (status: 'pending')
 *   4. SW: update meta.last_seeded_at = now
 *   5. SW: respond with {written, updated}
 *   6. SW: if videos non-empty → trigger auto cache (Phase 2 follow-up)
 *   7. Frontend: ⬇️ button enable only after SEED_DONE response
 *
 * @param {Object} payload
 * @param {Array<VideoMetadata>} payload.videos
 * @returns {Promise<{written: number, updated: number}>}
 */
async function handleSeedIndexedDB({ videos }) {
  if (!Array.isArray(videos)) {
    throw new Error('handleSeedIndexedDB: videos must be an array');
  }

  const db = await getDB();
  let written = 0;
  let updated = 0;

  // 7-step SOP as a single readwrite transaction (atomic)
  await new Promise((resolve, reject) => {
    const tx = db.transaction(['videos', 'cache_status', 'meta'], 'readwrite');
    const videosStore = tx.objectStore('videos');
    const cacheStatusStore = tx.objectStore('cache_status');
    const metaStore = tx.objectStore('meta');

    for (const video of videos) {
      // Normalize: ensure last_verified_cache_state defaults to null
      const videoRecord = { ...video, last_verified_cache_state: null };

      // Step 2+3: upsert videos + backfill cache_status
      const getReq = videosStore.get(video.id);
      getReq.onsuccess = () => {
        if (getReq.result) {
          // Existing video — update (preserve last_verified_cache_state if not provided)
          const existing = getReq.result;
          const merged = {
            ...existing,
            ...videoRecord,
            last_verified_cache_state: videoRecord.last_verified_cache_state ?? existing.last_verified_cache_state,
          };
          videosStore.put(merged);
          updated++;
        } else {
          // New video — insert + create pending cache_status
          videosStore.put(videoRecord);
          cacheStatusStore.put({
            id: video.id,
            status: 'pending',
            markdown_status: 'pending',
            thumbnail_status: 'pending',
          });
          written++;
        }
      };
    }

    // Step 4: update meta.last_seeded_at
    metaStore.put({
      key: 'last_seeded_at',
      value: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });

    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(new Error('Transaction aborted'));
  });

  // Step 5: respond (caller postMessage)
  // Step 6: trigger auto-cache (Phase 2 follow-up — for now just log)
  // Step 7: ⬇️ button enable handled by frontend upon SEED_DONE
  if ((written + updated) > 0) {
    console.log(`[SW] SEED_INDEXEDDB: ${written} written, ${updated} updated — auto-cache trigger will follow in Phase 2`);
    // Phase 2 P2-T1 hook (a): trigger auto-cache after SEED — fire-and-forget; doesn't block client response
    runAutoCache('seed').catch((err) =>
      console.warn('[SW P2-T1] seed trigger failed:', err)
    );
  }

  return { written, updated };
}

/**
 * Phase 1 P1-T4: UNCACHE_VIDEO handler
 * @param {Object} payload
 * @param {string} payload.id - video ID to remove from cache
 */
async function handleUncacheVideo({ id }) {
  if (!id) throw new Error('UNCACHE_VIDEO: id required');
  const db = await getDB();

  // Find video record (for cache URLs)
  const video = await new Promise((resolve, reject) => {
    const tx = db.transaction('videos', 'readonly');
    const req = tx.objectStore('videos').get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });

  // Compute exact cache URLs (markdown from note_path, thumbnail from YouTube ID)
  // — thumbnail URL uses YouTube ID, NOT the video record ID, so url.includes(id)
  //   would never match. Use exact URL lookup instead.
  const targetUrls = [];
  if (video?.note_path) {
    targetUrls.push(cdnUrl(video.note_path));
  }
  const ytId = extractYouTubeId(video?.video_url);
  if (ytId) {
    targetUrls.push(`https://i.ytimg.com/vi/${ytId}/hqdefault.jpg`);
  }

  // Delete from cache buckets (markdown-v1 + thumbnails-v1 — created by P1-T2)
  const cacheNames = await caches.keys();
  const targetBuckets = ['markdown-v1', 'thumbnails-v1'];
  await Promise.all(
    targetBuckets
      .filter((name) => cacheNames.includes(name))
      .map((name) => caches.open(name).then((cache) =>
        Promise.all(targetUrls.map((url) => cache.delete(url)))
      ))
  );

  // Update videos store (reset cache_status fields to 'pending')
  if (video) {
    video.markdown_status = 'pending';
    video.thumbnail_status = 'pending';
    await new Promise((resolve, reject) => {
      const tx = db.transaction('videos', 'readwrite');
      tx.objectStore('videos').put(video);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  }

  // Remove cache_status entry (so it doesn't appear in GET_CACHE_STATUS)
  await new Promise((resolve, reject) => {
    const tx = db.transaction('cache_status', 'readwrite');
    tx.objectStore('cache_status').delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return { ok: true, id };
}

/**
 * Phase 1 P1-T4: GET_CACHE_STATUS handler
 * @returns {Promise<{videos: Array<Object>}>}
 */
async function handleGetCacheStatus() {
  const db = await getDB();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction('cache_status', 'readonly');
    const req = tx.objectStore('cache_status').getAll();
    req.onsuccess = () => resolve({ videos: req.result || [] });
    req.onerror = () => reject(req.error);
  });
}

/**
 * Phase 1 P1-T4: CLEAR_ALL_CACHE handler
 * Clears markdown + thumbnails cache buckets (keep json cache).
 * Marks all cache_status entries back to 'pending'.
 * @returns {Promise<{ok: boolean, clearedBuckets: string[]}>}
 */
async function handleClearAllCache() {
  // Delete only markdown + thumbnails cache buckets (keep json-v1)
  const cacheNames = await caches.keys();
  const targetBuckets = ['markdown-v1', 'thumbnails-v1'];
  const cleared = targetBuckets.filter((name) => cacheNames.includes(name));
  await Promise.all(cleared.map((name) => caches.delete(name)));

  // Mark all cache_status entries back to 'pending'
  const db = await getDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction('cache_status', 'readwrite');
    const store = tx.objectStore('cache_status');
    const getAllReq = store.getAll();
    getAllReq.onsuccess = () => {
      for (const entry of getAllReq.result) {
        entry.status = 'pending';
        entry.markdown_status = 'pending';
        entry.thumbnail_status = 'pending';
        store.put(entry);
      }
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  return { ok: true, clearedBuckets: cleared };
}

/**
 * Phase 1 P1-T5: AUTO_CACHE_DONE event emit helper
 * Actual auto cache logic (running AUTO_CACHE + video scoring) is in Phase 2.
 * This helper defines how SW broadcasts the event to all clients.
 *
 * @param {number} cached_count - number of videos cached in this run
 * @param {number} total_bytes - total bytes cached (markdown + thumbnails)
 * @param {number} duration_ms - how long the auto cache took (wall-clock)
 * @param {boolean} dedup_skipped - whether some videos were skipped due to dedupe
 * @param {boolean} [should_notify=false] - per spec §5.4 + P2-T4: 24h dedupe + newVideos>0; tells frontend whether to show banner
 */
async function emitAutoCacheDone(cached_count, total_bytes, duration_ms, dedup_skipped, should_notify = false) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  for (const client of clients) {
    client.postMessage({
      type: SW_MESSAGES.AUTO_CACHE_DONE,
      cached_count,
      total_bytes,
      duration_ms,
      dedup_skipped,
      should_notify: !!should_notify,
    });
  }
}

/**
 * Phase 1 P1-T6: LRU_EVICTED event emit helper
 * Actual LRU eviction logic (running LRU + clearing caches) is in Phase 2.
 * This helper defines how SW broadcasts the event to all clients.
 *
 * @param {number} count - number of videos evicted
 * @param {number} freed_bytes - bytes freed from cache storage
 */
async function emitLRUEvicted(count, freed_bytes) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  for (const client of clients) {
    client.postMessage({
      type: SW_MESSAGES.LRU_EVICTED,
      count,
      freed_bytes,
    });
  }
}

// ════════════════════════════════════════════════════════════════════════════
// Phase 1 P1-T2: CACHE_VIDEO 13-step refactor (stage events)
// ════════════════════════════════════════════════════════════════════════════

/**
 * Look up video record by ID in IDB videos store.
 * @param {string} id
 * @returns {Promise<Object|null>}
 */
async function getVideo(id) {
  const db = await getDB();
  return await new Promise((resolve, reject) => {
    const tx = db.transaction('videos', 'readonly');
    const req = tx.objectStore('videos').get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

/**
 * Extract YouTube video ID from various URL formats.
 * Supports: youtu.be/{id}, youtube.com/watch?v={id}, youtube.com/live/{id},
 *           youtube.com/embed/{id}, youtube.com/shorts/{id}
 * @param {string} videoUrl
 * @returns {string|null}
 */
function extractYouTubeId(videoUrl) {
  if (!videoUrl || typeof videoUrl !== 'string') return null;
  try {
    const u = new URL(videoUrl);
    if (u.hostname === 'youtu.be') {
      return u.pathname.replace(/^\//, '').split('/')[0] || null;
    }
    if (u.hostname === 'www.youtube.com' || u.hostname === 'youtube.com' || u.hostname === 'm.youtube.com') {
      if (u.searchParams.has('v')) return u.searchParams.get('v');
      const m = u.pathname.match(/^\/(?:live|embed|shorts)\/([^/?]+)/);
      if (m) return m[1];
    }
  } catch (_) {
    // fallthrough
  }
  return null;
}

/**
 * Phase 1 P1-T2: CACHE_PROGRESS event emit helper.
 * Broadcasts per-stage progress (markdown/thumbnail × start/done/failed).
 */
async function emitCacheProgress(id, stage, status) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  for (const client of clients) {
    client.postMessage({
      type: SW_MESSAGES.CACHE_PROGRESS,
      id, stage, status,
    });
  }
}

/**
 * Phase 1 P1-T2: CACHE_DONE event emit helper.
 * Broadcasts single-video completion (success + partial flag if thumbnail 404).
 */
async function emitCacheDone(id, success, partial, error) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  for (const client of clients) {
    client.postMessage({
      type: SW_MESSAGES.CACHE_DONE,
      id, success, partial,
      error: error || undefined,
    });
  }
}

/**
 * Phase 1 P1-T2: CACHE_VIDEO handler — 13-step flow with stage events.
 *
 * Steps:
 *   1. fetch markdown via fetch(markdownUrl)
 *   2. validate markdown response (status 200)
 *   3. open markdown-v1 cache
 *   4. cache.put(markdownUrl, response.clone())
 *   5. fetch thumbnail via fetch(thumbnailUrl)
 *   6. validate thumbnail response
 *   7. open thumbnails-v1 cache
 *   8. cache.put(thumbnailUrl, response.clone())
 *   9. update cache_status[id].markdown_status = 'cached' | 'failed'
 *  10. update cache_status[id].thumbnail_status = 'cached' | 'failed' | 'skipped'
 *  11. update cache_status[id].cached_at = now + status = 'cached' | 'partial' | 'failed'
 *  12. emit CACHE_PROGRESS × 4 events (markdown start/done, thumbnail start/done)
 *  13. emit CACHE_DONE (success | partial if thumbnail 404)
 *
 * @param {Object} payload
 * @param {string} payload.id
 * @param {AbortSignal} [payload.signal] - optional abort signal (P1-T3 batch integration)
 */
async function handleCacheVideo(payload) {
  const { id, signal } = payload;
  if (!id) throw new Error('CACHE_VIDEO: id required');

  if (signal?.aborted) {
    const err = new Error('cancelled');
    err.name = 'AbortError';
    throw err;
  }

  // Look up video metadata for URL construction
  const video = await getVideo(id);
  if (!video) throw new Error(`CACHE_VIDEO: video ${id} not found in IDB`);

  // Build markdown + thumbnail URLs (cdnUrl uses jsDelivr CDN_BASE, see header)
  const markdownUrl = cdnUrl(video.note_path);
  const ytId = extractYouTubeId(video.video_url);
  const thumbnailUrl = ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : null;

  if (!markdownUrl) {
    throw new Error(`CACHE_VIDEO: video ${id} has no note_path`);
  }

  let markdownOk = false;
  let thumbnailOk = false;
  let thumbnailError = null;

  // Step 1-4: fetch + cache markdown
  try {
    await emitCacheProgress(id, 'markdown', 'start');
    const resp = await fetch(markdownUrl);
    if (!resp.ok) throw new Error(`markdown HTTP ${resp.status}`);
    const cache = await caches.open('markdown-v1');
    await cache.put(markdownUrl, resp.clone());
    markdownOk = true;
    await emitCacheProgress(id, 'markdown', 'done');
  } catch (err) {
    console.warn(`[SW] CACHE_VIDEO ${id} markdown failed:`, err);
    await emitCacheProgress(id, 'markdown', 'failed');
  }

  // Step 5-8: fetch + cache thumbnail
  if (thumbnailUrl) {
    try {
      await emitCacheProgress(id, 'thumbnail', 'start');
      const resp = await fetch(thumbnailUrl);
      if (!resp.ok) throw new Error(`thumbnail HTTP ${resp.status}`);
      const cache = await caches.open('thumbnails-v1');
      await cache.put(thumbnailUrl, resp.clone());
      thumbnailOk = true;
      await emitCacheProgress(id, 'thumbnail', 'done');
    } catch (err) {
      console.warn(`[SW] CACHE_VIDEO ${id} thumbnail failed:`, err);
      thumbnailError = err.message || String(err);
      await emitCacheProgress(id, 'thumbnail', 'failed');
    }
  } else {
    // No video_url → skip thumbnail (not a failure, just unsupported)
    await emitCacheProgress(id, 'thumbnail', 'failed');
  }

  // Step 9-11: update cache_status[id]
  const db = await getDB();
  await new Promise((resolve, reject) => {
    const tx = db.transaction('cache_status', 'readwrite');
    const store = tx.objectStore('cache_status');
    const getReq = store.get(id);
    getReq.onsuccess = () => {
      const entry = getReq.result || { id };
      entry.id = id;
      entry.markdown_status = markdownOk ? 'cached' : 'failed';
      entry.thumbnail_status = thumbnailOk ? 'cached' : (thumbnailUrl ? 'failed' : 'skipped');
      entry.status = markdownOk && thumbnailOk ? 'cached'
                   : markdownOk ? 'partial'
                   : 'failed';
      entry.cached_at = new Date().toISOString();
      store.put(entry);
    };
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });

  // Step 13: emit CACHE_DONE (Step 12 covered by 4× emitCacheProgress above)
  const success = markdownOk;
  const partial = markdownOk && !thumbnailOk;
  await emitCacheDone(id, success, partial, partial ? (thumbnailError || 'thumbnail fetch failed') : null);

  // Phase 2 P2-T2: fire-and-forget LRU after standalone cache write
  // (skipped silently if batch is in progress via _lruMutex check)
  tryLRU().catch((err) => console.warn('[SW P2-T2] post-cache LRU failed:', err));

  return { ok: success, id, markdownOk, thumbnailOk, partial };
}

// ════════════════════════════════════════════════════════════════════════════
// Phase 1 P1-T3: CACHE_BATCH + CANCEL_BATCH (AbortController race protection)
// ════════════════════════════════════════════════════════════════════════════

// Map<batchId, { controller, startedAt, total, status }>
// Per spec §5.3 + plan P1-T3 — AbortController race protection.
const _batchRegistry = new Map();

/**
 * Phase 1 P1-T3: per-video work inside batch (TEMPORARY STUB — replaced by P1-T2).
 *
 * P1-T2 will refactor this into the full 13-step handleCacheVideo flow
 * (markdown fetch → thumbnail fetch → IDB cache_status update → cache buckets → events).
 * For now P1-T3 only exercises the AbortController + IDB plumbing path.
 *
 * @param {string} id - video ID
 * @param {AbortSignal} signal
 * @returns {Promise<{ok: boolean, cached: boolean}>}
 */
async function cacheOneVideoInBatch(id, signal) {
  // P1-T3 batch worker delegates to P1-T2's 13-step handleCacheVideo.
  // Per-video IDB writes + cache bucket fills + stage events all happen inside handleCacheVideo.
  if (signal?.aborted) {
    const err = new Error('cancelled');
    err.name = 'AbortError';
    throw err;
  }
  return await handleCacheVideo({ id }, signal);
}

/**
 * Phase 1 P1-T3: CACHE_BATCH handler.
 *
 * Runs cacheOneVideoInBatch for each video with concurrency limit + abort support.
 * Frontend sends batchId (crypto.randomUUID()) so CANCEL_BATCH can target this run.
 *
 * @param {Object} payload
 * @param {string} payload.batchId - unique batch ID
 * @param {string[]} payload.videoIds
 * @param {number} [payload.concurrency=3] - max concurrent fetches
 */
async function handleCacheBatch(payload) {
  const { batchId, videoIds, concurrency = 3 } = payload;

  if (!batchId || typeof batchId !== 'string') {
    throw new Error('CACHE_BATCH: batchId required (string)');
  }
  if (!Array.isArray(videoIds) || videoIds.length === 0) {
    throw new Error('CACHE_BATCH: videoIds required (non-empty array)');
  }
  if (_batchRegistry.has(batchId)) {
    throw new Error(`CACHE_BATCH: batchId ${batchId} already running`);
  }

  const controller = new AbortController();
  const startedAt = Date.now();
  _batchRegistry.set(batchId, {
    controller,
    startedAt,
    total: videoIds.length,
    status: 'running',
  });
  // Phase 2 P2-T2: LRU mutex — hold while batch in flight so LRU skips
  _lruMutex = true;

  // Worker pool — concurrency-limited iterator pattern
  let cursor = 0;
  let done = 0;
  let cancelled = 0;
  const failed = [];

  async function worker() {
    while (cursor < videoIds.length) {
      if (controller.signal.aborted) return;
      const idx = cursor++;
      const id = videoIds[idx];
      try {
        await cacheOneVideoInBatch(id, controller.signal);
        done++;
      } catch (err) {
        if (err.name === 'AbortError' || controller.signal.aborted) {
          // Count remaining videos as cancelled (worker stopped early)
          cancelled = videoIds.length - idx;
          return;
        }
        console.warn(`[SW] CACHE_BATCH video ${id} failed:`, err);
        failed.push(id);
      }
    }
  }

  const workerCount = Math.min(concurrency, videoIds.length);
  const workers = Array.from({ length: workerCount }, () => worker());
  await Promise.all(workers);

  // Cleanup registry + broadcast BATCH_DONE to clients
  _batchRegistry.delete(batchId);
  await emitBatchDone(batchId, done, failed, cancelled);

  // Phase 2 P2-T2: release LRU mutex + fire-and-forget LRU after mutex released
  _lruMutex = false;
  tryLRU().catch((err) => console.warn('[SW P2-T2] post-batch LRU failed:', err));

  return {
    ok: true,
    batchId,
    done,
    failed,
    cancelled,
    duration_ms: Date.now() - startedAt,
  };
}

/**
 * Phase 1 P1-T3: CANCEL_BATCH handler.
 * Aborts an in-progress batch via AbortController.
 *
 * @param {Object} payload
 * @param {string} payload.batchId
 * @returns {Promise<{ok: boolean, batchId: string, wasRunning: boolean}>}
 */
async function handleCancelBatch(payload) {
  const { batchId } = payload;
  if (!batchId) {
    throw new Error('CANCEL_BATCH: batchId required');
  }
  const entry = _batchRegistry.get(batchId);
  if (!entry) {
    return { ok: true, batchId, wasRunning: false };
  }
  entry.controller.abort();
  entry.status = 'cancelling';
  return { ok: true, batchId, wasRunning: true };
}

/**
 * Phase 1 P1-T3: BATCH_DONE event emit helper.
 * Broadcasts batch completion to all clients.
 */
async function emitBatchDone(batchId, done, failed, cancelled) {
  const clients = await self.clients.matchAll({ includeUncontrolled: true });
  for (const client of clients) {
    client.postMessage({
      type: SW_MESSAGES.BATCH_DONE,
      batchId,
      done,
      failed,
      cancelled,
    });
  }
}

self.addEventListener('message', (event) => {
  const data = event.data || {};
  const { type, ...payload } = data;

  if (!type) {
    console.warn('[SW] Message missing type:', data);
    return;
  }

  switch (type) {
    case SW_MESSAGES.SEED_INDEXEDDB:
      {
        // Phase 3 P3-T2 fix: reply via MessagePort when provided
        // Frontend (app.js sendSWMessage helper) uses MessageChannel.postMessage(port)
        // for correlated reply; falling back to event.source.postMessage for legacy path.
        const replyPort = (event.ports && event.ports[0]) || null;
        const reply = (data) => {
          if (replyPort) replyPort.postMessage(data);
          else event.source.postMessage(data);
        };
        handleSeedIndexedDB(payload)
          .then((result) => {
            reply({
              type: 'SEED_INDEXEDDB_DONE',
              written: result.written,
              updated: result.updated,
            });
          })
          .catch((err) => {
            console.error('[SW] SEED_INDEXEDDB failed:', err);
            reply({
              type: 'SEED_INDEXEDDB_ERROR',
              error: err.message || String(err),
            });
          });
      }
      break;

    case SW_MESSAGES.UNCACHE_VIDEO: {
      // Phase 3 P3-T2 fix: MessagePort correlation (mirror surgical SEED fix)
      const replyPort = (event.ports && event.ports[0]) || null;
      const reply = (data) => replyPort ? replyPort.postMessage(data) : event.source.postMessage(data);
      handleUncacheVideo(payload)
        .then((result) => reply({ type: 'UNCACHE_VIDEO_DONE', ...result }))
        .catch((err) => reply({ type: 'UNCACHE_VIDEO_ERROR', error: err.message || String(err) }));
      break;
    }

    case SW_MESSAGES.GET_CACHE_STATUS: {
      // Phase 3 P3-T2 fix: MessagePort correlation
      const replyPort = (event.ports && event.ports[0]) || null;
      const reply = (data) => replyPort ? replyPort.postMessage(data) : event.source.postMessage(data);
      handleGetCacheStatus()
        .then((result) => reply({ type: 'GET_CACHE_STATUS_DONE', videos: result.videos }))
        .catch((err) => reply({ type: 'GET_CACHE_STATUS_ERROR', error: err.message || String(err) }));
      break;
    }

    case SW_MESSAGES.CLEAR_ALL_CACHE: {
      // Phase 3 P3-T2 fix: MessagePort correlation
      const replyPort = (event.ports && event.ports[0]) || null;
      const reply = (data) => replyPort ? replyPort.postMessage(data) : event.source.postMessage(data);
      handleClearAllCache()
        .then((result) => reply({ type: 'CLEAR_ALL_CACHE_DONE', ...result }))
        .catch((err) => reply({ type: 'CLEAR_ALL_CACHE_ERROR', error: err.message || String(err) }));
      break;
    }

    case SW_MESSAGES.CACHE_BATCH: {
      // Phase 3 P3-T2 fix: MessagePort correlation
      const replyPort = (event.ports && event.ports[0]) || null;
      const reply = (data) => replyPort ? replyPort.postMessage(data) : event.source.postMessage(data);
      handleCacheBatch(payload)
        .then((result) => reply({
          type: 'CACHE_BATCH_DONE',
          batchId: result.batchId,
          done: result.done,
          failed: result.failed,
          cancelled: result.cancelled,
          duration_ms: result.duration_ms,
        }))
        .catch((err) => reply({
          type: 'CACHE_BATCH_ERROR',
          error: err.message || String(err),
        }));
      break;
    }

    case SW_MESSAGES.CANCEL_BATCH: {
      // Phase 3 P3-T2 fix: MessagePort correlation
      const replyPort = (event.ports && event.ports[0]) || null;
      const reply = (data) => replyPort ? replyPort.postMessage(data) : event.source.postMessage(data);
      handleCancelBatch(payload)
        .then((result) => reply({ type: 'CANCEL_BATCH_DONE', ...result }))
        .catch((err) => reply({ type: 'CANCEL_BATCH_ERROR', error: err.message || String(err) }));
      break;
    }

    case SW_MESSAGES.CACHE_VIDEO: {
      // Phase 3 P3-T2 fix: MessagePort correlation
      const replyPort = (event.ports && event.ports[0]) || null;
      const reply = (data) => replyPort ? replyPort.postMessage(data) : event.source.postMessage(data);
      handleCacheVideo(payload)
        .then((result) => reply({
          type: 'CACHE_VIDEO_DONE',
          id: result.id,
          ok: result.ok,
          markdownOk: result.markdownOk,
          thumbnailOk: result.thumbnailOk,
          partial: result.partial,
        }))
        .catch((err) => reply({
          type: 'CACHE_VIDEO_ERROR',
          error: err.message || String(err),
        }));
      break;
    }

    // Phase 1 P1-T6: emit LRU_EVICTED event (helper at top of file)

    default:
      console.warn('[SW] Unknown message type:', type);
  }
});
