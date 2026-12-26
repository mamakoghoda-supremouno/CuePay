-- CuePay Initial Multi-Tenant PostgreSQL Schema (Supabase)
-- Currency: NPR stored strictly as integer paisa (100 paisa = Rs. 1)
-- Timezone default: Asia/Kathmandu

create extension if not exists "pgcrypto";

-- 1. USERS (mapped to Supabase auth.users)
create table if not exists public.users (
  id uuid primary key default gen_random_uuid(),
  email text unique not null,
  full_name text not null,
  phone text,
  role text not null check (role in ('super_admin', 'club_owner', 'manager', 'staff', 'player')) default 'player',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 2. CLUBS (Tenants)
create table if not exists public.clubs (
  id uuid primary key default gen_random_uuid(),
  slug text unique not null,
  name text not null,
  logo_url text,
  description text,
  phone text,
  email text,
  address text,
  city text default 'Kathmandu',
  timezone text not null default 'Asia/Kathmandu',
  currency text not null default 'NPR',
  status text not null check (status in ('active', 'suspended', 'deleted')) default 'active',
  owner_id uuid references public.users(id) on delete set null,
  is_demo boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_clubs_slug on public.clubs(slug);
create index if not exists idx_clubs_status on public.clubs(status);

-- 3. BRANCHES
create table if not exists public.branches (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  name text not null,
  address text,
  phone text,
  city text default 'Kathmandu',
  is_default boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_branches_club on public.branches(club_id);

-- 4. CLUB MEMBERS (Staff, Managers, Owners with granular permissions)
create table if not exists public.club_members (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  user_id uuid not null references public.users(id) on delete cascade,
  role text not null check (role in ('club_owner', 'manager', 'staff')),
  branch_id uuid references public.branches(id) on delete set null,
  permissions jsonb not null default '{"manage_tables":true,"start_stop_sessions":true,"record_cash":true,"view_reports":false,"manage_staff":false,"manage_settings":false}'::jsonb,
  assigned_table_ids jsonb not null default '[]'::jsonb,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique(club_id, user_id)
);

create index if not exists idx_club_members_user on public.club_members(user_id);
create index if not exists idx_club_members_club on public.club_members(club_id);

-- 5. TABLES
create table if not exists public.tables (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  table_number text not null,
  name text not null,
  table_type text not null check (table_type in ('snooker', 'pool', 'billiards', 'english_pool', 'carom')) default 'snooker',
  status text not null check (status in ('available', 'occupied', 'awaiting_payment', 'maintenance', 'disabled')) default 'available',
  hourly_rate_paisa integer not null check (hourly_rate_paisa >= 0) default 30000,
  billing_mode text not null check (billing_mode in ('per_minute', 'per_15_min', 'per_30_min', 'per_60_min')) default 'per_minute',
  min_charge_paisa integer not null check (min_charge_paisa >= 0) default 10000,
  time_of_day_rates jsonb not null default '[]'::jsonb,
  promo_config jsonb,
  rotating_pin text,
  pin_rotated_at timestamptz,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(club_id, branch_id, table_number)
);

create index if not exists idx_tables_club_status on public.tables(club_id, status);
create index if not exists idx_tables_branch on public.tables(branch_id);

-- 6. CUSTOMERS
create table if not exists public.customers (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  user_id uuid references public.users(id) on delete set null,
  name text not null,
  phone text,
  email text,
  notes text,
  total_sessions integer not null default 0,
  total_spent_paisa integer not null default 0,
  last_visit_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_customers_club on public.customers(club_id);
create index if not exists idx_customers_phone on public.customers(club_id, phone);

-- 7. SESSIONS
create table if not exists public.sessions (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  table_id uuid not null references public.tables(id) on delete restrict,
  customer_id uuid references public.customers(id) on delete set null,
  started_by_user_id uuid references public.users(id) on delete set null,
  ended_by_user_id uuid references public.users(id) on delete set null,
  session_token_hash text not null,
  status text not null check (status in (
    'pending_approval',
    'active',
    'awaiting_payment',
    'paid',
    'payment_failed',
    'cancelled',
    'refund_pending',
    'refunded'
  )) default 'active',
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  duration_seconds integer,
  estimated_or_final_paisa integer not null default 0,
  customer_name text,
  customer_phone text,
  notes text,
  long_session_alerted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- CRITICAL INVARIANT: Only one active or pending_approval session per table at any instant
create unique index if not exists idx_one_active_session_per_table
  on public.sessions(table_id)
  where status in ('pending_approval', 'active');

create index if not exists idx_sessions_club_status on public.sessions(club_id, status);
create index if not exists idx_sessions_started_at on public.sessions(club_id, started_at desc);

-- 8. SESSION PRICING SNAPSHOTS (immutable once created at session start)
create table if not exists public.session_pricing_snapshots (
  id uuid primary key default gen_random_uuid(),
  session_id uuid unique not null references public.sessions(id) on delete cascade,
  club_id uuid not null references public.clubs(id) on delete cascade,
  hourly_rate_paisa integer not null check (hourly_rate_paisa >= 0),
  billing_mode text not null check (billing_mode in ('per_minute', 'per_15_min', 'per_30_min', 'per_60_min')),
  min_charge_paisa integer not null check (min_charge_paisa >= 0),
  rounding_rule text not null default 'ceil',
  applied_time_of_day_label text,
  applied_promo_label text,
  discount_percent numeric(5,2) not null default 0,
  discount_fixed_paisa integer not null default 0,
  policy_summary text not null,
  raw_config jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_pricing_snapshots_club on public.session_pricing_snapshots(club_id);

-- 9. INVOICES (strictly 1:1 with session)
create table if not exists public.invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_number text unique not null,
  club_id uuid not null references public.clubs(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  session_id uuid unique not null references public.sessions(id) on delete restrict,
  table_id uuid not null references public.tables(id) on delete restrict,
  customer_id uuid references public.customers(id) on delete set null,
  subtotal_paisa integer not null check (subtotal_paisa >= 0),
  discount_paisa integer not null default 0 check (discount_paisa >= 0),
  tax_paisa integer not null default 0 check (tax_paisa >= 0),
  total_paisa integer not null check (total_paisa >= 0),
  status text not null check (status in (
    'awaiting_payment',
    'paid',
    'payment_failed',
    'cancelled',
    'refund_pending',
    'refunded'
  )) default 'awaiting_payment',
  issued_at timestamptz not null default now(),
  paid_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_invoices_club_status on public.invoices(club_id, status);
create index if not exists idx_invoices_issued_at on public.invoices(club_id, issued_at desc);

-- 10. PAYMENTS (many attempts per invoice, idempotent)
create table if not exists public.payments (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  invoice_id uuid not null references public.invoices(id) on delete restrict,
  session_id uuid not null references public.sessions(id) on delete restrict,
  provider text not null check (provider in ('cash', 'demo', 'khalti', 'fonepay')),
  idempotency_key text unique not null,
  provider_reference text unique,
  provider_transaction_id text,
  amount_paisa integer not null check (amount_paisa >= 0),
  status text not null check (status in (
    'initiated',
    'pending',
    'verified',
    'failed',
    'cancelled',
    'refund_pending',
    'refunded'
  )) default 'initiated',
  recorded_by_user_id uuid references public.users(id) on delete set null,
  is_demo boolean not null default false,
  verified_at timestamptz,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- Prevent multiple verified payments for the same invoice
create unique index if not exists idx_one_verified_payment_per_invoice
  on public.payments(invoice_id)
  where status = 'verified';

create index if not exists idx_payments_club_status on public.payments(club_id, status);
create index if not exists idx_payments_invoice on public.payments(invoice_id);

-- 11. PAYMENT WEBHOOK EVENTS (idempotent callback log)
create table if not exists public.payment_webhook_events (
  id uuid primary key default gen_random_uuid(),
  club_id uuid references public.clubs(id) on delete set null,
  provider text not null,
  event_key text unique not null,
  payment_id uuid references public.payments(id) on delete set null,
  signature_valid boolean not null default false,
  payload jsonb not null,
  processed_at timestamptz,
  status text not null default 'received',
  created_at timestamptz not null default now()
);

-- 12. QR CODES
create table if not exists public.qr_codes (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  branch_id uuid not null references public.branches(id) on delete cascade,
  table_id uuid not null references public.tables(id) on delete cascade,
  code_token text unique not null,
  target_path text not null,
  status text not null check (status in ('active', 'disabled', 'rotated')) default 'active',
  scan_count integer not null default 0,
  last_scanned_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_qr_codes_table on public.qr_codes(table_id);

-- 13. SUBSCRIPTION PLANS (editable by Super Admin)
create table if not exists public.subscription_plans (
  id uuid primary key default gen_random_uuid(),
  code text unique not null,
  name text not null,
  monthly_price_paisa integer not null check (monthly_price_paisa >= 0),
  setup_fee_min_paisa integer not null default 500000,
  setup_fee_max_paisa integer not null default 1500000,
  max_tables integer not null check (max_tables > 0),
  max_branches integer not null default 1,
  max_staff integer not null default 3,
  features jsonb not null default '{}'::jsonb,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- 14. SUBSCRIPTIONS
create table if not exists public.subscriptions (
  id uuid primary key default gen_random_uuid(),
  club_id uuid not null references public.clubs(id) on delete cascade,
  plan_id uuid not null references public.subscription_plans(id) on delete restrict,
  status text not null check (status in ('trialing', 'active', 'past_due', 'expired', 'cancelled')) default 'trialing',
  monthly_price_paisa integer not null,
  setup_fee_paisa integer not null default 0,
  current_period_start timestamptz not null default now(),
  current_period_end timestamptz not null,
  trial_ends_at timestamptz,
  invoice_history jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_subscriptions_club on public.subscriptions(club_id);

-- 15. AUDIT LOGS (immutable append-only)
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  club_id uuid references public.clubs(id) on delete set null,
  actor_user_id uuid references public.users(id) on delete set null,
  actor_role text,
  action text not null,
  entity_type text not null,
  entity_id text not null,
  reason text,
  before_state jsonb,
  after_state jsonb,
  ip_address text,
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_logs_club_created on public.audit_logs(club_id, created_at desc);

-- 16. NOTIFICATIONS
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  club_id uuid references public.clubs(id) on delete cascade,
  user_id uuid references public.users(id) on delete cascade,
  type text not null,
  title text not null,
  message text not null,
  severity text not null check (severity in ('info', 'warning', 'error', 'success')) default 'info',
  is_read boolean not null default false,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_club on public.notifications(club_id, is_read);

-- 17. CLUB SETTINGS (per-club configuration + AES-256-GCM encrypted merchant credentials)
create table if not exists public.club_settings (
  id uuid primary key default gen_random_uuid(),
  club_id uuid unique not null references public.clubs(id) on delete cascade,
  free_table_on_end boolean not null default false,
  start_verification_mode text not null check (start_verification_mode in ('open', 'table_pin', 'staff_approval')) default 'open',
  pin_rotation_minutes integer not null default 30,
  long_session_alert_minutes integer not null default 180,
  default_billing_mode text not null check (default_billing_mode in ('per_minute', 'per_15_min', 'per_30_min', 'per_60_min')) default 'per_minute',
  default_hourly_rate_paisa integer not null default 30000,
  default_min_charge_paisa integer not null default 10000,
  terms_text text not null default 'Billing starts immediately on server confirmation. Please settle your bill at session end.',
  khalti_enabled boolean not null default true,
  khalti_mode text not null check (khalti_mode in ('demo', 'sandbox', 'live')) default 'demo',
  khalti_credentials_encrypted text,
  fonepay_enabled boolean not null default true,
  fonepay_mode text not null check (fonepay_mode in ('demo', 'sandbox', 'live')) default 'demo',
  fonepay_credentials_encrypted text,
  cash_enabled boolean not null default true,
  updated_at timestamptz not null default now()
);

-- 18. PLATFORM SETTINGS & SUPPORT REQUESTS (Super Admin)
create table if not exists public.platform_settings (
  id integer primary key check (id = 1),
  platform_name text not null default 'CuePay',
  support_email text not null default 'support@cuepay.com.np',
  support_phone text not null default '+977-1-5550199',
  default_trial_days integer not null default 14,
  khalti_gateway_status text not null default 'operational',
  fonepay_gateway_status text not null default 'operational',
  maintenance_mode boolean not null default false,
  updated_at timestamptz not null default now()
);

create table if not exists public.support_requests (
  id uuid primary key default gen_random_uuid(),
  club_id uuid references public.clubs(id) on delete set null,
  name text not null,
  email text not null,
  phone text,
  subject text not null,
  message text not null,
  status text not null check (status in ('open', 'in_progress', 'resolved')) default 'open',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
