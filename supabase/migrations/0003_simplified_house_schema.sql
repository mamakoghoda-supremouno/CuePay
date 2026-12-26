-- CuePay Simplified Snooker House Schema (Two-Mode: Manager PIN + Zero-Friction Player QR)
-- Currency: NPR stored strictly as integer paisa (100 paisa = Rs. 1), NO minimum charge
-- Timezone: Asia/Kathmandu

create table if not exists public.house_config (
  id integer primary key check (id = 1),
  club_slug text unique not null default 'cuepay-house',
  club_name text not null default 'CuePay Snooker House',
  manager_pin_hash text not null,
  active_table_count integer not null default 5 check (active_table_count >= 1 and active_table_count <= 30),
  rate_per_minute_paisa integer not null default 500 check (rate_per_minute_paisa >= 0),
  common_payment_qr_image text,
  common_payment_label text default 'eSewa / Khalti / Fonepay / Bank QR',
  updated_at timestamptz not null default now()
);

create table if not exists public.house_tables (
  id text primary key,
  table_number integer unique not null,
  name text not null,
  status text not null check (status in ('available', 'active', 'awaiting_payment')) default 'available',
  is_visible boolean not null default true,
  custom_rate_per_minute_paisa integer,
  lump_sum_paisa integer,
  lump_sum_label text,
  discount_paisa integer not null default 0,
  discount_percent numeric(5,2) not null default 0,
  custom_qr_image text,
  updated_at timestamptz not null default now()
);

create table if not exists public.house_sessions (
  id text primary key,
  table_id text not null references public.house_tables(id) on delete cascade,
  session_token_hash text not null,
  status text not null check (status in ('active', 'awaiting_payment', 'paid')) default 'active',
  player_count integer not null default 2 check (player_count >= 1 and player_count <= 20),
  rate_per_minute_paisa integer not null,
  lump_sum_paisa integer,
  lump_sum_label text,
  discount_paisa integer not null default 0,
  discount_percent numeric(5,2) not null default 0,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_seconds integer,
  final_amount_paisa integer,
  payment_method text check (payment_method in ('qr', 'cash')),
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Enforce at most ONE open (active or awaiting_payment) session per table
create unique index if not exists idx_house_one_open_session_per_table
  on public.house_sessions(table_id)
  where status in ('active', 'awaiting_payment');

-- Enable Supabase Realtime for live Manager Grid & Player Phone sync
alter publication supabase_realtime add table public.house_config;
alter publication supabase_realtime add table public.house_tables;
alter publication supabase_realtime add table public.house_sessions;
