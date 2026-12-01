// ============================================================
// pavo-auth · 林的视频工作台「云端账号中心」
// ------------------------------------------------------------
// 账号 = QQ 号，密码 PBKDF2 加盐哈希后存云端（不可逆，绝不留明文）。
// 注册后默认「待审核」，管理员在后台点通过才能登录。
// 邀请码在服务端核销：填了有效邀请码，注册即开通。
//
// 部署：Supabase → Edge Functions → New function → 名字 pavo-auth
//       粘贴本文件 → 关掉 Verify JWT → Deploy
// 依赖：已建好 pavo_users 表（supabase/sql/pavo_users.sql）
//       已设 PAVO_ADMIN_TOKEN（跟 pavo-config 共用）
// ============================================================

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type, x-admin-token',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

const json = (o: unknown, s = 200) =>
  new Response(JSON.stringify(o), { status: s, headers: { ...CORS, 'Content-Type': 'application/json' } });

const SB_URL = Deno.env.get('SUPABASE_URL') || '';
const SB_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SUPABASE_ANON_KEY') || '';
const ACCOUNT_RE = /^\d{5,12}$/;

/* ---------- 密码哈希：PBKDF2-SHA256，12 万次迭代，随机盐 ---------- */
async function hashPass(pass: string, salt?: string) {
  const s = salt || crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(pass), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: new TextEncoder().encode(s), iterations: 120000, hash: 'SHA-256' },
    key, 256,
  );
  const hex = [...new Uint8Array(bits)].map(b => b.toString(16).padStart(2, '0')).join('');
  return `${s}$${hex}`;
}

async function verifyPass(pass: string, stored: string) {
  const i = String(stored || '').indexOf('$');
  if (i <= 0) return false;
  const calc = await hashPass(pass, stored.slice(0, i));
  if (calc.length !== stored.length) return false;
  let diff = 0;
  for (let k = 0; k < calc.length; k++) diff |= calc.charCodeAt(k) ^ stored.charCodeAt(k);
  return diff === 0;   // 恒定时间比较，防时序探测
}

