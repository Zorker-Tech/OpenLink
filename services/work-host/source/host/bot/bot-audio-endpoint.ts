export function resolveBotAudioEndpoint(baseUrl: string | undefined, action: 'transcriptions' | 'speech'): URL | null {
  if (!baseUrl?.trim()) return null
  try {
    const url = new URL(baseUrl)
    const loopback = ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname)
    if (url.username || url.password || url.search || url.hash || (url.protocol !== 'https:' && !(loopback && url.protocol === 'http:'))) return null
    url.pathname = url.pathname.replace(/\/+$/, '') + '/audio/' + action
    return url
  } catch {
    return null
  }
}
