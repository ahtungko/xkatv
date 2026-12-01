import { syncClient } from '@/shared/sync/client'
import { useAuthStore } from '@/shared/store/authStore'
import { useSettingStore } from '@/shared/store/settingStore'
import { useLiveStore, type GlobalLiveSubscriptionItem } from '@/shared/store/liveStore'
import type { LiveSubscription } from '@/shared/types/live'

const BROADCAST_CHANNEL_NAME = 'xkatv-live-settings'
const LIVE_PROXY_URL_SETTING_KEY = 'live_proxy_url'
const LIVE_SUBSCRIPTIONS_SETTING_KEY = 'live_subscriptions'

type LiveSettingMessage =
  | {
      type: 'LIVE_SETTING_CHANGED'
      enabled: boolean
    }
  | {
      type: 'LIVE_PROXY_URL_CHANGED'
      url: string
    }
  | {
      type: 'LIVE_SUBSCRIPTIONS_CHANGED'
      subscriptions: GlobalLiveSubscriptionItem[]
    }

let broadcastChannel: BroadcastChannel | null = null

function getBroadcastChannel(): BroadcastChannel | null {
  if (typeof window === 'undefined' || typeof BroadcastChannel === 'undefined') {
    return null
  }
  if (!broadcastChannel) {
    broadcastChannel = new BroadcastChannel(BROADCAST_CHANNEL_NAME)
  }
  return broadcastChannel
}

export function resetLiveSettingSyncForTest(): void {
  try {
    broadcastChannel?.close()
  } catch {
    // ignore
  }
  broadcastChannel = null
}

export function parseSettingValue(raw: unknown): boolean | null {
  if (typeof raw === 'boolean') return raw
  if (raw && typeof raw === 'object' && 'enabled' in raw) {
    return Boolean((raw as { enabled: unknown }).enabled)
  }
  if (raw === 'true' || raw === '1') return true
  if (raw === 'false' || raw === '0') return false
  return null
}

export function parseLiveProxyUrlValue(raw: unknown): string | null {
  if (typeof raw === 'string') return raw.trim()
  if (raw && typeof raw === 'object' && 'url' in raw && typeof (raw as { url: unknown }).url === 'string') {
    return (raw as { url: string }).url.trim()
  }
  return null
}

export function parseGlobalLiveSubscriptionsValue(
  raw: unknown,
): GlobalLiveSubscriptionItem[] | null {
  const list = Array.isArray(raw)
    ? raw
    : raw && typeof raw === 'object' && Array.isArray((raw as { subscriptions?: unknown }).subscriptions)
      ? (raw as { subscriptions: unknown[] }).subscriptions
      : null

  if (!list) return null

  const normalized: GlobalLiveSubscriptionItem[] = []
  for (const item of list) {
    if (!item || typeof item !== 'object') continue
    const record = item as Record<string, unknown>
    const url = typeof record.url === 'string' ? record.url.trim() : ''
    if (!url) continue
    const id =
      typeof record.id === 'string' && record.id.trim()
        ? record.id.trim()
        : `global_live_${normalized.length}`
    const name =
      typeof record.name === 'string' && record.name.trim() ? record.name.trim() : '直播源'
    const isEnabled = typeof record.isEnabled === 'boolean' ? record.isEnabled : true
    normalized.push({ id, name, url, isEnabled })
  }
  return normalized
}

/**
 * Fetch the global live stream setting from Supabase site_settings table.
 */
