// Browser-side resolution of host-managed assets. Config stores only paths;
// the host serves them from owner-authenticated same-origin routes.
const BASE = '/avatar-studio'

let externals = new Map()

export function setExternalUrls(map) {
  externals = new Map()
  if (!map || typeof map !== 'object') return
  for (const [file, href] of Object.entries(map)) {
    if (typeof href === 'string' && href) externals.set(file, href)
  }
}

export function assetHref(itemOrPath) {
  if (!itemOrPath) return undefined
  if (typeof itemOrPath === 'string') {
    if (itemOrPath.startsWith('assets/')) {
      return BASE + '/asset/' + itemOrPath.split('/').map(encodeURIComponent).join('/')
    }
    return externals.get(itemOrPath)
  }
  if (itemOrPath.asset) return assetHref(itemOrPath.asset)
  if (itemOrPath.externalPath) return externals.get(itemOrPath.externalPath)
  return undefined
}

export async function assetBlob(itemOrPath, signal) {
  if (itemOrPath && itemOrPath.blob instanceof Blob) return itemOrPath.blob
  const href = assetHref(itemOrPath)
  if (!href) throw Error('部分头像图片缺失，无法完成操作。')
  const response = await fetch(href, { signal, credentials: 'same-origin' })
  if (!response.ok) throw Error('部分头像图片缺失，无法完成操作。')
  return await response.blob()
}
