import { useState } from 'react'
import { apiRequest } from '../api'
import CameraView from '../components/CameraView'
import StatusBanner from '../components/StatusBanner'

export default function EnrolScreen({
  isAdmin,
  token,
  videoRef,
  cameraReady,
  cameraBlocked,
  busy,
  setBusy,
  status,
  setStatus,
  onCaptureEmbedding,
  employees,
  loadingEmployees,
  onRefreshEmployees,
}) {
  const [empName, setEmpName] = useState('')
  const [empCode, setEmpCode] = useState('')
  const [consent, setConsent] = useState(false)
  const [samples, setSamples] = useState([])

  async function handleCaptureSample() {
    if (samples.length >= 3) return
    try {
      const embedding = await onCaptureEmbedding()
      if (!embedding) return
      const next = [...samples, embedding]
      setSamples(next)
      setStatus({ tone: 'success', text: `Captured sample ${next.length} of 3.` })
    } catch (err) {
      setStatus({ tone: 'error', text: err?.message || 'Capture failed.' })
    } finally {
      setBusy(false)
    }
  }

  async function handleEnrolSubmit(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setStatus({ tone: 'info', text: 'Saving employee...' })
    try {
      const created = await apiRequest('/employees', token, {
        method: 'POST',
        body: JSON.stringify({
          name: empName.trim(),
          employeeCode: empCode.trim(),
          consent,
          embeddings: samples,
        }),
      })
      setEmpName('')
      setEmpCode('')
      setConsent(false)
      setSamples([])
      setStatus({ tone: 'success', text: `Enrolled ${created.name} (${created.employeeCode}).` })
      await onRefreshEmployees()
    } catch (err) {
      setStatus({ tone: 'error', text: err?.message || 'Failed to enrol employee.' })
    } finally {
      setBusy(false)
    }
  }

  async function handleDeleteEmployee(id) {
    if (busy) return
    setBusy(true)
    try {
      await apiRequest(`/employees/${encodeURIComponent(id)}`, token, { method: 'DELETE' })
      setStatus({ tone: 'success', text: 'Employee deleted.' })
      await onRefreshEmployees()
    } catch (err) {
      setStatus({ tone: 'error', text: err?.message || 'Failed to delete employee.' })
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className={isAdmin ? 'split-grid' : 'page-stack'}>
      {isAdmin && (
        <section className="panel panel-enrol">
          <div className="panel-header">
            <h1>Enrol Employee</h1>
          </div>
          <CameraView
            videoRef={videoRef}
            cameraReady={cameraReady}
            cameraBlocked={cameraBlocked}
          />
          <StatusBanner tone={status.tone} text={status.text} />
          <form className="form-stack" onSubmit={handleEnrolSubmit}>
            <div className="field-row">
              <div className="field">
                <label htmlFor="emp-name">Name</label>
                <input
                  id="emp-name"
                  type="text"
                  required
                  value={empName}
                  onChange={(e) => setEmpName(e.target.value)}
                />
              </div>
              <div className="field">
                <label htmlFor="emp-code">Employee Code</label>
                <input
                  id="emp-code"
                  type="text"
                  required
                  value={empCode}
                  onChange={(e) => setEmpCode(e.target.value)}
                />
              </div>
            </div>
            <label className="checkbox-field">
              <input
                type="checkbox"
                checked={consent}
                onChange={(e) => setConsent(e.target.checked)}
              />
              <span>Employee consents to face embedding storage (no photos saved)</span>
            </label>
            <div className="actions">
              <button
                type="button"
                className="btn btn-secondary"
                disabled={!cameraReady || busy || samples.length >= 3}
                onClick={handleCaptureSample}
              >
                Capture Sample ({samples.length}/3)
              </button>
              <button
                type="submit"
                className="btn btn-primary"
                disabled={
                  busy ||
                  !empName.trim() ||
                  !empCode.trim() ||
                  !consent ||
                  samples.length !== 3
                }
              >
                Save Employee
              </button>
            </div>
            {samples.length > 0 && (
              <button
                type="button"
                className="btn btn-secondary"
                disabled={busy}
                onClick={() => setSamples([])}
              >
                Reset samples
              </button>
            )}
          </form>
        </section>
      )}

      <section className="panel">
        <div className="panel-header">
          <h2>Enrolled Employees ({employees.length}/20)</h2>
          <button
            type="button"
            className="btn btn-secondary"
            disabled={loadingEmployees}
            onClick={onRefreshEmployees}
          >
            {loadingEmployees ? 'Refreshing...' : 'Refresh'}
          </button>
        </div>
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
                {isAdmin && <th scope="col">Action</th>}
              </tr>
            </thead>
            <tbody>
              {employees.map((emp) => (
                <tr key={emp.id}>
                  <td data-label="Name">
                    <strong>{emp.name}</strong>
                  </td>
                  <td data-label="Code">{emp.employeeCode}</td>
                  {isAdmin && (
                    <td data-label="Action">
                      <button
                        type="button"
                        className="btn btn-danger"
                        disabled={busy}
                        onClick={() => handleDeleteEmployee(emp.id)}
                      >
                        Delete
                      </button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  )
}
