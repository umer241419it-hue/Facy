export default function TodayScreen({ attendance, loadingAttendance, onRefresh }) {
  return (
    <section className="panel">
      <div className="panel-header">
        <h1>Today&apos;s Attendance (IST)</h1>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={loadingAttendance}
          onClick={onRefresh}
        >
          {loadingAttendance ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>
      {attendance.length === 0 ? (
        <p className="empty-text">
          {loadingAttendance ? 'Loading attendance...' : 'No attendance marked today.'}
        </p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Code</th>
              <th scope="col">Method</th>
              <th scope="col">Marked By</th>
              <th scope="col">Time</th>
            </tr>
          </thead>
          <tbody>
            {attendance.map((row) => (
              <tr key={row.SK || row.empId}>
                <td data-label="Name">
                  <strong>{row.name}</strong>
                </td>
                <td data-label="Code">{row.employeeCode || row.empId}</td>
                <td data-label="Method">{row.method === 'manual' ? 'Manual' : 'Face'}</td>
                <td data-label="Marked By">
                  {row.markedByName || (row.method === 'manual' ? 'Admin' : 'Kiosk')}
                </td>
                <td data-label="Time">{row.time}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
