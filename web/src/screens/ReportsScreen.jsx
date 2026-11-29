import StatusBanner from '../components/StatusBanner'
import { downloadAttendanceCsv } from '../csv'

export default function ReportsScreen({
  employees,
  reportFrom,
  setReportFrom,
  reportTo,
  setReportTo,
  reportEmpId,
  setReportEmpId,
  reportRows,
  loadingReports,
  status,
  onLoadReport,
}) {
  return (
    <div className="split-grid">
      <section className="panel">
        <div className="panel-header">
          <h1>Attendance Reports</h1>
        </div>
        <form className="form-stack" onSubmit={onLoadReport}>
          <div className="field-row">
            <div className="field">
              <label htmlFor="rep-from">From (max 31 days)</label>
              <input
                id="rep-from"
                type="date"
                required
                value={reportFrom}
                onChange={(e) => setReportFrom(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="rep-to">To</label>
              <input
                id="rep-to"
                type="date"
                required
                value={reportTo}
                onChange={(e) => setReportTo(e.target.value)}
              />
            </div>
          </div>
          <div className="field">
            <label htmlFor="rep-emp">Employee (optional)</label>
            <select
              id="rep-emp"
              value={reportEmpId}
              onChange={(e) => setReportEmpId(e.target.value)}
            >
              <option value="">All employees</option>
              {employees.map((emp) => (
                <option key={emp.id} value={emp.id}>
                  {emp.name} ({emp.employeeCode})
                </option>
              ))}
            </select>
          </div>
          <div className="actions">
            <button type="submit" className="btn btn-primary" disabled={loadingReports}>
              {loadingReports ? 'Loading...' : 'Load Report'}
            </button>
            <button
              type="button"
              className="btn btn-secondary"
              disabled={reportRows.length === 0}
              onClick={() =>
                downloadAttendanceCsv(
                  reportRows,
                  `facy-attendance-${reportFrom}-to-${reportTo}.csv`,
                )
              }
            >
              Export CSV
            </button>
          </div>
        </form>
        <StatusBanner tone={status.tone} text={status.text} />
      </section>

      <section className="panel">
        <div className="panel-header">
          <h2>Report Results ({reportRows.length})</h2>
        </div>
        {reportRows.length === 0 ? (
          <p className="empty-text">No records loaded.</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th scope="col">Date</th>
                <th scope="col">Name</th>
                <th scope="col">Code</th>
                <th scope="col">Method</th>
                <th scope="col">Time</th>
              </tr>
            </thead>
            <tbody>
              {reportRows.map((row) => (
                <tr key={row.SK || `${row.date}-${row.empId}`}>
                  <td data-label="Date">{row.date}</td>
                  <td data-label="Name">
                    <strong>{row.name}</strong>
                  </td>
                  <td data-label="Code">{row.employeeCode || row.empId}</td>
                  <td data-label="Method">{row.method === 'manual' ? 'Manual' : 'Face'}</td>
                  <td data-label="Time">{row.time}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  )
}
