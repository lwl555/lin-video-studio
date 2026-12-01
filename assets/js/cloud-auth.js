/* ============================================================
 *  云端账号中心（前端调用层）
 *  ------------------------------------------------------------
 *  注册 / 登录 / 审核 全部走 Supabase 的 pavo-auth 函数。
 *  密码只在传输时出现，服务端 PBKDF2 加盐后存库，前端不留明文。
 * ============================================================ */
import { store } from './store.js';
import { cloudToken } from './cloud-config.js';

const AUTH_URL = 'https://wcnssyiqitugqfmcbdhe.supabase.co/functions/v1/pavo-auth';

async function post(body, { admin = false, timeout = 12000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (admin) headers['x-admin-token'] = cloudToken.get();
    const r = await fetch(AUTH_URL, { method: 'POST', headers, body: JSON.stringify(body), signal: ctl.signal });
    const j = await r.json().catch(() => ({}));
    if (!j || typeof j !== 'object') return { ok: false, error: '云端返回异常' };
    return j;
  } catch (e) {
    return { ok: false, error: '连不上云端：' + String(e?.message || e) };
  } finally { clearTimeout(timer); }
}

export const cloudAuth = {
  register(account, nick, pass, inviteCode = '') {
    return post({ action: 'register', account, nick, pass, inviteCode });
  },
  login(account, pass) {
    return post({ action: 'login', account, pass });
  },
  list() {
    return post({ action: 'list' }, { admin: true });
  },
  approve(account, approved) {
    return post({ action: 'approve', account, approved }, { admin: true });
  },
  remove(account) {
    return post({ action: 'remove', account }, { admin: true });
  },
  setpass(account, pass) {
    return post({ action: 'setpass', account, pass }, { admin: true });
  },
};

/* 把云端用户合并进本地 users 缓存，供后台列表 / 用量统计显示 */
export async function syncUsersToLocal() {
  if (!cloudToken.get()) return { ok: false, error: '还没填管理口令' };
  const r = await cloudAuth.list();
  if (!r.ok) return r;
  const users = Array.isArray(r.users) ? r.users : [];
  const local = store.state.users || (store.state.users = []);
  for (const u of users) {
    const ex = local.find(x => x.account === u.account);
    if (ex) {
      ex.nick = u.nick || ex.nick;
      ex.approved = !!u.approved;
      ex.cloud = true;
    } else {
      local.push({
        account: u.account,
        nick: u.nick || u.account,
        approved: !!u.approved,
        cloud: true,
        createdAt: Date.parse(u.created_at) || Date.now(),
        bonus: u.bonus || null,
      });
    }
  }
  store.save();
  return { ok: true, count: users.length, users };
}
