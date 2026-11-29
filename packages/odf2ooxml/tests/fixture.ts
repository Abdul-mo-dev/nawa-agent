import JSZip from 'jszip'

export const ODF_NS = 'urn:oasis:names:tc:opendocument:xmlns:'
export const XML_NAMESPACES = `xmlns:office="${ODF_NS}office:1.0" xmlns:text="${ODF_NS}text:1.0" xmlns:style="${ODF_NS}style:1.0" xmlns:table="${ODF_NS}table:1.0" xmlns:draw="${ODF_NS}drawing:1.0" xmlns:fo="${ODF_NS}xsl-fo-compatible:1.0" xmlns:svg="${ODF_NS}svg-compatible:1.0" xmlns:presentation="${ODF_NS}presentation:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"`
export const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='

/** Standards-shaped packages, including the template MIME and manifest. */
export async function odfFixture(
  extension: 'odt' | 'ott' | 'odp' | 'otp',
  bodyOverride?: string,
): Promise<Uint8Array> {
  const text = extension === 'odt' || extension === 'ott'
  const mime = `application/vnd.oasis.opendocument.${text ? 'text' : 'presentation'}${extension.startsWith('ot') ? '-template' : ''}`
  const body =
    bodyOverride ??
    (text
      ? '<text:h text:outline-level="1">Template report</text:h><text:p>Username alice. <text:span text:style-name="Strong">Bold content</text:span></text:p>' +
        '<text:list><text:list-item><text:p>First item</text:p></text:list-item><text:list-item><text:p>Second item</text:p></text:list-item></text:list>' +
        '<table:table><table:table-column table:number-columns-repeated="2"/><table:table-row><table:table-cell><text:p>Alice</text:p></table:table-cell><table:table-cell><text:p>42</text:p></table:table-cell></table:table-row></table:table>' +
        '<text:p><draw:frame svg:width="2cm" svg:height="2cm"><draw:image xlink:href="Pictures/pixel.png"/></draw:frame></text:p><text:p>Footnote<text:note><text:note-body><text:p>Unsupported note</text:p></text:note-body></text:note></text:p>'
      : '<draw:page draw:name="Overview"><draw:frame svg:x="1cm" svg:y="1cm" svg:width="20cm" svg:height="2cm"><draw:text-box><text:p>Template presentation</text:p></draw:text-box></draw:frame>' +
        '<draw:custom-shape svg:x="1cm" svg:y="4cm" svg:width="10cm" svg:height="2cm"><text:p>Shape text preserved</text:p></draw:custom-shape>' +
        '<draw:frame svg:x="15cm" svg:y="4cm" svg:width="2cm" svg:height="2cm"><draw:image xlink:href="Pictures/pixel.png"/></draw:frame><presentation:notes><text:p>Unsupported note</text:p></presentation:notes></draw:page>')
  const zip = new JSZip()
  zip.file('mimetype', mime, { compression: 'STORE' })
  zip.file(
    'content.xml',
    `<office:document-content ${XML_NAMESPACES}><office:automatic-styles><style:style style:name="Strong" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style></office:automatic-styles><office:body><office:${text ? 'text' : 'presentation'}>${body}</office:${text ? 'text' : 'presentation'}></office:body></office:document-content>`,
  )
  zip.file(
    'styles.xml',
    `<office:document-styles ${XML_NAMESPACES}><office:automatic-styles><style:page-layout style:name="Page"><style:page-layout-properties fo:page-width="25.4cm" fo:page-height="19.05cm" fo:margin="2cm"/></style:page-layout></office:automatic-styles><office:master-styles><style:master-page style:name="Default" style:page-layout-name="Page"/></office:master-styles></office:document-styles>`,
  )
  zip.file(
    'META-INF/manifest.xml',
    `<m:manifest xmlns:m="${ODF_NS}manifest:1.0"><m:file-entry m:full-path="/" m:media-type="${mime}"/><m:file-entry m:full-path="content.xml" m:media-type="text/xml"/></m:manifest>`,
  )
  zip.file('Pictures/pixel.png', PNG, { base64: true })
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' })
}