export async function fetchRemoteLiveStreamSetting(signal?: AbortSignal): Promise<boolean | null> {
  if (!syncClient) return null

  try {
    let rpcQuery = syncClient.rpc('get_site_setting', { p_key: 'is_live_enabled' })
    if (signal) {
      rpcQuery = rpcQuery.abortSignal(signal)
    }
    const { data, error } = await rpcQuery

    if (error) {
      // If RPC is missing or fails, fall back to table query
      let tableQuery = syncClient.from('site_settings').select('value').eq('key', 'is_live_enabled')
      if (signal) {
        tableQuery = tableQuery.abortSignal(signal)
      }
      const { data: tableData, error: tableError } = await tableQuery.maybeSingle()

      if (tableError || !tableData) return null
      const parsed = parseSettingValue(tableData.value)
      if (parsed !== null) {
        useSettingStore.getState().setSystemSettings({ isLiveStreamEnabled: parsed })
      }
      return parsed
    }

    const parsed = parseSettingValue(data)
    if (parsed !== null) {
      useSettingStore.getState().setSystemSettings({ isLiveStreamEnabled: parsed })
    }
    return parsed
  } catch {
    return null
  }
}

/**
 * Set the global live stream setting (admin only; publish locally after remote persistence succeeds).
 */
export async function setGlobalLiveStreamEnabled(enabled: boolean): Promise<void> {
  const { account, session } = useAuthStore.getState()
  if (account?.role !== 'admin' || !account.enabled) {
    throw new Error('仅管理员可以修改全站电视直播状态')
  }
  if (syncClient && !session?.access_token) {
    throw new Error('登录已过期，请重新登录后再试')
  }
  // Persist remotely before publishing the change to this device.
  if (syncClient) {
    const { account, session } = useAuthStore.getState()
    if (account?.role === 'admin' && session?.access_token) {
      const { error } = await syncClient
        .rpc('set_site_setting', {
          p_key: 'is_live_enabled',
          p_value: enabled,
        })
        .setHeader('Authorization', `Bearer ${session.access_token}`)

      if (error) {
        // Fallback to table upsert if RPC fails
        const { error: upsertError } = await syncClient
          .from('site_settings')
          .upsert({
            key: 'is_live_enabled',
            value: enabled,
            updated_at: new Date().toISOString(),
          })
          .setHeader('Authorization', `Bearer ${session.access_token}`)

        if (upsertError) {
          throw new Error(upsertError.message || error.message || '同步全局配置至数据库失败')
        }
      }
    }
  }
  // Update local Zustand state after successful persistence.
  useSettingStore.getState().setSystemSettings({ isLiveStreamEnabled: enabled })

  // Broadcast the committed value to other tabs on the same device.
  try {
    const channel = getBroadcastChannel()
    channel?.postMessage({
      type: 'LIVE_SETTING_CHANGED',
      enabled,
    } satisfies LiveSettingMessage)
  } catch {
    // Ignore BroadcastChannel errors in unsupported environments
  }
}

/**
 * Fetch the global live proxy pool URL from Supabase site_settings table.
 */
export async function fetchRemoteLiveProxyUrl(signal?: AbortSignal): Promise<string | null> {
  if (!syncClient) return null

  try {
    let rpcQuery = syncClient.rpc('get_site_setting', { p_key: LIVE_PROXY_URL_SETTING_KEY })
    if (signal) {
      rpcQuery = rpcQuery.abortSignal(signal)
    }
    const { data, error } = await rpcQuery

    if (error) {
      let tableQuery = syncClient
        .from('site_settings')
        .select('value')
        .eq('key', LIVE_PROXY_URL_SETTING_KEY)
      if (signal) {
        tableQuery = tableQuery.abortSignal(signal)
      }
      const { data: tableData, error: tableError } = await tableQuery.maybeSingle()

      if (tableError || !tableData) return null
      const parsed = parseLiveProxyUrlValue(tableData.value)
      if (parsed !== null) {
        useSettingStore.getState().setGlobalLiveProxyUrl(parsed)
      }
      return parsed
    }

    const parsed = parseLiveProxyUrlValue(data)
    if (parsed !== null) {
      useSettingStore.getState().setGlobalLiveProxyUrl(parsed)
    }
    return parsed
  } catch {
    return null
  }
}

/**
 * Set the global live proxy pool URL (admin only; syncs to all visitors via site_settings).
 */
