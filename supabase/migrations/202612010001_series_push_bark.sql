-- Add native Bark (iOS) push notification support to user_notification_channels
-- and update get_due_series_notifications RPC.
-- Apply after 202611270001_series_push_notifications.sql.

alter table public.user_notification_channels
  add column if not exists bark_enabled boolean not null default false,
  add column if not exists bark_url text not null default '';

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'user_notification_channels_bark_url_length_check'
  ) then
    alter table public.user_notification_channels
      add constraint user_notification_channels_bark_url_length_check
      check (length(bark_url) <= 2048);
  end if;
end $$;

create or replace function public.get_due_series_notifications(
  p_cooldown_hours integer default 2,
  p_limit integer default 200
)
returns jsonb language sql stable security definer set search_path = '' as $$
  with eligible_channels as (
    select c.*
    from public.user_notification_channels c
    join public.user_accounts a on a.id = c.user_id
    where a.enabled = true
      and c.enabled = true
      and (c.telegram_enabled or c.discord_enabled or c.bark_enabled or c.webhook_enabled)
  ),
  active_favorites as (
    select
      f.user_id,
      coalesce(f.value ->> 'id', f.item_key) || '::' || (
        case
          when (f.value ->> 'sourceType') = 'tmdb'
            then coalesce(nullif(f.value -> 'tracking' ->> 'seasonNumber', ''), '1')
          else 'cms'
        end
      ) as expected_tracking_key,
      (f.value -> 'tracking' -> 'bindings') -> (
        case
          when (f.value ->> 'sourceType') = 'tmdb'
            then coalesce(nullif(f.value -> 'tracking' ->> 'seasonNumber', ''), '1')
          else 'cms'
        end
      ) as binding,
      coalesce(
        nullif(f.value -> 'media' ->> 'title', ''),
        nullif(f.value -> 'media' ->> 'vodName', ''),
        ''
      ) as fav_title
    from public.user_sync_records f
    join eligible_channels ec on ec.user_id = f.user_id
    where f.kind = 'favorite'
      and f.deleted = false
      and (f.value -> 'tracking' ->> 'enabled') = 'true'
  ),
  due_items as (
    select
      n.user_id,
      n.resource_hash,
      n.tracking_key,
      n.source_code,
      n.vod_id,
      n.known_episodes,
      coalesce(nullif(n.title, ''), fav.fav_title, '') as title,
      n.last_checked_at
    from public.series_notifications n
    join active_favorites fav
      on fav.user_id = n.user_id
      and fav.expected_tracking_key = n.tracking_key
      and (
        case
          when fav.binding is null or jsonb_typeof(fav.binding) <> 'object'
            then n.binding_key = 'auto'
          else n.binding_key ~ '^\[.*\]$'
            and n.binding_key::jsonb = jsonb_build_array(
              coalesce(fav.binding ->> 'sourceCode', ''),
              coalesce(fav.binding ->> 'vodId', '')
            )
        end
      )
    where n.source_completed = false
      and (
        n.last_checked_at is null
        or n.last_checked_at < now() - make_interval(hours => greatest(0, coalesce(p_cooldown_hours, 2)))
      )
    order by n.last_checked_at asc nulls first, n.user_id, n.resource_hash
    limit greatest(1, least(coalesce(p_limit, 200), 500))
  )
  select jsonb_build_object(
    'channels', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', ec.user_id,
        'telegram_enabled', ec.telegram_enabled,
        'telegram_bot_token', ec.telegram_bot_token,
        'telegram_chat_id', ec.telegram_chat_id,
        'discord_enabled', ec.discord_enabled,
        'discord_mode', ec.discord_mode,
        'discord_webhook_url', ec.discord_webhook_url,
        'discord_bot_token', ec.discord_bot_token,
        'discord_user_id', ec.discord_user_id,
        'bark_enabled', ec.bark_enabled,
        'bark_url', ec.bark_url,
        'webhook_enabled', ec.webhook_enabled,
        'webhook_url', ec.webhook_url,
        'webhook_secret', ec.webhook_secret
      ))
      from eligible_channels ec
    ), '[]'::jsonb),
    'items', coalesce((
      select jsonb_agg(jsonb_build_object(
        'user_id', d.user_id,
        'resource_hash', d.resource_hash,
        'tracking_key', d.tracking_key,
        'source_code', d.source_code,
        'vod_id', d.vod_id,
        'known_episodes', d.known_episodes,
        'title', d.title
      ))
      from due_items d
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.get_due_series_notifications(integer, integer) from public, anon, authenticated;
grant execute on function public.get_due_series_notifications(integer, integer) to service_role;
