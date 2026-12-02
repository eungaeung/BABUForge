import { contextBridge, webUtils } from 'electron'

function arg(name: string): string {
  const prefix = `--${name}=`
  const found = process.argv.find((a) => a.startsWith(prefix))
  return found ? found.slice(prefix.length) : ''
}

/** Only the server address and key cross the bridge. All work goes through the HTTP API. */
contextBridge.exposeInMainWorld('babu', {
  apiBase: arg('babu-api'),
  apiKey: arg('babu-key'),
  /** Disk path of a file dropped from Explorer (empty for files without one). */
  pathOf: (file: File): string => {
    try {
      return webUtils.getPathForFile(file)
    } catch {
      return ''
    }
  }
})
