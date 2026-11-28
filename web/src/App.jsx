import { useCallback, useEffect, useRef, useState } from 'react'
import Human from '@vladmandic/human'
import { apiRequest } from './api'
import { getExistingSession, signInSrp, signOutUser } from './auth'
import { downloadAttendanceCsv } from './csv'
import './App.css'

const human = new Human({
  modelBasePath: '/models/',
  face: {
    detector: { maxDetected: 2 },
    mesh: { enabled: true },
    description: { enabled: true },
    antispoof: { enabled: true },
    liveness: { enabled: true },
    iris: { enabled: false },
    emotion: { enabled: false },
  },
  body: { enabled: false },
  hand: { enabled: false },
  gesture: { enabled: false },
})

function todayIso() {
  return new Date().toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' })
}

function CameraView({ videoRef, cameraReady, cameraBlocked }) {
  return (
    <div className="preview-frame">
      <video ref={videoRef} className="preview-video" autoPlay muted playsInline />
      <div className="face-guide" aria-hidden="true">
        <div className="face-guide-oval" />
      </div>
      {!cameraReady && (
        <div className="preview-overlay">
          {cameraBlocked ? 'Camera access is blocked' : 'Loading camera...'}
        </div>
      )}
    </div>
  )
}

export default function App() {
  const video = useRef(null)
  const modelsLoaded = useRef(false)
  const kioskState = useRef({
    steadyCount: 0,
    checkedInThisPresence: false,
    lastRequestAt: 0,
    inFlight: false,
  })

  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [authChecking, setAuthChecking] = useState(true)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [signingIn, setSigningIn] = useState(false)
  const [authError, setAuthError] = useState('')

  const [tab, setTab] = useState('checkin')
  const [cameraReady, setCameraReady] = useState(false)
  const [cameraBlocked, setCameraBlocked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState({ tone: 'info', text: 'Loading camera...' })

  // Enrol state
  const [empName, setEmpName] = useState('')
  const [empCode, setEmpCode] = useState('')
  const [consent, setConsent] = useState(false)
  const [samples, setSamples] = useState([])
  const [employees, setEmployees] = useState([])
  const [loadingEmployees, setLoadingEmployees] = useState(false)

  // Today's attendance & reports state
  const [attendance, setAttendance] = useState([])
  const [loadingAttendance, setLoadingAttendance] = useState(false)
  const [reportFrom, setReportFrom] = useState(todayIso)
  const [reportTo, setReportTo] = useState(todayIso)
  const [reportEmpId, setReportEmpId] = useState('')
  const [reportRows, setReportRows] = useState([])
  const [loadingReports, setLoadingReports] = useState(false)

  const loadRoleAndInitialData = useCallback(async (activeSession) => {
    const me = await apiRequest('/me', activeSession.token)
    setProfile(me)
    if (me.role === 'kiosk') {
      setTab('kiosk')
    } else if (me.role === 'viewer') {
      setTab('today')
      const [att, emps] = await Promise.all([
        apiRequest('/attendance/today', activeSession.token),
        apiRequest('/employees', activeSession.token),
      ])
      setAttendance(Array.isArray(att) ? att : [])
      setEmployees(Array.isArray(emps) ? emps : [])
    } else {
      setTab('checkin')
    }
  }, [])

  useEffect(() => {
    getExistingSession()
      .then(async (existing) => {
        if (!existing) return
        setSession(existing)
        await loadRoleAndInitialData(existing)
      })
      .catch((err) => {
        setAuthError(err?.message || 'Failed to load profile')
        signOutUser()
        setSession(null)
        setProfile(null)
      })
      .finally(() => setAuthChecking(false))
  }, [loadRoleAndInitialData])

  const needsCamera =
    Boolean(session && profile) &&
    (tab === 'checkin' || tab === 'enrol' || tab === 'kiosk')

  useEffect(() => {
    if (!needsCamera) {
      return undefined
    }

    let active = true
    let stream = null

    navigator.mediaDevices
      .getUserMedia({ video: true })
      .then((mediaStream) => {
        if (!active) {
          mediaStream.getTracks().forEach((t) => t.stop())
          return
        }
        stream = mediaStream
        const el = video.current
        if (el) {
          el.onloadeddata = () => {
            if (!active) return
            setCameraReady(true)
            setStatus({
              tone: 'info',
              text: tab === 'kiosk' ? 'Kiosk ready. Look at the camera.' : 'Camera ready.',
            })
          }
          el.srcObject = mediaStream
        }
      })
      .catch((err) => {
        if (!active) return
        const blocked =
          err?.name === 'NotAllowedError' || err?.name === 'PermissionDeniedError'
        setCameraBlocked(blocked)
        setCameraReady(false)
        setStatus({
          tone: 'error',
          text: blocked
            ? 'Camera blocked. Allow camera access and reload.'
            : err?.message || 'Unable to access camera.',
        })
      })

    return () => {
      active = false
      setCameraReady(false)
      if (stream) {
        stream.getTracks().forEach((t) => t.stop())
      }
    }
  }, [needsCamera, tab])

  // Full-screen kiosk auto check-in loop
  useEffect(() => {
    if (!session || tab !== 'kiosk' || !cameraReady) {
      return undefined
    }

    let cancelled = false
    let timerId = null
    kioskState.current = {
      steadyCount: 0,
      checkedInThisPresence: false,
      lastRequestAt: 0,
      inFlight: false,
    }

    async function tick() {
      if (cancelled) return

      if (document.visibilityState === 'hidden') {
        setStatus({ tone: 'info', text: 'Paused while tab is hidden.' })
        timerId = window.setTimeout(tick, 500)
        return
      }

      const el = video.current
      if (!el || kioskState.current.inFlight) {
        timerId = window.setTimeout(tick, 350)
        return
      }

      try {
        const { face } = await human.detect(el)
        modelsLoaded.current = true
        if (cancelled) return

        if (face.length === 0) {
          kioskState.current.steadyCount = 0
          kioskState.current.checkedInThisPresence = false
          setStatus({ tone: 'info', text: 'Kiosk ready. Look at the camera.' })
        } else if (face.length > 1) {
          kioskState.current.steadyCount = 0
          setStatus({ tone: 'warn', text: 'Show only one face.' })
        } else if (face[0].embedding) {
          if (kioskState.current.checkedInThisPresence) {
            // Wait until this face leaves the frame before sending another request
            timerId = window.setTimeout(tick, 350)
            return
          }

          kioskState.current.steadyCount += 1
          const elapsed = Date.now() - kioskState.current.lastRequestAt
          if (kioskState.current.steadyCount >= 2 && elapsed >= 5000) {
            kioskState.current.inFlight = true
            kioskState.current.lastRequestAt = Date.now()
            kioskState.current.checkedInThisPresence = true
            setStatus({ tone: 'info', text: 'Checking in...' })

            const res = await apiRequest('/attendance/recognize', session.token, {
              method: 'POST',
              body: JSON.stringify({ embedding: Array.from(face[0].embedding) }),
            })

            if (!cancelled) {
              if (res.status === 'marked') {
                setStatus({
                  tone: 'success',
                  text: `Marked: ${res.name} (${res.employeeCode}) at ${res.time}`,
                })
              } else if (res.status === 'already_marked') {
                setStatus({
                  tone: 'warn',
                  text: `${res.name} (${res.employeeCode}): already marked today`,
                })
              } else {
                setStatus({ tone: 'warn', text: 'Face not recognized.' })
              }
            }
            kioskState.current.inFlight = false
          }
        }
      } catch (err) {
        kioskState.current.inFlight = false
        if (!cancelled) {
          setStatus({ tone: 'error', text: err?.message || 'Kiosk scan error.' })
        }
      }

      if (!cancelled) {
        timerId = window.setTimeout(tick, 350)
      }
    }

    function handleVisibility() {
      if (document.visibilityState === 'hidden') {
        kioskState.current.steadyCount = 0
        setStatus({ tone: 'info', text: 'Paused while tab is hidden.' })
      } else {
        setStatus({ tone: 'info', text: 'Kiosk ready. Look at the camera.' })
      }
    }

    document.addEventListener('visibilitychange', handleVisibility)
    timerId = window.setTimeout(tick, 350)

    return () => {
      cancelled = true
      if (timerId !== null) window.clearTimeout(timerId)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [session, tab, cameraReady])

  const fetchEmployees = useCallback(
    async (token = session?.token) => {
      if (!token) return
      setLoadingEmployees(true)
      try {
        const list = await apiRequest('/employees', token)
        setEmployees(Array.isArray(list) ? list : [])
      } catch (err) {
        setStatus({ tone: 'error', text: err.message })
      } finally {
        setLoadingEmployees(false)
      }
    },
    [session],
  )

  const fetchAttendance = useCallback(
    async (token = session?.token) => {
      if (!token) return
      setLoadingAttendance(true)
      try {
        const list = await apiRequest('/attendance/today', token)
        setAttendance(Array.isArray(list) ? list : [])
      } catch (err) {
        setStatus({ tone: 'error', text: err.message })
      } finally {
        setLoadingAttendance(false)
      }
    },
    [session],
  )

  const fetchReports = useCallback(
    async (e) => {
      if (e) e.preventDefault()
      if (!session) return
      setLoadingReports(true)
      setStatus({ tone: 'info', text: 'Loading report...' })
      try {
        const params = new URLSearchParams({ from: reportFrom, to: reportTo })
        if (reportEmpId) params.set('employeeId', reportEmpId)
        const list = await apiRequest(`/attendance/reports?${params.toString()}`, session.token)
        const rows = Array.isArray(list) ? list : []
        setReportRows(rows)
        setStatus({ tone: 'success', text: `Loaded ${rows.length} attendance record(s).` })
      } catch (err) {
        setStatus({ tone: 'error', text: err.message })
      } finally {
        setLoadingReports(false)
      }
    },
    [session, reportFrom, reportTo, reportEmpId],
  )

  function switchTab(nextTab) {
    setTab(nextTab)
    setCameraBlocked(false)
    if (nextTab === 'checkin' || nextTab === 'enrol' || nextTab === 'kiosk') {
      setStatus({ tone: 'info', text: 'Loading camera...' })
    }
    if (nextTab === 'enrol' || nextTab === 'reports') fetchEmployees()
    if (nextTab === 'today') fetchAttendance()
  }

  async function handleSignIn(e) {
    e.preventDefault()
    setAuthError('')
    setSigningIn(true)
    try {
      const nextSession = await signInSrp(email, password)
      setPassword('')
      setSession(nextSession)
      await loadRoleAndInitialData(nextSession)
    } catch (err) {
      setAuthError(err.message)
      signOutUser()
      setSession(null)
      setProfile(null)
    } finally {
      setSigningIn(false)
    }
  }

  function handleSignOut() {
    signOutUser()
    setSession(null)
    setProfile(null)
    setEmployees([])
    setAttendance([])
    setReportRows([])
    setSamples([])
  }

  async function captureEmbedding() {
    if (!cameraReady || busy || !video.current) return null
    setBusy(true)
    setStatus({
      tone: 'info',
      text: modelsLoaded.current
        ? 'Scanning...'
        : 'Loading models (first scan is slow)...',
    })
    const { face } = await human.detect(video.current)
    modelsLoaded.current = true

    if (face.length === 0) {
      setStatus({ tone: 'warn', text: 'No face detected. Center your face in the guide.' })
      return null
    }
    if (face.length > 1) {
      setStatus({ tone: 'warn', text: 'More than one face detected. Show only one face.' })
      return null
    }
    if (!face[0].embedding) {
      setStatus({ tone: 'warn', text: 'No face embedding detected. Try again.' })
      return null
    }
    return Array.from(face[0].embedding)
  }

  async function handleCheckIn() {
    try {
      const embedding = await captureEmbedding()
      if (!embedding) return

      setStatus({ tone: 'info', text: 'Checking attendance...' })
      const res = await apiRequest('/attendance/recognize', session.token, {
        method: 'POST',
        body: JSON.stringify({ embedding }),
      })

      if (res.status === 'marked') {
        setStatus({
          tone: 'success',
          text: `Marked: ${res.name} (${res.employeeCode}) at ${res.time}`,
        })
      } else if (res.status === 'already_marked') {
        setStatus({
          tone: 'warn',
          text: `${res.name} (${res.employeeCode}): already marked today`,
        })
      } else {
        setStatus({ tone: 'warn', text: 'Face not recognized.' })
      }
    } catch (err) {
      setStatus({ tone: 'error', text: err?.message || 'Check-in failed.' })
    } finally {
      setBusy(false)
    }
  }

  async function handleCaptureSample() {
    if (samples.length >= 3) return
    try {
      const embedding = await captureEmbedding()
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
      const created = await apiRequest('/employees', session.token, {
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
      setStatus({
        tone: 'success',
        text: `Enrolled ${created.name} (${created.employeeCode}).`,
      })
      await fetchEmployees()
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
      await apiRequest(`/employees/${encodeURIComponent(id)}`, session.token, {
        method: 'DELETE',
      })
      setStatus({ tone: 'success', text: 'Employee deleted.' })
      await fetchEmployees()
    } catch (err) {
      setStatus({ tone: 'error', text: err?.message || 'Failed to delete employee.' })
    } finally {
      setBusy(false)
    }
  }

  if (authChecking) {
    return (
      <main className="kiosk">
        <p className="status-banner is-info">Checking session...</p>
      </main>
    )
  }

  if (!session || !profile) {
    return (
      <main className="kiosk">
        <header className="kiosk-header">
          <div className="kiosk-brand">
            <h1 className="kiosk-title">Facy</h1>
            <p className="kiosk-subtitle">Sign in with Cognito</p>
          </div>
        </header>
        <form className="form-stack" onSubmit={handleSignIn}>
          <label className="field">
            <span>Email</span>
            <input
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </label>
          <label className="field">
            <span>Password</span>
            <input
              type="password"
              required
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </label>
          {authError && <p className="status-banner is-error">{authError}</p>}
          <button type="submit" className="btn btn-primary" disabled={signingIn}>
            {signingIn ? 'Signing in...' : 'Sign in'}
          </button>
        </form>
      </main>
    )
  }

  if (tab === 'kiosk') {
    return (
      <main className="kiosk-fullscreen">
        <header className="kiosk-header">
          <div className="kiosk-brand">
            <h1 className="kiosk-title">Facy Kiosk</h1>
            <p className="kiosk-subtitle">
              Org {profile.orgId} · {profile.role}
            </p>
          </div>
          <div className="header-actions">
            {profile.role === 'admin' && (
              <button
                type="button"
                className="btn btn-small"
                onClick={() => switchTab('checkin')}
              >
                Exit Kiosk
              </button>
            )}
            <button type="button" className="btn btn-small" onClick={handleSignOut}>
              Sign out
            </button>
          </div>
        </header>

        <div className="kiosk-fullscreen-body">
          <CameraView
            videoRef={video}
            cameraReady={cameraReady}
            cameraBlocked={cameraBlocked}
          />
          <p className={`status-banner is-${status.tone}`} role="status" aria-live="polite">
            {status.text}
          </p>
        </div>
      </main>
    )
  }

  const isAdmin = profile.role === 'admin'

  return (
    <main className="kiosk">
      <header className="kiosk-header">
        <div className="kiosk-brand">
          <h1 className="kiosk-title">Facy</h1>
          <p className="kiosk-subtitle">
            {session.email} · Org {profile.orgId} ({profile.role})
          </p>
        </div>
        <button type="button" className="btn btn-small" onClick={handleSignOut}>
          Sign out
        </button>
      </header>

      <nav className="tabs" aria-label="Kiosk screens">
        {isAdmin && (
          <>
            <button
              type="button"
              className={`tab ${tab === 'checkin' ? 'is-active' : ''}`}
              onClick={() => switchTab('checkin')}
            >
              Check In
            </button>
            <button
              type="button"
              className="tab"
              onClick={() => switchTab('kiosk')}
            >
              Kiosk
            </button>
            <button
              type="button"
              className={`tab ${tab === 'enrol' ? 'is-active' : ''}`}
              onClick={() => switchTab('enrol')}
            >
              Enrol
            </button>
          </>
        )}
        {!isAdmin && (
          <button
            type="button"
            className={`tab ${tab === 'enrol' ? 'is-active' : ''}`}
            onClick={() => switchTab('enrol')}
          >
            Employees
          </button>
        )}
        <button
          type="button"
          className={`tab ${tab === 'today' ? 'is-active' : ''}`}
          onClick={() => switchTab('today')}
        >
          Today
        </button>
        <button
          type="button"
          className={`tab ${tab === 'reports' ? 'is-active' : ''}`}
          onClick={() => switchTab('reports')}
        >
          Reports
        </button>
      </nav>

      {isAdmin && tab === 'checkin' && (
        <>
          <CameraView
            videoRef={video}
            cameraReady={cameraReady}
            cameraBlocked={cameraBlocked}
          />
          <p className={`status-banner is-${status.tone}`} role="status" aria-live="polite">
            {status.text}
          </p>
          <button
            type="button"
            className="btn btn-primary"
            disabled={!cameraReady || busy}
            onClick={handleCheckIn}
          >
            {busy ? 'Scanning...' : 'Check In'}
          </button>
        </>
      )}

      {tab === 'enrol' && (
        <>
          {isAdmin && (
            <>
              <CameraView
                videoRef={video}
                cameraReady={cameraReady}
                cameraBlocked={cameraBlocked}
              />
              <p className={`status-banner is-${status.tone}`} role="status" aria-live="polite">
                {status.text}
              </p>
              <form className="form-stack" onSubmit={handleEnrolSubmit}>
                <div className="field-row">
                  <label className="field">
                    <span>Name</span>
                    <input
                      type="text"
                      required
                      value={empName}
                      onChange={(e) => setEmpName(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>Employee Code</span>
                    <input
                      type="text"
                      required
                      value={empCode}
                      onChange={(e) => setEmpCode(e.target.value)}
                    />
                  </label>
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
                    className="btn btn-small"
                    disabled={busy}
                    onClick={() => setSamples([])}
                  >
                    Reset samples
                  </button>
                )}
              </form>
            </>
          )}

          <section className="list-section">
            <div className="list-header">
              <h2>Enrolled Employees</h2>
              <button
                type="button"
                className="btn btn-small"
                disabled={loadingEmployees}
                onClick={() => fetchEmployees()}
              >
                Refresh
              </button>
            </div>
            {employees.length === 0 ? (
              <p className="empty-text">
                {loadingEmployees ? 'Loading...' : 'No employees enrolled yet.'}
              </p>
            ) : (
              <ul className="item-list">
                {employees.map((emp) => (
                  <li key={emp.id} className="item-row">
                    <div>
                      <strong>{emp.name}</strong>
                      <span className="item-meta">Code: {emp.employeeCode}</span>
                    </div>
                    {isAdmin && (
                      <button
                        type="button"
                        className="btn btn-danger"
                        disabled={busy}
                        onClick={() => handleDeleteEmployee(emp.id)}
                      >
                        Delete
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}

      {tab === 'today' && (
        <section className="list-section">
          <div className="list-header">
            <h2>Today&apos;s Attendance (IST)</h2>
            <button
              type="button"
              className="btn btn-small"
              disabled={loadingAttendance}
              onClick={() => fetchAttendance()}
            >
              {loadingAttendance ? 'Refreshing...' : 'Refresh'}
            </button>
          </div>
          {attendance.length === 0 ? (
            <p className="empty-text">
              {loadingAttendance ? 'Loading...' : 'No attendance marked today.'}
            </p>
          ) : (
            <ul className="item-list">
              {attendance.map((row) => (
                <li key={row.SK || row.empId} className="item-row">
                  <div>
                    <strong>{row.name}</strong>
                    <span className="item-meta">
                      {row.employeeCode ? `Code: ${row.employeeCode}` : row.empId}
                    </span>
                  </div>
                  <span className="time-pill">{row.time}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {tab === 'reports' && (
        <section className="list-section">
          <div className="list-header">
            <h2>Attendance Reports (max 31 days)</h2>
            <button
              type="button"
              className="btn btn-small"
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
          <form className="form-stack" onSubmit={fetchReports}>
            <div className="field-row">
              <label className="field">
                <span>From</span>
                <input
                  type="date"
                  required
                  value={reportFrom}
                  onChange={(e) => setReportFrom(e.target.value)}
                />
              </label>
              <label className="field">
                <span>To</span>
                <input
                  type="date"
                  required
                  value={reportTo}
                  onChange={(e) => setReportTo(e.target.value)}
                />
              </label>
            </div>
            <label className="field">
              <span>Employee (optional)</span>
              <select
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
            </label>
            <button type="submit" className="btn btn-primary" disabled={loadingReports}>
              {loadingReports ? 'Loading...' : 'Load Report'}
            </button>
          </form>

          <p className={`status-banner is-${status.tone}`} role="status" aria-live="polite">
            {status.text}
          </p>

          {reportRows.length === 0 ? (
            <p className="empty-text">No records loaded.</p>
          ) : (
            <ul className="item-list">
              {reportRows.map((row) => (
                <li key={row.SK || `${row.date}-${row.empId}`} className="item-row">
                  <div>
                    <strong>{row.name}</strong>
                    <span className="item-meta">
                      {row.date} · {row.employeeCode || row.empId}
                    </span>
                  </div>
                  <span className="time-pill">{row.time}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </main>
  )
}
