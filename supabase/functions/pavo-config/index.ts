// ============================================================
// pavo-config · 林的视频工作台「云端配置中心」
// ------------------------------------------------------------
// 作用：把「平台默认模型 / 公告 / 邀请码 / 每日额度」存到一份云端配置里。
//      管理员在后台改 → 写云端；所有用户打开平台 → 自动读云端。
//      不动登录、不动作品，现有功能完全不受影响。
//
// 部署（Supabase Dashboard，不用装命令行）：
//   Edge Functions → New function → 名字填 pavo-config → 粘贴本文件 →
//   「Verify JWT」关掉 → Deploy。
//
// 再设一个管理员口令（Function Secrets 里加）：
//   PAVO_ADMIN_TOKEN = 你自己编的一串长口令（别告诉普通用户）
//
// 建表：先去 SQL Editor 跑一遍 supabase/sql/pavo_config.sql
// ============================================================

const CORS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
};

const json = (o: unknown, s = 200) =>
  new Response(JSON.stringify(o), {
    status: s,
    headers: { ...CORS, 'Content-Type': 'application/json' },
  });

const SB_URL = Deno.env.get('SUPABASE_URL') || '';
const SB_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || Deno.env.get('SUPABASE_ANON_KEY') || '';
const TABLE = 'pavo_config';
const ROW_ID = 'main';

/* 读：任何人可读（配置里不含密钥以外的隐私，模型 Key 本来就要给前端用） */
async function readConfig() {
  const r = await fetch(`${SB_URL}/rest/v1/${TABLE}?id=eq.${ROW_ID}&select=data,updated_at`, {
    headers: { apikey: SB_KEY, Authorization: `Bearer ${SB_KEY}` },
  });
  if (!r.ok) throw new Error(`读配置失败 ${r.status}: ${await r.text()}`);
  const rows = await r.json();
  return rows?.[0] || null;
}

/* 写：只认管理员口令。口令放在函数环境变量里，不进前端代码 */
async function writeConfig(config: unknown, token: string) {
  const want = Deno.env.get('PAVO_ADMIN_TOKEN') || '';
  if (!want) return json({ ok: false, error: '后台还没设 PAVO_ADMIN_TOKEN' }, 500);
  if (token !== want) return json({ ok: false, error: '管理口令不对' }, 403);

  const now = new Date().toISOString();
  const r = await fetch(`${SB_URL}/rest/v1/${TABLE}`, {
    method: 'POST',
    headers: {
      apikey: SB_KEY,
      Authorization: `Bearer ${SB_KEY}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=minimal',
    },
    body: JSON.stringify({ id: ROW_ID, data: config, updated_at: now }),
  });
  if (!r.ok) return json({ ok: false, error: `写配置失败 ${r.status}: ${await r.text()}` }, 500);
  return json({ ok: true, updatedAt: now });
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return new Response('ok', { headers: CORS });

  try {
    if (req.method === 'GET') {
      const row = await readConfig();
      return json({ ok: true, config: row?.data || {}, updatedAt: row?.updated_at || '' });
    }

    if (req.method === 'POST') {
      const body = await req.json();
      return await writeConfig(body?.config || {}, String(body?.token || ''));
    }

    return json({ ok: false, error: '只支持 GET / POST' }, 405);
  } catch (e) {
    return json({ ok: false, error: String(e) }, 500);
  }
});
