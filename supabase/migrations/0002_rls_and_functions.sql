-- CuePay Row Level Security (RLS) & Helper Functions
-- Enforces strict multi-tenant isolation: Club A can NEVER read or write Club B's data.

create or replace function public.is_super_admin()
returns boolean
language sql
stable
security definer
as $$
  select exists (
    select 1 from public.users
    where id = auth.uid() and role = 'super_admin' and is_active = true
  );
$$;

create or replace function public.is_club_member(target_club_id uuid)
returns boolean
language sql
stable
security definer
as $$
  select exists (
    select 1 from public.club_members
    where club_id = target_club_id and user_id = auth.uid() and is_active = true
  ) or public.is_super_admin();
$$;

create or replace function public.is_club_owner_or_manager(target_club_id uuid)
returns boolean
language sql
stable
security definer
as $$
  select exists (
    select 1 from public.club_members
    where club_id = target_club_id
      and user_id = auth.uid()
      and role in ('club_owner', 'manager')
      and is_active = true
  ) or public.is_super_admin();
$$;

-- Enable RLS across all tenant-scoped and sensitive tables
alter table public.users enable row level security;
alter table public.clubs enable row level security;
alter table public.branches enable row level security;
alter table public.club_members enable row level security;
alter table public.tables enable row level security;
alter table public.customers enable row level security;
alter table public.sessions enable row level security;
alter table public.session_pricing_snapshots enable row level security;
alter table public.invoices enable row level security;
alter table public.payments enable row level security;
alter table public.payment_webhook_events enable row level security;
alter table public.qr_codes enable row level security;
alter table public.subscription_plans enable row level security;
alter table public.subscriptions enable row level security;
alter table public.audit_logs enable row level security;
alter table public.notifications enable row level security;
alter table public.club_settings enable row level security;
alter table public.platform_settings enable row level security;
alter table public.support_requests enable row level security;

-- USERS
create policy "users_read_self_or_admin" on public.users
  for select using (id = auth.uid() or public.is_super_admin());
create policy "users_update_self_or_admin" on public.users
  for update using (id = auth.uid() or public.is_super_admin());

-- CLUBS (Public active club metadata needed for QR scan; mutations restricted to owner/admin)
create policy "clubs_public_read_active" on public.clubs
  for select using (status = 'active' or public.is_club_member(id));
create policy "clubs_owner_update" on public.clubs
  for update using (public.is_club_owner_or_manager(id));
create policy "clubs_super_admin_all" on public.clubs
  for all using (public.is_super_admin());

-- BRANCHES
create policy "branches_tenant_select" on public.branches
  for select using (public.is_club_member(club_id));
create policy "branches_tenant_manage" on public.branches
  for all using (public.is_club_owner_or_manager(club_id));

-- CLUB MEMBERS
create policy "club_members_tenant_select" on public.club_members
  for select using (public.is_club_member(club_id));
create policy "club_members_tenant_manage" on public.club_members
  for all using (public.is_club_owner_or_manager(club_id));

-- TABLES
create policy "tables_tenant_select" on public.tables
  for select using (public.is_club_member(club_id));
create policy "tables_tenant_manage" on public.tables
  for all using (public.is_club_owner_or_manager(club_id));

-- CUSTOMERS
create policy "customers_tenant_select" on public.customers
  for select using (public.is_club_member(club_id) or user_id = auth.uid());
create policy "customers_tenant_manage" on public.customers
  for all using (public.is_club_member(club_id));

-- SESSIONS (Guest players access only via server-side signed session token through service-role API)
create policy "sessions_tenant_select" on public.sessions
  for select using (public.is_club_member(club_id) or started_by_user_id = auth.uid());
create policy "sessions_tenant_manage" on public.sessions
  for all using (public.is_club_member(club_id));

-- PRICING SNAPSHOTS
create policy "snapshots_tenant_select" on public.session_pricing_snapshots
  for select using (public.is_club_member(club_id));

-- INVOICES
create policy "invoices_tenant_select" on public.invoices
  for select using (public.is_club_member(club_id));
create policy "invoices_tenant_manage" on public.invoices
  for all using (public.is_club_member(club_id));

-- PAYMENTS
create policy "payments_tenant_select" on public.payments
  for select using (public.is_club_member(club_id));
create policy "payments_tenant_manage" on public.payments
  for all using (public.is_club_member(club_id));

-- WEBHOOK EVENTS (Server / Super Admin / Club Owner read-only)
create policy "webhooks_tenant_select" on public.payment_webhook_events
  for select using (public.is_super_admin() or (club_id is not null and public.is_club_owner_or_manager(club_id)));

-- QR CODES
create policy "qr_codes_tenant_select" on public.qr_codes
  for select using (public.is_club_member(club_id));
create policy "qr_codes_tenant_manage" on public.qr_codes
  for all using (public.is_club_owner_or_manager(club_id));

-- SUBSCRIPTION PLANS (Publicly readable for pricing page; Super Admin writes)
create policy "plans_public_read" on public.subscription_plans
  for select using (true);
create policy "plans_super_admin_write" on public.subscription_plans
  for all using (public.is_super_admin());

-- SUBSCRIPTIONS
create policy "subscriptions_tenant_select" on public.subscriptions
  for select using (public.is_club_member(club_id));
create policy "subscriptions_super_admin_all" on public.subscriptions
  for all using (public.is_super_admin());

-- AUDIT LOGS (Append-only via server; readable by club owners/managers and super admin)
create policy "audit_logs_tenant_select" on public.audit_logs
  for select using (public.is_super_admin() or (club_id is not null and public.is_club_owner_or_manager(club_id)));

-- NOTIFICATIONS
create policy "notifications_tenant_select" on public.notifications
  for select using (public.is_super_admin() or (club_id is not null and public.is_club_member(club_id)) or user_id = auth.uid());
create policy "notifications_tenant_update" on public.notifications
  for update using (public.is_super_admin() or (club_id is not null and public.is_club_member(club_id)) or user_id = auth.uid());

-- CLUB SETTINGS (Never expose encrypted credentials directly to non-owner roles)
create policy "club_settings_owner_all" on public.club_settings
  for all using (public.is_club_owner_or_manager(club_id));

-- PLATFORM SETTINGS & SUPPORT
create policy "platform_settings_read" on public.platform_settings
  for select using (true);
create policy "platform_settings_admin_write" on public.platform_settings
  for all using (public.is_super_admin());

create policy "support_requests_admin_all" on public.support_requests
  for all using (public.is_super_admin());

-- Enable Supabase Realtime on live dashboard tables
alter publication supabase_realtime add table public.tables;
alter publication supabase_realtime add table public.sessions;
alter publication supabase_realtime add table public.payments;
alter publication supabase_realtime add table public.notifications;
