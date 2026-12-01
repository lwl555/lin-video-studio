-- ============================================================
-- 林的视频工作台 · 云端用户表（只需运行一次）
-- 用法：Supabase 控制台 → SQL Editor → 粘贴 → Run
-- 说明：账号 = QQ 号；密码只存 PBKDF2 加盐哈希（不可逆），绝不存明文。
-- ============================================================

create table if not exists public.pavo_users (
  account       text primary key,              -- QQ 号
  nick          text not null default '',
  pass_hash     text not null,                 -- 格式 salt$pbkdf2hex
  approved      boolean not null default false,
  role          text not null default 'user',
  invited_by    text default '',
  invite_code   text default '',
  bonus         jsonb,                          -- {extra, until} 邀请奖励（可选）
  created_at    timestamptz not null default now(),
  last_login_at timestamptz
);

create index if not exists pavo_users_created_idx on public.pavo_users (created_at desc);
create index if not exists pavo_users_approved_idx on public.pavo_users (approved);

-- 开启 RLS：不让 anon / authenticated 直接读写，全部走 pavo-auth 函数（service_role）
alter table public.pavo_users enable row level security;

-- 完成。
