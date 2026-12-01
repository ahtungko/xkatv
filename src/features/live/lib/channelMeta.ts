import type { LiveChannel } from '@/shared/types/live'

export interface ParsedChannelMeta {
  displayName: string
  resolution: string | null
  isGeoBlocked: boolean
  isNot247: boolean
  normalizedGroup: string
  monogram: string
}

const UNDEFINED_GROUP_RE = /^(?:undefined|null|none|ungrouped|other|其他|未分组|未分类)$/i

export function normalizeChannelGroup(rawGroup?: string): string {
  const trimmed = (rawGroup || '').trim()
  if (!trimmed || UNDEFINED_GROUP_RE.test(trimmed)) {
    return '未分类'
  }
  // Clean multi-tag IPTV groups like "Kids;Lifestyle" -> "Kids · Lifestyle"
  return trimmed
    .split(/[;|]+/)
    .map(part => part.trim())
    .filter(Boolean)
    .join(' · ')
}

function buildMonogram(name: string): string {
  const cleaned = name.replace(/[^\p{L}\p{N}\s-]/gu, ' ').trim()
  if (!cleaned) return 'TV'
  // Prefer CJK first 2 chars
  if (/[\u4e00-\u9fff]/.test(cleaned)) {
    return cleaned.replace(/\s+/g, '').slice(0, 2)
  }
  const words = cleaned.split(/[\s-]+/).filter(Boolean)
  if (words.length >= 2) {
    return (words[0][0] + words[1][0]).toUpperCase()
  }
  return cleaned.slice(0, 3).toUpperCase()
}

export function parseChannelMeta(channel: Pick<LiveChannel, 'name' | 'group'>): ParsedChannelMeta {
  let working = (channel.name || '').trim()

  const isGeoBlocked = /\[(?:geo[-\s]?blocked)\]/i.test(working)
  working = working.replace(/\s*\[(?:geo[-\s]?blocked)\]\s*/gi, ' ')

  const isNot247 = /\[(?:not\s*24\/7)\]/i.test(working)
  working = working.replace(/\s*\[(?:not\s*24\/7)\]\s*/gi, ' ')

  let resolution: string | null = null
  const resMatch = working.match(/\(\s*(\d{3,4}[pi]|4K|UHD|HD|FHD|SD)\s*\)/i)
  if (resMatch) {
    resolution = resMatch[1].toUpperCase().replace(/P$/, 'p').replace(/I$/, 'i')
    working = working.replace(resMatch[0], ' ')
  }

  const displayName = working.replace(/\s{2,}/g, ' ').trim() || channel.name

  return {
    displayName,
    resolution,
    isGeoBlocked,
    isNot247,
    normalizedGroup: normalizeChannelGroup(channel.group),
    monogram: buildMonogram(displayName),
  }
}
