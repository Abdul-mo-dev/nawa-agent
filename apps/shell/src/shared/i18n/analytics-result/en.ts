export const en = {
  lowerBound: 'Showing {shown} rows. At least {total} result rows matched.',
  missing: 'No separate calculation is available for {files}.',
  selectFile: 'Select the requested file or clarify its name: {files}.',
  rowCount: '{label} counts included rows.',
  nonblank: '{label} counts nonblank values in {field}.',
  distinct: '{label} counts distinct nonblank values in {field}.',
  rangePolicy:
    'Worksheet cells in the stated range include hidden rows. Blank cells are excluded from nonblank and distinct counts.',
  exportUnfinished: 'The SQLite export did not finish. No database path was returned.',
  title: 'Verified calculation',
  records: '{n} included source records matched the query.',
  structural:
    'This is a source-record result. If you interpret one record as one business entity, that is an assumption; a row count does not establish unique entities.',
  partial: 'Showing {shown} of {total} result rows; {omitted} not shown.',
  empty: 'The calculation returned no result rows.',
  filters: 'Applied filters',
  warnings: 'Calculation warnings',
  receipt: 'Receipt',
} as const
