/* ============================================================
 *  云端配置同步（林的视频工作台）
 *  ------------------------------------------------------------
 *  只同步「运营配置」：默认模型 / 公告 / 邀请码 / 每日额度。
 *  不同步登录、作品、项目——那些仍留在本机，避免把现有功能改坏。
 *
 *  普通用户：打开平台自动拉一次云端配置（失败就用本机，不影响使用）。
 *  管理员：在后台改完自动推到云端（需先填一次管理口令）。
 * ============================================================ */
import { store } from './store.js';

/* 免费 Supabase 项目（跟其他项目共用的那个），anon 是公开 key，可安全放前端 */
export const CLOUD = {
  url: 'https://wcnssyiqitugqfmcbdhe.supabase.co/functions/v1/pavo-config',
  anon: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6IndjbnNzeWlxaXR1Z3FmbWNiZGhlIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODM0MDEyNzUsImV4cCI6MjA5ODk3NzI3NX0.9EfbEr7BQhZtbOwHJ3IrkOy16kcaxlmzuJuV0A2Z8Eg',
};

/* 只让这些字段上云，其余（session / projects / works / providers ...）一律不动 */
const MANAGED = ['notices', 'invites', 'models', 'defaults', 'quota', 'userQuota'];
const TOKEN_KEY = 'pavo.cloud.adminToken';
const STATE_KEY = 'pavo.cloud.state';

export const cloudToken = {
  get() { try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; } },
  set(v) { try { v ? localStorage.setItem(TOKEN_KEY, String(v)) : localStorage.removeItem(TOKEN_KEY); } catch {} },
};

export function cloudInfo() {
  try { return JSON.parse(localStorage.getItem(STATE_KEY) || '{}'); } catch { return {}; }
}
function setInfo(patch) {
  try { localStorage.setItem(STATE_KEY, JSON.stringify({ ...cloudInfo(), ...patch })); } catch {}
}

function headers() {
  return {
    'Content-Type': 'application/json',
    apikey: CLOUD.anon,
    Authorization: `Bearer ${CLOUD.anon}`,
  };
}

/* 轻量 GET（带超时），失败不抛给调用方 */
async function getRemote(timeout = 1500) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const r = await fetch(CLOUD.url, { headers: headers(), signal: ctl.signal });
    const j = await r.json();
    if (!r.ok || !j || j.ok === false) throw new Error(j?.error || `HTTP ${r.status}`);
    return j;
  } finally { clearTimeout(timer); }
}

/* 拉取：云端为准覆盖本机运营配置。云端从没配过（updatedAt 为空）则保留本机 */
export async function pullConfig() {
  try {
    const j = await getRemote();
    const remote = j.config || {};
    const ops = store.state.ops || (store.state.ops = {});

    if (!j.updatedAt) {
      setInfo({ ok: true, at: 0, msg: '云端还是空配置' });
      /* 管理员首次部署：把本机现有配置推上去当起点 */
      if (store.state.session?.role === 'admin' && cloudToken.get()) {
        setTimeout(() => pushConfig().catch(() => {}), 100);
      }
      return { ok: true, seeded: true };
    }

    for (const k of MANAGED) {
      if (remote[k] !== undefined && remote[k] !== null) ops[k] = remote[k];
    }
    store.save();
    setInfo({ ok: true, at: Date.parse(j.updatedAt) || Date.now(), msg: '' });
    try {
      window.dispatchEvent(new CustomEvent('pavo-cloud-pulled'));
    } catch {}
    return { ok: true, at: j.updatedAt };
  } catch (e) {
    setInfo({ ok: false, msg: String(e?.message || e) });
    return { ok: false, msg: String(e?.message || e) };
  }
}

/* 推送：把本机运营配置写云端，需管理员口令 */
export async function pushConfig(token) {
  const t = String(token ?? cloudToken.get() ?? '').trim();
  if (!t) return { ok: false, msg: '还没填云端管理口令' };
  const ops = store.state.ops || {};
  const config = {};
  for (const k of MANAGED) config[k] = ops[k];
  try {
    const r = await fetch(CLOUD.url, {
      method: 'POST',
      headers: headers(),
      body: JSON.stringify({ token: t, config }),
    });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || !j || j.ok === false) return { ok: false, msg: j?.error || `HTTP ${r.status}` };
    setInfo({ ok: true, at: Date.parse(j.updatedAt) || Date.now(), msg: '' });
    return { ok: true, at: j.updatedAt };
  } catch (e) {
    const msg = String(e?.message || e);
    setInfo({ ok: false, msg });
    return { ok: false, msg };
  }
}

/* 自检：读一次云端，报告通不通 / 最后同步时间 */
export async function testCloud() {
  try {
    const j = await getRemote(8000);
    return { ok: true, at: j.updatedAt, count: Object.keys(j.config || {}).length };
  } catch (e) {
    return { ok: false, msg: String(e?.message || e) };
  }
}

/* 运营数据一变就自动推（仅管理员、且填了口令），防抖避免连点刷爆 */
let pushTimer = null;
export function notifyOpsChanged() {
  if (store.state.session?.role !== 'admin' || !cloudToken.get()) return;
  clearTimeout(pushTimer);
  pushTimer = setTimeout(() => { pushConfig().catch(() => {}); }, 700);
}
