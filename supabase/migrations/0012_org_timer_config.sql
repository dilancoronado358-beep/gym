-- ============================================================================
-- MIGRACIÓN 0012: CONFIGURACIÓN Y CONTROL REMOTO DE TEMPORIZADOR POR ORGANIZACIÓN
-- ============================================================================
-- Permite que cada organización configure su propio temporizador (tiempos de
-- rutina, descanso, rondas, sonido y ejercicios) desde Configuración, que la
-- pantalla completa (/temporizador?org=<gym_id>) sincronice esos datos en
-- tiempo real, y que se pueda iniciar/pausar/saltar/reiniciar desde el celular.
-- ============================================================================

create table if not exists public.gym_timer_configs (
  gym_id uuid primary key references public.gyms(id) on delete cascade,
  title text not null default 'TEMPORIZADOR DE ENTRENAMIENTO',
  work_seconds integer not null default 40 check (work_seconds >= 5),
  rest_seconds integer not null default 20 check (rest_seconds >= 0),
  prep_seconds integer not null default 5 check (prep_seconds >= 0),
  rounds integer not null default 8 check (rounds >= 1 and rounds <= 99),
  sound_profile text not null default 'bell' check (sound_profile in ('bell', 'buzzer', 'beep')),
  sound_enabled boolean not null default true,
  volume numeric(3, 2) not null default 0.90 check (volume >= 0 and volume <= 1),
  exercises jsonb not null default '[]'::jsonb,
  remote_command text not null default 'IDLE',
  remote_command_id bigint not null default 0,
  remote_command_at timestamptz,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);

-- Columnas idempotentes por si la tabla ya fue creada antes
alter table public.gym_timer_configs
  add column if not exists remote_command text not null default 'IDLE';
alter table public.gym_timer_configs
  add column if not exists remote_command_id bigint not null default 0;
alter table public.gym_timer_configs
  add column if not exists remote_command_at timestamptz;

alter table public.gym_timer_configs enable row level security;

drop policy if exists "Public read gym timer configs" on public.gym_timer_configs;
create policy "Public read gym timer configs"
  on public.gym_timer_configs
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Org members manage gym timer configs" on public.gym_timer_configs;
create policy "Org members manage gym timer configs"
  on public.gym_timer_configs
  for all
  to authenticated
  using (gym_id = public.get_my_gym_id() or public.is_superadmin())
  with check (gym_id = public.get_my_gym_id() or public.is_superadmin());

-- Habilitar Realtime para sincronización automática en pantallas / TV
do $$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'gym_timer_configs'
  ) then
    alter publication supabase_realtime add table public.gym_timer_configs;
  end if;
end $$;

-- RPC pública para cargar la configuración del temporizador de una organización
create or replace function public.get_public_gym_timer_config(p_gym_id uuid default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_gym record;
  v_cfg record;
begin
  if p_gym_id is not null then
    select id, commercial_name, logo_url
    into v_gym
    from public.gyms
    where id = p_gym_id
    limit 1;
  end if;

  if v_gym.id is null then
    select id, commercial_name, logo_url
    into v_gym
    from public.gyms
    where active = true
    order by created_at asc
    limit 1;
  end if;

  if v_gym.id is null then
    return jsonb_build_object(
      'gym_id', null,
      'gym_name', 'ENSING FIT',
      'logo_url', null,
      'title', 'TEMPORIZADOR DE ENTRENAMIENTO',
      'work_seconds', 40,
      'rest_seconds', 20,
      'prep_seconds', 5,
      'rounds', 8,
      'sound_profile', 'bell',
      'sound_enabled', true,
      'volume', 0.90,
      'exercises', '[]'::jsonb,
      'remote_command', 'IDLE',
      'remote_command_id', 0,
      'remote_command_at', null,
      'updated_at', now()
    );
  end if;

  select *
  into v_cfg
  from public.gym_timer_configs
  where gym_id = v_gym.id;

  return jsonb_build_object(
    'gym_id', v_gym.id,
    'gym_name', v_gym.commercial_name,
    'logo_url', v_gym.logo_url,
    'title', coalesce(v_cfg.title, 'TEMPORIZADOR DE ENTRENAMIENTO'),
    'work_seconds', coalesce(v_cfg.work_seconds, 40),
    'rest_seconds', coalesce(v_cfg.rest_seconds, 20),
    'prep_seconds', coalesce(v_cfg.prep_seconds, 5),
    'rounds', coalesce(v_cfg.rounds, 8),
    'sound_profile', coalesce(v_cfg.sound_profile, 'bell'),
    'sound_enabled', coalesce(v_cfg.sound_enabled, true),
    'volume', coalesce(v_cfg.volume, 0.90),
    'exercises', coalesce(v_cfg.exercises, '[]'::jsonb),
    'remote_command', coalesce(v_cfg.remote_command, 'IDLE'),
    'remote_command_id', coalesce(v_cfg.remote_command_id, 0),
    'remote_command_at', v_cfg.remote_command_at,
    'updated_at', coalesce(v_cfg.updated_at, now())
  );
end;
$$;

-- RPC para enviar comando remoto (START, PAUSE, RESUME, TOGGLE, SKIP, RESET) desde celular/PC a la TV
create or replace function public.send_gym_timer_command(
  p_gym_id uuid,
  p_command text
)
returns bigint
language plpgsql
security definer
set search_path = public
as $$
declare
  v_cmd text := upper(coalesce(p_command, ''));
  v_cmd_id bigint := (extract(epoch from clock_timestamp()) * 1000)::bigint;
begin
  if auth.uid() is null then
    raise exception 'Debes iniciar sesión para controlar el temporizador.';
  end if;

  if not (public.is_superadmin() or p_gym_id = public.get_my_gym_id()) then
    raise exception 'No tienes permisos sobre el temporizador de esta organización.';
  end if;

  if v_cmd not in ('START', 'PAUSE', 'RESUME', 'TOGGLE', 'SKIP', 'RESET') then
    raise exception 'Comando de temporizador inválido: %', v_cmd;
  end if;

  insert into public.gym_timer_configs (gym_id, remote_command, remote_command_id, remote_command_at, updated_by, updated_at)
  values (p_gym_id, v_cmd, v_cmd_id, now(), auth.uid(), now())
  on conflict (gym_id) do update
  set remote_command = excluded.remote_command,
      remote_command_id = excluded.remote_command_id,
      remote_command_at = excluded.remote_command_at,
      updated_by = excluded.updated_by,
      updated_at = excluded.updated_at;

  return v_cmd_id;
end;
$$;

grant execute on function public.get_public_gym_timer_config(uuid) to anon, authenticated;
grant execute on function public.send_gym_timer_command(uuid, text) to authenticated;

notify pgrst, 'reload schema';
