// Modified for Nawa: product branding and upgrade compatibility.
/** bidi-js has no types (pptx-render sources compile into this project via the @nawa/ui source export; its local shim does not come along) */
declare module 'bidi-js' {
  interface BidiApi {
    getEmbeddingLevels(
      text: string,
      explicitDirection?: 'ltr' | 'rtl',
    ): { levels: Uint8Array; paragraphs: Array<{ start: number; end: number; level: number }> }
  }
  export default function bidiFactory(): BidiApi
}
