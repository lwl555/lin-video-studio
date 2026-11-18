-- ============================================================
-- 林的视频工作台 · 云端配置中心（只需运行一次）
-- 用法：Supabase 控制台 → 左边 SQL Editor → New query → 粘贴 → Run
-- 项目：wcnssyiqitugqfmcbdhe（跟其他项目共用的那个免费项目）
-- ============================================================

-- 1) 建表：只有一行 id='main'，整份运营配置存在 data 这个 jsonb 里
create table if not exists public.pavo_config (
  id text primary key,
  data jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- 2) 开启行级安全，但不给 anon / authenticated 任何直接权限。
--    所有读写都走 pavo-config 这个 Edge Function（用 service_role 密钥），
--    所以普通用户没法绕过后台直接改配置。
alter table public.pavo_config enable row level security;

-- 3) 初始化配置：预置一条「我的 GPU · Wan2.2」视频模型 + 一条内置文本模型。
--    已有数据就跳过，不会覆盖你改过的内容。
--    GPU 地址变了以后，去后台「默认模型」改这条的 Base URL 即可。
insert into public.pavo_config (id, data)
values ('main', jsonb_build_object(
  'notices', '[]'::jsonb,
  'invites', '[]'::jsonb,
  'defaults', '{}'::jsonb,
  'quota', jsonb_build_object('text', 0, 'image', 0, 'video', 0),
  'userQuota', '{}'::jsonb,
  'models', jsonb_build_array(
    jsonb_build_object(
      'id', 'pm_my_gpu_wan22', 'type', 'video', 'name', '我的 GPU · Wan2.2',
      'model', 'wan2.2',
      'baseUrl', 'https://u1291586-79491247a2b3.west.seetacloud.com:8443',
      'apiKey', '', 'meter', 'count', 'daily', 0, 'enabled', true,
      'createdAt', 1700000000000
    )
  )
))
on conflict (id) do nothing;

-- 4) 完成。可以去 Edge Functions 部署 pavo-config 了。