export async function setGlobalLiveProxyUrl(url: string): Promise<void> {
  const { account, session } = useAuthStore.getState()
  if (account?.role !== 'admin' || !account.enabled) {
    throw new Error('仅管理员可以修改全站电视直播代理池')
  }
  if (syncClient && !session?.access_token) {
    throw new Error('登录已过期，请重新登录后再试')
  }

  const normalized = url.trim()

  if (syncClient && session?.access_token) {
    const { error } = await syncClient
      .rpc('set_site_setting', {
        p_key: LIVE_PROXY_URL_SETTING_KEY,
        p_value: normalized,
      })
      .setHeader('Authorization', `Bearer ${session.access_token}`)

    if (error) {
      const { error: upsertError } = await syncClient
        .from('site_settings')
        .upsert({
          key: LIVE_PROXY_URL_SETTING_KEY,
          value: normalized,
          updated_at: new Date().toISOString(),
        })
        .setHeader('Authorization', `Bearer ${session.access_token}`)

      if (upsertError) {
        throw new Error(upsertError.message || error.message || '同步全站直播代理池至数据库失败')
      }
    }
  }

  const settingStore = useSettingStore.getState()
  settingStore.setGlobalLiveProxyUrl(normalized)
  // Clear admin's local override so this browser also tracks the global value cleanly
  settingStore.setNetworkSettings({ liveProxyUrl: '' })

  try {
    const channel = getBroadcastChannel()
    channel?.postMessage({
      type: 'LIVE_PROXY_URL_CHANGED',
      url: normalized,
    } satisfies LiveSettingMessage)
  } catch {
    // Ignore BroadcastChannel errors in unsupported environments
  }
}

/**
 * Fetch the global live M3U subscriptions list from Supabase site_settings table.
 */
export async function fetchRemoteLiveSubscriptions(
  signal?: AbortSignal,
): Promise<GlobalLiveSubscriptionItem[] | null> {
  if (!syncClient) return null

  try {
    let rpcQuery = syncClient.rpc('get_site_setting', { p_key: LIVE_SUBSCRIPTIONS_SETTING_KEY })
    if (signal) {
      rpcQuery = rpcQuery.abortSignal(signal)
    }
    const { data, error } = await rpcQuery

    if (error) {
      let tableQuery = syncClient
        .from('site_settings')
        .select('value')
        .eq('key', LIVE_SUBSCRIPTIONS_SETTING_KEY)
      if (signal) {
        tableQuery = tableQuery.abortSignal(signal)
      }
      const { data: tableData, error: tableError } = await tableQuery.maybeSingle()

      if (tableError || !tableData) return null
      const parsed = parseGlobalLiveSubscriptionsValue(tableData.value)
      if (parsed !== null) {
        useLiveStore.getState().applyGlobalSubscriptions(parsed)
      }
      return parsed
    }

    const parsed = parseGlobalLiveSubscriptionsValue(data)
    if (parsed !== null) {
      useLiveStore.getState().applyGlobalSubscriptions(parsed)
    }
    return parsed
  } catch {
    return null
  }
}

/**
 * Save the global live M3U subscriptions list (admin only; syncs metadata to all visitors via site_settings).
 */
export async function setGlobalLiveSubscriptions(subscriptions: LiveSubscription[]): Promise<void> {
  const { account, session } = useAuthStore.getState()
  if (account?.role !== 'admin' || !account.enabled) {
    throw new Error('仅管理员可以同步全站电视直播源')
  }
  if (syncClient && !session?.access_token) {
    throw new Error('登录已过期，请重新登录后再试')
  }

  const payload: GlobalLiveSubscriptionItem[] = subscriptions
    .filter(sub => typeof sub.url === 'string' && sub.url.trim().length > 0)
    .map(sub => ({
      id: sub.id,
      name: sub.name.trim() || '直播源',
      url: sub.url.trim(),
      isEnabled: Boolean(sub.isEnabled),
    }))

  if (syncClient && session?.access_token) {
    const { error } = await syncClient
      .rpc('set_site_setting', {
        p_key: LIVE_SUBSCRIPTIONS_SETTING_KEY,
        p_value: payload,
      })
      .setHeader('Authorization', `Bearer ${session.access_token}`)

    if (error) {
      const { error: upsertError } = await syncClient
        .from('site_settings')
        .upsert({
          key: LIVE_SUBSCRIPTIONS_SETTING_KEY,
          value: payload,
          updated_at: new Date().toISOString(),
        })
        .setHeader('Authorization', `Bearer ${session.access_token}`)

      if (upsertError) {
        throw new Error(upsertError.message || error.message || '同步全站直播源至数据库失败')
      }
    }
  }

  useLiveStore.getState().applyGlobalSubscriptions(payload)

  try {
    const channel = getBroadcastChannel()
    channel?.postMessage({
      type: 'LIVE_SUBSCRIPTIONS_CHANGED',
      subscriptions: payload,
    } satisfies LiveSettingMessage)
  } catch {
    // Ignore BroadcastChannel errors in unsupported environments
  }
}

