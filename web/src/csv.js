const FORMULA_PREFIX = /^[=+\-@\t\r]/

export function escapeCsvCell(value) {
  const raw = value === null || value === undefined ? '' : String(value)
  const safe = FORMULA_PREFIX.test(raw) ? `'${raw}` : raw
  return `"${safe.replace(/"/g, '""')}"`
}

export function downloadAttendanceCsv(rows, filename) {
  const header = ['Date', 'Time', 'Employee Name', 'Employee Code', 'Employee ID']
  const lines = [
    header.map(escapeCsvCell).join(','),
    ...rows.map((row) =>
      [
        row.date || '',
        row.time || '',
        row.name || '',
        row.employeeCode || '',
        row.empId || '',
      ]
        .map(escapeCsvCell)
        .join(','),
    ),
  ]

  const blob = new Blob([lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  document.body.appendChild(link)
  link.click()
  link.remove()
  URL.revokeObjectURL(url)
}

