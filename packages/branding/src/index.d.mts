export interface BrandIdentity {
  readonly name: string
  readonly command: string
  readonly envPrefix: string
  readonly dataDirectory: string
  readonly browserDirectory: string
  readonly rendererScheme: string
  readonly mediaScheme: string
  readonly mediaMagic: string
  readonly cliBundle: string
  readonly openTool: string
  readonly assetManifest: string
  readonly conversionManifest: string
  readonly briefMeta: string
  readonly coverStart: string
  readonly coverEnd: string
  readonly staticFormFills: string
  readonly signaturePrefix: string
  readonly formFieldProperty: string
  readonly slidesClipboardAttribute: string
  readonly redactionNamespace: string
  readonly redactionPrefix: string
}
export const NAWA: BrandIdentity
export const DOCUMENT_COMPATIBILITY: Readonly<{
  markerPrefix: string
  mediaScheme: string
  mediaMagic: string
  assetManifest: string
  conversionManifest: string
  coverStart: string
  coverEnd: string
  staticFormFills: string
  signaturePrefix: string
  formFieldProperty: 'genOfficeFormField'
  redactionPrefix: string
}>
export function nawaEnv(
  env: Readonly<Record<string, string | undefined>>,
  setting: string,
): string | undefined
