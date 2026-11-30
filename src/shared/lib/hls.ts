export type HlsConstructor = (typeof import('hls.js'))['default']

let lightHlsPromise: Promise<HlsConstructor> | null = null
let fullHlsPromise: Promise<HlsConstructor> | null = null

/**
 * 按需加载精简版 hls.js（hls.light.mjs），适用于普通点播播放页。
 */
export const loadHlsConstructor = async (): Promise<HlsConstructor> => {
  if (!lightHlsPromise) {
    lightHlsPromise = import('hls.js/dist/hls.light.mjs')
      .then(module => module.default as HlsConstructor)
      .catch(error => {
        lightHlsPromise = null
        throw error
      })
  }

  return lightHlsPromise
}

/**
 * 按需加载完整版 hls.js，保留独立音轨（alternate audio）与 MPEG-TS HEVC/AC-3 支持，
 * 适用于电视直播（IPTV）与大屏投屏接收端。
 */
export const loadFullHlsConstructor = async (): Promise<HlsConstructor> => {
  if (!fullHlsPromise) {
    fullHlsPromise = import('hls.js')
      .then(module => module.default as HlsConstructor)
      .catch(error => {
        fullHlsPromise = null
        throw error
      })
  }

  return fullHlsPromise
}
