-- ============================================================================
-- MIGRACIÓN 0014: SNAPSHOT OFFLINE PARA KIOSCO FACIAL Y CÓDIGOS
-- ============================================================================
-- Permite que la tablet de reconocimiento facial y el Hub Local guarden en
-- caché local los clientes activos, sus vectores faciales 128D, vigencia de
-- membresía y frases diarias para seguir operando sin internet y sincronizar
-- automáticamente al volver la conexión.
-- ============================================================================

create or replace function public.get_kiosk_offline_snapshot(p_gym_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_gym record;
  v_clients jsonb;
  v_phrases jsonb;
begin
  select id, commercial_name, logo_url
  into v_gym
  from public.gyms
  where id = p_gym_id
  limit 1;

  if v_gym.id is null then
    return jsonb_build_object('ok', false, 'error', 'Organización no encontrada');
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', c.id,
        'access_code', c.access_code,
        'document_id', c.document_id,
        'first_name', c.first_name,
        'last_name', c.last_name,
        'phone', c.phone,
        'email', c.email,
        'status', c.status,
        'registered_at', c.registered_at,
        'face_descriptor', (
          select bc.face_descriptor
          from public.biometric_credentials bc
          where bc.gym_id = p_gym_id
            and bc.client_id = c.id
            and bc.active = true
            and bc.face_descriptor is not null
          order by bc.created_at desc
          limit 1
        ),
        'membership', (
          select jsonb_build_object(
            'id', m.id,
            'plan_name', mp.name,
            'plan_category', mp.category,
            'start_date', m.start_date,
            'end_date', m.end_date,
            'status', m.status
          )
          from public.memberships m
          join public.membership_plans mp on mp.id = m.plan_id
          where m.gym_id = p_gym_id
            and m.client_id = c.id
          order by
            case when m.status = 'ACTIVA' then 0 else 1 end,
            m.end_date desc
          limit 1
        )
      )
    ),
    '[]'::jsonb
  )
  into v_clients
  from public.clients c
  where c.gym_id = p_gym_id;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'phrase', dp.phrase,
        'author', dp.author,
        'scheduled_date', dp.scheduled_date,
        'sort_order', dp.sort_order
      ) order by dp.sort_order asc, dp.created_at asc
    ),
    '[]'::jsonb
  )
  into v_phrases
  from public.daily_phrases dp
  where dp.gym_id = p_gym_id
    and dp.active = true;

  return jsonb_build_object(
    'ok', true,
    'gym_id', v_gym.id,
    'gym_name', v_gym.commercial_name,
    'logo_url', v_gym.logo_url,
    'synced_at', now(),
    'clients', v_clients,
    'phrases', v_phrases
  );
end;
$$;

grant execute on function public.get_kiosk_offline_snapshot(uuid) to anon, authenticated;

notify pgrst, 'reload schema';
