import { useState } from 'react'
import { toast } from 'sonner'
import { Button } from '@/shared/components/ui/button'
import { Input } from '@/shared/components/ui/input'
import { Switch } from '@/shared/components/ui/switch'
import { CloudLightning, Globe, Layers, Link, Loader2, RefreshCw, Timer, Tv } from 'lucide-react'
import { useAuthStore } from '@/shared/store/authStore'
import { useSettingStore } from '@/shared/store/settingStore'
import { getPublicEnv } from '@/shared/config/runtimeEnv'
import { setGlobalLiveProxyUrl } from '@/features/live/services/liveSettingService'
import { SettingsItem, SettingsSection } from '../common'

export default function NetworkSettings() {
  const { network, globalLiveProxyUrl, setNetworkSettings } = useSettingStore()
  const isAdmin = useAuthStore(state => state.account?.role === 'admin' && state.account?.enabled)
  const [syncingLiveProxy, setSyncingLiveProxy] = useState(false)

  const envLiveProxy = getPublicEnv('XKA_LIVE_PROXY_URL')?.trim() || ''
  const localLiveProxy = (network.liveProxyUrl || '').trim()
  const effectivePlaceholder =
    globalLiveProxyUrl || envLiveProxy || 'https://worker1.workers.dev, https://worker2.workers.dev'

  const handleSyncLiveProxyGlobal = async (nextUrl: string) => {
    setSyncingLiveProxy(true)
    try {
      await setGlobalLiveProxyUrl(nextUrl)
      toast.success(nextUrl.trim() ? '已将直播代理池同步至全站' : '已清空全站直播代理池配置')
    } catch (error) {
      toast.error(error instanceof Error ? error.message : '同步全站直播代理池失败')
    } finally {
      setSyncingLiveProxy(false)
    }
  }

  return (
    <SettingsSection
      title="网络设置"
      description="配置全局请求超时、重试、并发与代理策略。"
      icon={<CloudLightning className="size-4" />}
      tone="sky"
    >
      <SettingsItem
        title="启用请求代理"
        description="关闭后视频源搜索、详情与测速将直接请求源站。"
        controlClassName="self-end mt-1"
        control={
          <Switch
            checked={network.isProxyEnabled}
            onCheckedChange={checked => setNetworkSettings({ isProxyEnabled: checked })}
          />
        }
      />
      <SettingsItem
        title="影视源代理地址"
        description="供影视搜索与详情元数据使用，支持 /proxy?url=、完整地址，或使用 {url} 占位符。"
        control={
          <div className="relative w-full sm:w-[340px]">
            <Link className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
            <Input
              type="text"
              id="proxyUrl"
              className="pl-9"
              value={network.proxyUrl}
              placeholder="/proxy?url="
              onChange={e => setNetworkSettings({ proxyUrl: e.target.value })}
            />
          </div>
        }
      />
      <SettingsItem
        title="电视直播专属代理池 (IPTV)"
        description="专供电视直播流与 TS 视频切片分流。支持配置多个代理地址（逗号或换行分隔），自动多节点轮询；留空则使用全站默认或回退至影视源代理。"
        control={
          <div className="w-full space-y-2 sm:w-[340px]">
            <div className="relative">
              <Tv className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
              <Input
                type="text"
                id="liveProxyUrl"
                className="pl-9"
                value={network.liveProxyUrl || ''}
                placeholder={effectivePlaceholder}
                onChange={e => setNetworkSettings({ liveProxyUrl: e.target.value })}
              />
            </div>

            {!isAdmin && globalLiveProxyUrl && !localLiveProxy && (
              <p className="text-muted-foreground truncate text-xs" title={globalLiveProxyUrl}>
                当前使用全站代理：{globalLiveProxyUrl}
              </p>
            )}

            {isAdmin && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <span
                  className="text-muted-foreground min-w-0 flex-1 truncate"
                  title={globalLiveProxyUrl || '未配置（沿用环境变量）'}
                >
                  全站生效：{globalLiveProxyUrl || '未配置（沿用环境变量）'}
                </span>
                <div className="flex shrink-0 items-center gap-1.5">
                  {globalLiveProxyUrl && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-2 text-xs"
                      disabled={syncingLiveProxy}
                      onClick={() => void handleSyncLiveProxyGlobal('')}
                    >
                      清空全站
                    </Button>
                  )}
                  <Button
                    type="button"
                    size="sm"
                    variant="secondary"
                    className="h-7 gap-1 px-2.5 text-xs"
                    disabled={
                      syncingLiveProxy ||
                      !localLiveProxy ||
                      localLiveProxy === globalLiveProxyUrl
                    }
                    onClick={() => void handleSyncLiveProxyGlobal(localLiveProxy)}
                  >
                    {syncingLiveProxy ? (
                      <Loader2 className="size-3.5 animate-spin" />
                    ) : (
                      <Globe className="size-3.5" />
                    )}
                    同步至全站
                  </Button>
                </div>
              </div>
            )}
          </div>
        }
      />
      <SettingsItem
        title="默认超时时间（ms）"
        description="未单独配置超时的视频源将使用此值。"
        control={
          <div className="relative w-full sm:w-48">
            <Timer className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
            <Input
              type="number"
              id="timeout"
              min={300}
              step={100}
              className="pl-9"
              value={network.defaultTimeout}
              onChange={e =>
                setNetworkSettings({ defaultTimeout: Number.parseInt(e.target.value, 10) || 0 })
              }
            />
          </div>
        }
      />
      <SettingsItem
        title="默认重试次数"
        description="请求失败后自动重试的最大次数。"
        control={
          <div className="relative w-full sm:w-48">
            <RefreshCw className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
            <Input
              type="number"
              id="retry"
              min={0}
              max={10}
              className="pl-9"
              value={network.defaultRetry}
              onChange={e =>
                setNetworkSettings({ defaultRetry: Number.parseInt(e.target.value, 10) || 0 })
              }
            />
          </div>
        }
      />
      <SettingsItem
        title="并发请求限制"
        description="同时发出的最大搜索请求数，影响多源搜索速度。"
        control={
          <div className="relative w-full sm:w-48">
            <Layers className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2" />
            <Input
              type="number"
              id="concurrency"
              min={1}
              max={10}
              className="pl-9"
              value={network.concurrencyLimit}
              onChange={e =>
                setNetworkSettings({ concurrencyLimit: Number.parseInt(e.target.value, 10) || 3 })
              }
            />
          </div>
        }
      />
    </SettingsSection>
  )
}
