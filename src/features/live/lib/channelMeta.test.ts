import { describe, expect, it } from 'vitest'
import { normalizeChannelGroup, parseChannelMeta } from './channelMeta'

describe('channelMeta', () => {
  it('extracts resolution and bracket flags from noisy iptv-org channel names', () => {
    const meta = parseChannelMeta({
      name: 'RTHK TV 31 (1080p) [Geo-blocked]',
      group: 'Undefined',
    })

    expect(meta).toEqual({
      displayName: 'RTHK TV 31',
      resolution: '1080p',
      isGeoBlocked: true,
      isNot247: false,
      normalizedGroup: '未分类',
      monogram: 'RT',
    })
  })

  it('handles Not 24/7 flag, semicolon groups, and Chinese titles', () => {
    const meta = parseChannelMeta({
      name: '凤凰中文台 (720p) [Not 24/7]',
      group: 'Kids;Lifestyle',
    })

    expect(meta).toEqual({
      displayName: '凤凰中文台',
      resolution: '720p',
      isGeoBlocked: false,
      isNot247: true,
      normalizedGroup: 'Kids · Lifestyle',
      monogram: '凤凰',
    })
  })

  it('normalizes empty and undefined groups consistently', () => {
    expect(normalizeChannelGroup('')).toBe('未分类')
    expect(normalizeChannelGroup('Undefined')).toBe('未分类')
    expect(normalizeChannelGroup('News')).toBe('News')
  })
})
