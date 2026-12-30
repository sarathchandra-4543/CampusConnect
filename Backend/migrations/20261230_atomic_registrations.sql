-- Seat allocation is serialized on the event row so concurrent Flask workers
-- cannot overbook an event. Apply this once in the Supabase SQL editor.
create or replace function public.register_for_event(p_user_id uuid, p_event_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public
as $$
declare
  selected_event public.events%rowtype;
  registration public.registrations%rowtype;
  registered_count bigint;
begin
  select * into selected_event
  from public.events
  where id = p_event_id
  for update;

  if not found then
    raise exception using errcode = 'P0002', message = 'Event not found.';
  end if;
  if lower(coalesce(selected_event.status, '')) = 'closed' then
    raise exception using errcode = 'P0001', message = 'This event is closed.';
  end if;

  if exists (select 1 from public.registrations where user_id = p_user_id and event_id = p_event_id) then
    raise exception using errcode = '23505', message = 'This user is already registered for this event.';
  end if;

  if selected_event.capacity is not null then
    select count(*) into registered_count
    from public.registrations where event_id = p_event_id;
    if registered_count >= selected_event.capacity then
      raise exception using errcode = 'P0001', message = 'This event is at capacity.';
    end if;
  end if;

  insert into public.registrations(user_id, event_id)
  values (p_user_id, p_event_id)
  returning * into registration;
  return to_jsonb(registration);
end;
$$;

create or replace function public.cancel_registration(p_user_id uuid, p_registration_id uuid)
returns boolean
language plpgsql
security invoker
set search_path = public
as $$
declare
  target_event_id uuid;
begin
  select event_id into target_event_id
  from public.registrations
  where id = p_registration_id and user_id = p_user_id;

  if target_event_id is null then
    return false;
  end if;

  -- Use the same event lock as registration; cancellation and registration
  -- therefore observe a consistent seat count.
  perform 1 from public.events where id = target_event_id for update;
  delete from public.registrations
  where id = p_registration_id and user_id = p_user_id;
  return found;
end;
$$;

grant execute on function public.register_for_event(uuid, uuid) to anon, authenticated;
grant execute on function public.cancel_registration(uuid, uuid) to anon, authenticated;
grant execute on function public.register_for_event(uuid, uuid) to service_role;
grant execute on function public.cancel_registration(uuid, uuid) to service_role;
