import type { Dataset, RecordRow } from './types'

const PENDING_STYLE = 'pending'
const ANSWERED_STYLE = 'answered'

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

function cdata(value: string): string {
  return value.replace(/]]>/g, ']]&gt;')
}

function description(record: RecordRow, index: number): string {
  const lines = [
    `رقم التقرير: ${record.reportNo || '-'}`,
    `رقم المتغير: ${record.varNo || '-'}`,
    `الحي: ${record.district || '-'}`,
    `الشياخة: ${record.sheyakha || '-'}`,
    `حالة الرد: ${record.answered ? 'تم الرد' : 'لم يتم الرد'}`,
    `حالة المتغير: ${record.status || '-'}`,
    `الإحداثيات: ${record.lat ?? '-'} , ${record.lon ?? '-'}`,
  ]
  if (record.notes) lines.push(`ملاحظات: ${record.notes}`)
  lines.push(`رقم الصف في التقرير: ${index}`)
  return lines.join('\n')
}

/**
 * ينتج ملف KML لبرنامج Google Earth.
 * الإحداثيات في KML تكون (خط الطول, خط العرض) بهذا الترتيب.
 */
export function buildDistrictKml(dataset: Dataset, rows: RecordRow[], district: string): string {
  const withCoords = rows.filter(
    (row): row is RecordRow & { lat: number; lon: number } => row.lat !== null && row.lon !== null,
  )

  const placemarks = withCoords
    .map((record, index) => {
      const style = record.answered ? ANSWERED_STYLE : PENDING_STYLE
      const name = `${record.varNo || index + 1} — ${record.reportNo || district}`
      return [
        '    <Placemark>',
        `      <name>${escapeXml(name)}</name>`,
        `      <styleUrl>#${style}</styleUrl>`,
        `      <description><![CDATA[${cdata(description(record, index + 1))}]]></description>`,
        '      <Point>',
        `        <coordinates>${record.lon},${record.lat},0</coordinates>`,
        '      </Point>',
        '    </Placemark>',
      ].join('\n')
    })
    .join('\n')

  return [
    '<?xml version="1.0" encoding="UTF-8"?>',
    '<kml xmlns="http://www.opengis.net/kml/2.2">',
    '  <Document>',
    `    <name>${escapeXml(district)} — ${withCoords.length} متغير</name>`,
    `    <description>${escapeXml(`تصدير من ${dataset.source} بتاريخ ${new Date().toISOString().slice(0, 10)}`)}</description>`,
    '    <Style id="pending">',
    '      <IconStyle>',
    '        <color>ff2e26b3</color>',
    '        <scale>1.1</scale>',
    '        <Icon><href>http://maps.google.com/mapfiles/kml/paddle/red-circle.png</href></Icon>',
    '      </IconStyle>',
    '    </Style>',
    '    <Style id="answered">',
    '      <IconStyle>',
    '        <color>ff346b2e</color>',
    '        <scale>0.9</scale>',
    '        <Icon><href>http://maps.google.com/mapfiles/kml/paddle/grn-circle.png</href></Icon>',
    '      </IconStyle>',
    '    </Style>',
    placemarks,
    '  </Document>',
    '</kml>',
    '',
  ].join('\n')
}

export function countWithoutCoordinates(rows: RecordRow[]): number {
  return rows.filter((row) => row.lat === null || row.lon === null).length
}
