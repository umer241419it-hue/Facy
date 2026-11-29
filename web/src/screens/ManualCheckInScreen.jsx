import StatusBanner from '../components/StatusBanner'

export default function ManualCheckInScreen({
  employees,
  loadingEmployees,
  busy,
  status,
  onRefresh,
  onMarkPresent,
}) {
  return (
    <section className="panel">
      <div className="panel-header">
        <h1>Manual Check-In</h1>
        <button
          type="button"
          className="btn btn-secondary"
          disabled={loadingEmployees}
          onClick={onRefresh}
        >
          {loadingEmployees ? 'Refreshing...' : 'Refresh'}
        </button>
      </div>
      <StatusBanner tone={status.tone} text={status.text} />
      {employees.length === 0 ? (
        <p className="empty-text">
          {loadingEmployees ? 'Loading employees...' : 'No employees enrolled yet.'}
        </p>
      ) : (
        <table className="data-table">
          <thead>
            <tr>
              <th scope="col">Name</th>
              <th scope="col">Code</th>
              <th scope="col">Action</th>
            </tr>
          </thead>
          <tbody>
            {employees.map((emp) => (
              <tr key={emp.id}>
                <td data-label="Name">
                  <strong>{emp.name}</strong>
                </td>
                <td data-label="Code">{emp.employeeCode}</td>
                <td data-label="Action">
                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={busy}
                    onClick={() => onMarkPresent(emp.id)}
                  >
                    Mark Present
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  )
}