/* ---------- PostgREST 小封装 ---------- */
async function sb(path: string, opts: RequestInit = {}) {
  const r = await fetch(`${SB_URL}/rest/v1/${path}`, {
    ...opts,
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}`, 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const text = await r.text();
  let body: unknown = null;
  try { body = text ? JSON.parse(text) : null; } catch { body = text; }
  return { ok: r.ok, status: r.status, body };
}

/* ---------- 云端配置（只为核销邀请码） ---------- */
async function readConfig(): Promise<any | null> {
  const r = await sb('pavo_config?id=eq.main&select=data');
  if (!r.ok) return null;
  return Array.isArray(r.body) ? (r.body[0]?.data || null) : null;
}
async function writeConfig(data: unknown) {
  await sb('pavo_config', {
    method: 'POST',
    headers: { Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ id: 'main', data, updated_at: new Date().toISOString() }),
  });
}

function adminOk(req: Request) {
  const want = Deno.env.get('PAVO_ADMIN_TOKEN') || '';
  const got = req.headers.get('x-admin-token') || '';
  return !!want && got === want;
}

/* ---------- 注册 ---------- */
async function register(body: any) {
  const account = String(body?.account || '').trim();
  const nick = String(body?.nick || '').trim() || account;
  const pass = String(body?.pass || '');
  const inviteCode = String(body?.inviteCode || '').trim().toUpperCase();

  if (!ACCOUNT_RE.test(account)) return json({ ok: false, code: 'BAD_ACCOUNT', error: 'QQ 号要填 5-12 位数字' }, 400);
  if (pass.length < 6) return json({ ok: false, code: 'BAD_PASS', error: '密码至少 6 位' }, 400);

  const ex = await sb(`pavo_users?account=eq.${encodeURIComponent(account)}&select=account`);
  if (!ex.ok) return json({ ok: false, error: '查询账号失败' }, 500);
  if (Array.isArray(ex.body) && ex.body.length) {
    return json({ ok: false, code: 'EXISTS', error: '这个 QQ 号已经注册过了，直接登录就行' }, 409);
  }

  let approved = false, bonus: any = null, codeUsed = '';

  if (inviteCode) {
    const cfg = await readConfig();
    const invites = Array.isArray(cfg?.invites) ? cfg.invites : [];
    const it = invites.find((x: any) => String(x?.code || '').toUpperCase() === inviteCode);
    if (!it) return json({ ok: false, code: 'BAD_INVITE', error: '邀请码不对，检查一下字母' }, 400);
    if (it.usedBy) return json({ ok: false, code: 'USED_INVITE', error: '这个邀请码已经被用掉了' }, 409);
    it.usedBy = account;
    it.usedAt = Date.now();
    approved = true;
    codeUsed = it.code;
    const extra = Math.round(Number(it.extra) || 0);
    const days = Math.max(1, Math.round(Number(it.days) || 30));
    if (extra > 0) bonus = { extra, until: Date.now() + days * 86400000 };
    if (cfg) await writeConfig(cfg);
  }

  const passHash = await hashPass(pass);
  const ins = await sb('pavo_users', {
    method: 'POST',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({
      account, nick, pass_hash: passHash, approved,
      role: 'user', invite_code: codeUsed, bonus,
    }),
  });
  if (!ins.ok) {
    if (ins.status === 409) return json({ ok: false, code: 'EXISTS', error: '这个 QQ 号已经注册过了' }, 409);
    return json({ ok: false, error: '保存失败：' + JSON.stringify(ins.body) }, 500);
  }

  return json({
    ok: true, invited: approved, bonus,
    msg: approved ? '邀请码已生效，账号已开通，直接登录' : '申请已提交，管理员审核后即可登录',
  });
}

/* ---------- 登录 ---------- */
async function login(body: any) {
  const account = String(body?.account || '').trim();
  const pass = String(body?.pass || '');
  if (!account || !pass) return json({ ok: false, code: 'BAD_INPUT', error: '请输入账号和密码' }, 400);

  const r = await sb(`pavo_users?account=eq.${encodeURIComponent(account)}&select=account,nick,pass_hash,approved,role,bonus`);
  if (!r.ok) return json({ ok: false, error: '查询失败' }, 500);
  const u: any = Array.isArray(r.body) ? r.body[0] : null;
  if (!u) return json({ ok: false, code: 'NO_USER', error: '这个 QQ 号还没注册' }, 404);

  const okPass = await verifyPass(pass, u.pass_hash);
  if (!okPass) return json({ ok: false, code: 'BAD_PASS', error: '密码不对，再核对一下' }, 401);
  if (!u.approved) return json({ ok: false, code: 'PENDING', error: '账号还在等管理员审核，通过后就能登录' }, 403);

  sb(`pavo_users?account=eq.${encodeURIComponent(account)}`, {
    method: 'PATCH',
    headers: { Prefer: 'return=minimal' },
    body: JSON.stringify({ last_login_at: new Date().toISOString() }),
  }).catch(() => {});

  return json({ ok: true, user: { account: u.account, nick: u.nick, role: u.role || 'user', bonus: u.bonus || null } });
}

/* ---------- 入口 ---------- */
Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });
  if (req.method !== 'POST') return json({ ok: false, error: '只支持 POST' }, 405);

  let body: any;
  try { body = await req.json(); } catch { return json({ ok: false, error: '请求格式不对' }, 400); }
  const action = String(body?.action || '');

  try {
    if (action === 'register') return await register(body);
    if (action === 'login') return await login(body);

    if (action === 'list') {
      if (!adminOk(req)) return json({ ok: false, error: '管理口令不对' }, 403);
      const r = await sb('pavo_users?select=account,nick,approved,role,created_at,last_login_at,bonus&order=created_at.desc');
      if (!r.ok) return json({ ok: false, error: '读取用户失败' }, 500);
      return json({ ok: true, users: r.body || [] });
    }

    if (action === 'approve') {
      if (!adminOk(req)) return json({ ok: false, error: '管理口令不对' }, 403);
      const acct = String(body?.account || '');
      if (!acct) return json({ ok: false, error: '缺账号' }, 400);
      const r = await sb(`pavo_users?account=eq.${encodeURIComponent(acct)}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ approved: !!body?.approved }),
      });
      if (!r.ok) return json({ ok: false, error: '更新失败' }, 500);
      return json({ ok: true });
    }

    if (action === 'remove') {
      if (!adminOk(req)) return json({ ok: false, error: '管理口令不对' }, 403);
      const acct = String(body?.account || '');
      const r = await sb(`pavo_users?account=eq.${encodeURIComponent(acct)}`, { method: 'DELETE', headers: { Prefer: 'return=minimal' } });
      if (!r.ok) return json({ ok: false, error: '删除失败' }, 500);
      return json({ ok: true });
    }

    if (action === 'setpass') {
      if (!adminOk(req)) return json({ ok: false, error: '管理口令不对' }, 403);
      const acct = String(body?.account || '');
      const pass = String(body?.pass || '');
      if (pass.length < 6) return json({ ok: false, error: '密码至少 6 位' }, 400);
      const h = await hashPass(pass);
      const r = await sb(`pavo_users?account=eq.${encodeURIComponent(acct)}`, {
        method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ pass_hash: h }),
      });
      if (!r.ok) return json({ ok: false, error: '重置失败' }, 500);
      return json({ ok: true });
    }

    return json({ ok: false, error: '未知操作' }, 400);
  } catch (e) {
    return json({ ok: false, error: String(e) }, 500);
  }
});
