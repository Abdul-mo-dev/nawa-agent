/** Product identity. This module has no runtime, filesystem or network dependencies. */
export const NAWA = Object.freeze({
  name: 'Nawa',
  command: 'nawa',
  envPrefix: 'NAWA_',
  dataDirectory: '.nawa',
  browserDirectory: 'NawaBrowser',
  rendererScheme: 'nawa-app',
  mediaScheme: 'nawa-docx-media',
  mediaMagic: 'NAWA-LAZY-MEDIA\n',
  cliBundle: 'nawa.cjs',
  openTool: 'open_in_nawa',
  assetManifest: '.nawa-assets.json',
  conversionManifest: '.nawa-markdown-conversion.json',
  briefMeta: 'Nawa:brief',
  coverStart: '_NawaCoverPage',
  coverEnd: '_NawaCoverPageEnd',
  staticFormFills: 'NawaStaticFormFills',
  signaturePrefix: 'Nawa visual signature field: ',
  formFieldProperty: 'nawaFormField',
  slidesClipboardAttribute: 'data-nawa-slides-elements',
  redactionNamespace: 'urn:nawa:redaction:2026',
  redactionPrefix: 'nawa',
})

/** Read-only compatibility identities: never use these to brand new user data. */
export const DOCUMENT_COMPATIBILITY = Object.freeze({
  markerPrefix: 'genoffice',
  mediaScheme: 'genoffice-docx-media',
  mediaMagic: 'GENOFFICE-LAZY-MEDIA\n',
  assetManifest: '.genoffice-assets.json',
  conversionManifest: '.genoffice-markdown-conversion.json',
  coverStart: '_GenOfficeCoverPage',
  coverEnd: '_GenOfficeCoverPageEnd',
  staticFormFills: 'GenOfficeStaticFormFills',
  signaturePrefix: 'GenOffice visual signature field: ',
  formFieldProperty: 'genOfficeFormField',
  redactionPrefix: 'go',
})

/**
 * Read Nawa configuration, preserving an explicitly empty value.
 * @param {Readonly<Record<string, string | undefined>>} env
 * @param {string} setting
 */
export function nawaEnv(env, setting) {
  return env[NAWA.envPrefix + setting]
}
