-- CuePay Seed Data (Subscription Plans + Platform Defaults)
-- All demo club data is explicitly labelled [DEMO]

insert into public.subscription_plans (code, name, monthly_price_paisa, setup_fee_min_paisa, setup_fee_max_paisa, max_tables, max_branches, max_staff, features, sort_order)
values
  (
    'basic',
    'Basic',
    149900,
    500000,
    1500000,
    3,
    1,
    2,
    '{"timers":true,"billing":true,"qr_codes":true,"cash_recording":true,"basic_dashboard":true,"digital_payments":false,"reports":false,"customer_history":false,"multiple_staff":false,"advanced_analytics":false,"multiple_branches":false,"priority_support":false}'::jsonb,
    1
  ),
  (
    'professional',
    'Professional',
    299900,
    500000,
    1500000,
    8,
    1,
    10,
    '{"timers":true,"billing":true,"qr_codes":true,"cash_recording":true,"basic_dashboard":true,"digital_payments":true,"reports":true,"customer_history":true,"multiple_staff":true,"advanced_analytics":false,"multiple_branches":false,"priority_support":false}'::jsonb,
    2
  ),
  (
    'premium',
    'Premium',
    499900,
    500000,
    1500000,
    15,
    10,
    50,
    '{"timers":true,"billing":true,"qr_codes":true,"cash_recording":true,"basic_dashboard":true,"digital_payments":true,"reports":true,"customer_history":true,"multiple_staff":true,"advanced_analytics":true,"multiple_branches":true,"priority_support":true}'::jsonb,
    3
  )
on conflict (code) do nothing;

insert into public.platform_settings (id, platform_name, support_email, support_phone, default_trial_days, khalti_gateway_status, fonepay_gateway_status, maintenance_mode)
values (1, 'CuePay', 'support@cuepay.com.np', '+977-1-5550199', 14, 'operational', 'operational', false)
on conflict (id) do nothing;
