import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { getLiveProxyUrl, useSettingStore } from '@/shared/store/settingStore'
import { useAuthStore } from '@/shared/store/authStore'
import { useLiveStore } from '@/shared/store/liveStore'
import {
  parseSettingValue,
  parseLiveProxyUrlValue,
  parseGlobalLiveSubscriptionsValue,
  fetchRemoteLiveStreamSetting,
  fetchRemoteLiveProxyUrl,
  fetchRemoteLiveSubscriptions,
  setGlobalLiveStreamEnabled,
  setGlobalLiveProxyUrl,
  setGlobalLiveSubscriptions,
  initLiveSettingSync,
  resetLiveSettingSyncForTest,
} from './liveSettingService'
import * as syncClientModule from '@/shared/sync/client'

describe('liveSettingService', () => {
  const originalSystemSettings = useSettingStore.getState().system
  const originalNetworkSettings = useSettingStore.getState().network

  beforeEach(() => {
    useSettingStore.setState({
      system: {
        ...originalSystemSettings,
        isLiveStreamEnabled: true,
      },
      network: {
        ...originalNetworkSettings,
        liveProxyUrl: '',
      },
      globalLiveProxyUrl: '',
    })
    useAuthStore.setState({
      account: null,
      session: null,
      initialized: true,
      error: null,
    })
  })

  afterEach(() => {
    resetLiveSettingSyncForTest()
    useSettingStore.setState({
      system: originalSystemSettings,
      network: originalNetworkSettings,
      globalLiveProxyUrl: '',
    })
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  })

  describe('parseSettingValue', () => {
    it('正确解析布尔值和不同格式的对象', () => {
      expect(parseSettingValue(true)).toBe(true)
      expect(parseSettingValue(false)).toBe(false)
      expect(parseSettingValue({ enabled: true })).toBe(true)
      expect(parseSettingValue({ enabled: false })).toBe(false)
      expect(parseSettingValue('true')).toBe(true)
      expect(parseSettingValue('false')).toBe(false)
      expect(parseSettingValue('1')).toBe(true)
      expect(parseSettingValue('0')).toBe(false)
      expect(parseSettingValue(null)).toBeNull()
      expect(parseSettingValue(undefined)).toBeNull()
      expect(parseSettingValue('invalid')).toBeNull()
    })
  })

  describe('fetchRemoteLiveStreamSetting', () => {
    it('当 syncClient 为空时直接返回 null 且不修改 store', async () => {
      vi.spyOn(syncClientModule, 'syncClient', 'get').mockReturnValue(null)

      const result = await fetchRemoteLiveStreamSetting()
      expect(result).toBeNull()
      expect(useSettingStore.getState().system.isLiveStreamEnabled).toBe(true)
    })

    it('当 RPC 调用成功且返回 false 时，更新 store 并返回 false', async () => {
      const mockRpc = vi.fn().mockResolvedValue({ data: false, error: null })
      vi.spyOn(syncClientModule, 'syncClient', 'get').mockReturnValue({
        rpc: mockRpc,
      } as unknown as typeof syncClientModule.syncClient)

      const result = await fetchRemoteLiveStreamSetting()
      expect(result).toBe(false)
      expect(useSettingStore.getState().system.isLiveStreamEnabled).toBe(false)
      expect(mockRpc).toHaveBeenCalledWith('get_site_setting', { p_key: 'is_live_enabled' })
    })

    it('当 RPC 报错时，回退到普通表查询', async () => {
      const mockRpc = vi.fn().mockResolvedValue({ data: null, error: { message: 'no rpc' } })
      const mockMaybeSingle = vi.fn().mockResolvedValue({
        data: { value: false },
        error: null,
      })
      const mockEq = vi.fn().mockReturnValue({
        maybeSingle: mockMaybeSingle,
      })
      const mockSelect = vi.fn().mockReturnValue({ eq: mockEq })
      const mockFrom = vi.fn().mockReturnValue({ select: mockSelect })

      vi.spyOn(syncClientModule, 'syncClient', 'get').mockReturnValue({
        rpc: mockRpc,
        from: mockFrom,
      } as unknown as typeof syncClientModule.syncClient)

      const result = await fetchRemoteLiveStreamSetting()
      expect(result).toBe(false)
      expect(useSettingStore.getState().system.isLiveStreamEnabled).toBe(false)
    })

    it('当远程数据库无记录 (返回 null) 时，保留当前客户端环境配置不被覆盖', async () => {
      useSettingStore.setState({
        system: {
          ...originalSystemSettings,
          isLiveStreamEnabled: false,
        },
      })
      const mockRpc = vi.fn().mockResolvedValue({ data: null, error: null })
      vi.spyOn(syncClientModule, 'syncClient', 'get').mockReturnValue({
        rpc: mockRpc,
      } as unknown as typeof syncClientModule.syncClient)

      const result = await fetchRemoteLiveStreamSetting()
      expect(result).toBeNull()
      // 保持环境配置赋予的 false，不被意外覆盖
      expect(useSettingStore.getState().system.isLiveStreamEnabled).toBe(false)
    })
  })

  describe('setGlobalLiveStreamEnabled', () => {
    it('rejects non-admin callers before changing local state', async () => {
      await expect(setGlobalLiveStreamEnabled(false)).rejects.toThrow()
      expect(useSettingStore.getState().system.isLiveStreamEnabled).toBe(true)
    })
    it('keeps local state unchanged when both remote writes fail', async () => {
      useAuthStore.setState({
        account: { role: 'admin', enabled: true } as NonNullable<
          ReturnType<typeof useAuthStore.getState>['account']
        >,
        session: { access_token: 'token' } as NonNullable<
          ReturnType<typeof useAuthStore.getState>['session']
        >,
      })
      const query = { setHeader: vi.fn().mockResolvedValue({ error: { message: 'offline' } }) }
      vi.spyOn(syncClientModule, 'syncClient', 'get').mockReturnValue({
        rpc: () => query,
        from: () => ({ upsert: () => query }),
      } as unknown as typeof syncClientModule.syncClient)
      await expect(setGlobalLiveStreamEnabled(false)).rejects.toThrow('offline')
      expect(useSettingStore.getState().system.isLiveStreamEnabled).toBe(true)
    })
    it('本地与跨标签页同步：更新 local settingStore 并广播消息', async () => {
      useAuthStore.setState({
        account: { role: 'admin', enabled: true } as NonNullable<
          ReturnType<typeof useAuthStore.getState>['account']
        >,
      })
      vi.spyOn(syncClientModule, 'syncClient', 'get').mockReturnValue(null)
      const postMessageSpy = vi.fn()
      class MockBroadcastChannel {
        postMessage = postMessageSpy
        addEventListener = vi.fn()
        removeEventListener = vi.fn()
        close = vi.fn()
      }
      vi.stubGlobal('BroadcastChannel', MockBroadcastChannel)
      resetLiveSettingSyncForTest()

      await setGlobalLiveStreamEnabled(false)

      expect(useSettingStore.getState().system.isLiveStreamEnabled).toBe(false)
      expect(postMessageSpy).toHaveBeenCalledWith({
        type: 'LIVE_SETTING_CHANGED',
        enabled: false,
      })
    })

    it('当管理员登录并配置了 syncClient 时，同步持久化到数据库', async () => {
      const mockSetHeader = vi.fn().mockResolvedValue({ error: null })
      const mockRpc = vi.fn().mockReturnValue({
        setHeader: mockSetHeader,
      })
      vi.spyOn(syncClientModule, 'syncClient', 'get').mockReturnValue({
        rpc: mockRpc,
      } as unknown as typeof syncClientModule.syncClient)

      useAuthStore.setState({
        account: {
          id: 'admin-id',
          username: 'admin',
          role: 'admin',
          enabled: true,
          allow_nsfw: true,
          devices: [],
          created_at: new Date().toISOString(),
        },
        session: {
          access_token: 'fake-admin-token',
        } as unknown as ReturnType<typeof useAuthStore.getState>['session'],
      })

      await setGlobalLiveStreamEnabled(false)

      expect(useSettingStore.getState().system.isLiveStreamEnabled).toBe(false)
      expect(mockRpc).toHaveBeenCalledWith('set_site_setting', {
        p_key: 'is_live_enabled',
        p_value: false,
      })
      expect(mockSetHeader).toHaveBeenCalledWith('Authorization', 'Bearer fake-admin-token')
    })
  })

  describe('initLiveSettingSync', () => {
    it('监听 BroadcastChannel 消息并更新本地状态', () => {
      let messageHandler: ((event: MessageEvent) => void) | null = null
      class MockBroadcastChannel {
        postMessage = vi.fn()
        addEventListener = vi.fn((event, handler) => {
          if (event === 'message') messageHandler = handler
        })
        removeEventListener = vi.fn()
        close = vi.fn()
      }
      vi.stubGlobal('BroadcastChannel', MockBroadcastChannel)
      resetLiveSettingSyncForTest()

      const cleanup = initLiveSettingSync()

      expect(useSettingStore.getState().system.isLiveStreamEnabled).toBe(true)

      // Simulate incoming message from another tab
      if (messageHandler) {
        ;(messageHandler as (event: MessageEvent) => void)({
          data: { type: 'LIVE_SETTING_CHANGED', enabled: false },
        } as MessageEvent)
      }

      expect(useSettingStore.getState().system.isLiveStreamEnabled).toBe(false)

      if (messageHandler) {
        ;(messageHandler as (event: MessageEvent) => void)({
          data: { type: 'LIVE_PROXY_URL_CHANGED', url: 'https://live.example.com/?url=' },
        } as MessageEvent)
      }

      expect(useSettingStore.getState().globalLiveProxyUrl).toBe('https://live.example.com/?url=')

      cleanup()
    })
  })

  describe('live proxy pool global sync', () => {
    it('parseLiveProxyUrlValue handles string, object, and null values', () => {
      expect(parseLiveProxyUrlValue('  https://live.example.com/?url=  ')).toBe(
        'https://live.example.com/?url=',
      )
      expect(parseLiveProxyUrlValue('')).toBe('')
      expect(parseLiveProxyUrlValue({ url: 'https://a.test/?url=' })).toBe('https://a.test/?url=')
      expect(parseLiveProxyUrlValue(null)).toBeNull()
      expect(parseLiveProxyUrlValue(123)).toBeNull()
    })

    it('fetchRemoteLiveProxyUrl updates globalLiveProxyUrl from site_settings', async () => {
      const mockRpc = vi.fn().mockResolvedValue({
        data: 'https://live.ixgen.dpdns.org/?url=',
        error: null,
      })
      vi.spyOn(syncClientModule, 'syncClient', 'get').mockReturnValue({
        rpc: mockRpc,
      } as unknown as typeof syncClientModule.syncClient)

      const result = await fetchRemoteLiveProxyUrl()
      expect(result).toBe('https://live.ixgen.dpdns.org/?url=')
      expect(useSettingStore.getState().globalLiveProxyUrl).toBe('https://live.ixgen.dpdns.org/?url=')
      expect(mockRpc).toHaveBeenCalledWith('get_site_setting', { p_key: 'live_proxy_url' })
    })

    it('setGlobalLiveProxyUrl rejects non-admin users', async () => {
      await expect(setGlobalLiveProxyUrl('https://live.example.com/?url=')).rejects.toThrow(
        '仅管理员可以修改全站电视直播代理池',
      )
    })

    it('setGlobalLiveProxyUrl persists via RPC and clears local override for admin', async () => {
      useSettingStore.setState({
        network: {
          ...originalNetworkSettings,
          liveProxyUrl: 'https://live.ixgen.dpdns.org/?url=',
        },
      })
      useAuthStore.setState({
        account: {
          id: 'admin-1',
          username: 'admin',
          role: 'admin',
          enabled: true,
          allow_nsfw: true,
          created_at: '2026-01-01T00:00:00Z',
          devices: [],
        },
        session: {
          access_token: 'admin-token',
        } as never,
        initialized: true,
        error: null,
      })

      const mockSetHeader = vi.fn().mockResolvedValue({ error: null })
      const mockRpc = vi.fn().mockReturnValue({ setHeader: mockSetHeader })
      vi.spyOn(syncClientModule, 'syncClient', 'get').mockReturnValue({
        rpc: mockRpc,
      } as unknown as typeof syncClientModule.syncClient)

      await setGlobalLiveProxyUrl('  https://live.ixgen.dpdns.org/?url=  ')

      expect(mockRpc).toHaveBeenCalledWith('set_site_setting', {
        p_key: 'live_proxy_url',
        p_value: 'https://live.ixgen.dpdns.org/?url=',
      })
      expect(mockSetHeader).toHaveBeenCalledWith('Authorization', 'Bearer admin-token')
      expect(useSettingStore.getState().globalLiveProxyUrl).toBe('https://live.ixgen.dpdns.org/?url=')
      expect(useSettingStore.getState().network.liveProxyUrl).toBe('')
    })

    it('getLiveProxyUrl prioritizes custom local override, then global admin setting over stale env default', () => {
      vi.stubGlobal('__XKA_RUNTIME_CONFIG__', {
        XKA_LIVE_PROXY_URL: 'https://old-env-worker.workers.dev/?url=',
      })

      // 1. Returning user whose local value still matches old env default gets admin's global override
      useSettingStore.setState({
        network: {
          ...originalNetworkSettings,
          liveProxyUrl: 'https://old-env-worker.workers.dev/?url=',
        },
        globalLiveProxyUrl: 'https://live.ixgen.dpdns.org/?url=',
      })
      expect(getLiveProxyUrl()).toBe('https://live.ixgen.dpdns.org/?url=')

      // 2. Incognito visitor with empty local value gets admin's global override
      useSettingStore.setState({
        network: { ...originalNetworkSettings, liveProxyUrl: '' },
        globalLiveProxyUrl: 'https://live.ixgen.dpdns.org/?url=',
      })
      expect(getLiveProxyUrl()).toBe('https://live.ixgen.dpdns.org/?url=')

      // 3. Explicit custom local override still wins
      useSettingStore.setState({
        network: { ...originalNetworkSettings, liveProxyUrl: 'https://custom-local.test/?url=' },
        globalLiveProxyUrl: 'https://live.ixgen.dpdns.org/?url=',
      })
      expect(getLiveProxyUrl()).toBe('https://custom-local.test/?url=')
    })
  })

  describe('live subscriptions global sync', () => {
    it('parseGlobalLiveSubscriptionsValue validates and normalizes items', () => {
      expect(
        parseGlobalLiveSubscriptionsValue([
          { id: 'sub_1', name: '中文台', url: 'https://iptv-org.github.io/iptv/languages/zho.m3u', isEnabled: true },
          { id: 'bad', name: 'Empty', url: '   ', isEnabled: true },
        ]),
      ).toEqual([
        { id: 'sub_1', name: '中文台', url: 'https://iptv-org.github.io/iptv/languages/zho.m3u', isEnabled: true },
      ])
      expect(parseGlobalLiveSubscriptionsValue(null)).toBeNull()
      expect(parseGlobalLiveSubscriptionsValue([])).toEqual([])
    })

    it('fetchRemoteLiveSubscriptions applies global list while preserving cached channels for unchanged URLs', async () => {
      useLiveStore.setState({
        subscriptions: [
          {
            id: 'sub_1',
            name: '旧名称',
            url: 'https://example.com/a.m3u',
            isEnabled: true,
            channels: [{ id: 'sub_1_c1', name: 'CCTV-1', group: '央视', url: 'https://stream.test/1.m3u8' }],
            channelCount: 1,
            updatedAt: '2026-12-01T00:00:00Z',
          },
        ],
        cachedChannels: [],
        activeChannel: null,
      })

      const mockRpc = vi.fn().mockResolvedValue({
        data: [
          { id: 'sub_1', name: '新名称', url: 'https://example.com/a.m3u', isEnabled: true },
          { id: 'sub_2', name: '港台源', url: 'https://example.com/b.m3u', isEnabled: true },
        ],
        error: null,
      })
      vi.spyOn(syncClientModule, 'syncClient', 'get').mockReturnValue({
        rpc: mockRpc,
      } as unknown as typeof syncClientModule.syncClient)

      const result = await fetchRemoteLiveSubscriptions()
      expect(result).toHaveLength(2)

      const subs = useLiveStore.getState().subscriptions
      expect(subs[0]).toMatchObject({
        id: 'sub_1',
        name: '新名称',
        channelCount: 1,
      })
      expect(subs[0].channels).toHaveLength(1)
      expect(subs[1]).toMatchObject({
        id: 'sub_2',
        name: '港台源',
        channelCount: 0,
        channels: [],
      })
    })

    it('setGlobalLiveSubscriptions rejects non-admin users and persists stripped metadata for admin', async () => {
      await expect(setGlobalLiveSubscriptions([])).rejects.toThrow('仅管理员可以同步全站电视直播源')

      useAuthStore.setState({
        account: {
          id: 'admin-1',
          username: 'admin',
          role: 'admin',
          enabled: true,
          allow_nsfw: true,
          created_at: '2026-01-01T00:00:00Z',
          devices: [],
        },
        session: { access_token: 'admin-token' } as never,
        initialized: true,
        error: null,
      })

      const mockSetHeader = vi.fn().mockResolvedValue({ error: null })
      const mockRpc = vi.fn().mockReturnValue({ setHeader: mockSetHeader })
      vi.spyOn(syncClientModule, 'syncClient', 'get').mockReturnValue({
        rpc: mockRpc,
      } as unknown as typeof syncClientModule.syncClient)

      await setGlobalLiveSubscriptions([
        {
          id: 'sub_1',
          name: 'iptv-org',
          url: 'https://iptv-org.github.io/iptv/languages/zho.m3u',
          isEnabled: true,
          channels: [{ id: 'c1', name: 'CCTV-1', group: 'News', url: 'https://stream.test/1.m3u8' }],
          channelCount: 1,
        },
      ])

      expect(mockRpc).toHaveBeenCalledWith('set_site_setting', {
        p_key: 'live_subscriptions',
        p_value: [
          {
            id: 'sub_1',
            name: 'iptv-org',
            url: 'https://iptv-org.github.io/iptv/languages/zho.m3u',
            isEnabled: true,
          },
        ],
      })
    })
  })
})
