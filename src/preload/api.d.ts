export {}

declare global {
  interface Window {
    babu: {
      apiBase: string
      apiKey: string
      pathOf: (file: File) => string
    }
  }
}