/**
 * Initialize listeners for live stream status, proxy pool & subscriptions synchronization.
 */
export function initLiveSettingSync(): () => void {
  const channel = getBroadcastChannel()
  const handleMessage = (event: MessageEvent<LiveSettingMessage>) => {
    if (event.data?.type === 'LIVE_SETTING_CHANGED' && typeof event.data.enabled === 'boolean') {
      useSettingStore.getState().setSystemSettings({ isLiveStreamEnabled: event.data.enabled })
    } else if (
      event.data?.type === 'LIVE_PROXY_URL_CHANGED' &&
      typeof event.data.url === 'string'
    ) {
      useSettingStore.getState().setGlobalLiveProxyUrl(event.data.url)
    } else if (
      event.data?.type === 'LIVE_SUBSCRIPTIONS_CHANGED' &&
      Array.isArray(event.data.subscriptions)
    ) {
      const parsed = parseGlobalLiveSubscriptionsValue(event.data.subscriptions)
      if (parsed !== null) {
        useLiveStore.getState().applyGlobalSubscriptions(parsed)
      }
    }
  }

  channel?.addEventListener('message', handleMessage)

  // Initial fetch from Supabase
  void fetchRemoteLiveStreamSetting()
  void fetchRemoteLiveProxyUrl()
  void fetchRemoteLiveSubscriptions()

  // Realtime subscription if available
  const client = syncClient
  let realtimeChannel: ReturnType<NonNullable<typeof syncClient>['channel']> | null = null
  if (client) {
    realtimeChannel = client
      .channel('site_settings_live')
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'site_settings',
          filter: 'key=eq.is_live_enabled',
        },
        payload => {
          const raw = (payload.new as { value?: unknown })?.value
          const parsed = parseSettingValue(raw)
          if (parsed !== null) {
            useSettingStore.getState().setSystemSettings({ isLiveStreamEnabled: parsed })
          }
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'site_settings',
          filter: `key=eq.${LIVE_PROXY_URL_SETTING_KEY}`,
        },
        payload => {
          if (payload.eventType === 'DELETE') {
            useSettingStore.getState().setGlobalLiveProxyUrl('')
            return
          }
          const raw = (payload.new as { value?: unknown })?.value
          const parsed = parseLiveProxyUrlValue(raw)
          if (parsed !== null) {
            useSettingStore.getState().setGlobalLiveProxyUrl(parsed)
          }
        },
      )
      .on(
        'postgres_changes',
        {
          event: '*',
          schema: 'public',
          table: 'site_settings',
          filter: `key=eq.${LIVE_SUBSCRIPTIONS_SETTING_KEY}`,
        },
        payload => {
          if (payload.eventType === 'DELETE') {
            return
          }
          const raw = (payload.new as { value?: unknown })?.value
          const parsed = parseGlobalLiveSubscriptionsValue(raw)
          if (parsed !== null) {
            useLiveStore.getState().applyGlobalSubscriptions(parsed)
          }
        },
      )
      .subscribe()
  }

  return () => {
    channel?.removeEventListener('message', handleMessage)
    if (realtimeChannel && client) {
      void client.removeChannel(realtimeChannel)
    }
  }
}
