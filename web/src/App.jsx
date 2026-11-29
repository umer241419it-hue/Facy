import { useCallback, useEffect, useRef, useState } from 'react'
import Human from '@vladmandic/human'
import { apiRequest } from './api'
import {
  buildTeamUsername,
  confirmAdminPassword,
  confirmAdminSignUp,
  forgotAdminPassword,
  getExistingSession,
  resendAdminCode,
  signInSrp,
  signOutUser,
  signUpAdmin,
} from './auth'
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

  // Auth UI state
  const [loginTab, setLoginTab] = useState('admin') // 'admin' | 'team'
  const [authView, setAuthView] = useState('login') // 'login' | 'register' | 'confirm' | 'forgot' | 'forgotConfirm'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [companyIdInput, setCompanyIdInput] = useState('')
  const [teamUsernameInput, setTeamUsernameInput] = useState('')
  const [verifyCode, setVerifyCode] = useState('')
  const [signingIn, setSigningIn] = useState(false)
  const [authError, setAuthError] = useState('')
  const [authInfo, setAuthInfo] = useState('')

  const [tab, setTab] = useState('manual')
  const [cameraReady, setCameraReady] = useState(false)
  const [cameraBlocked, setCameraBlocked] = useState(false)
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState({ tone: 'info', text: 'Ready.' })

  // Enrol & employees state
  const [empName, setEmpName] = useState('')
  const [empCode, setEmpCode] = useState('')
  const [consent, setConsent] = useState(false)
  const [samples, setSamples] = useState([])
  const [employees, setEmployees] = useState([])
  const [loadingEmployees, setLoadingEmployees] = useState(false)

  // Team accounts state (admin)
  const [accounts, setAccounts] = useState([])
  const [loadingAccounts, setLoadingAccounts] = useState(false)
  const [newAcctUsername, setNewAcctUsername] = useState('')
  const [newAcctRole, setNewAcctRole] = useState('kiosk')
  const [newAcctPassword, setNewAcctPassword] = useState('')
  const [resetTarget, setResetTarget] = useState('')
  const [resetPasswordVal, setResetPasswordVal] = useState('')

  // Today's attendance & reports state
  const [attendance, setAttendance] = useState([])
  const [loadingAttendance, setLoadingAttendance] = useState(false)
  const [reportFrom, setReportFrom] = useState(todayIso)
  const [reportTo, setReportTo] = useState(todayIso)
  const [reportEmpId, setReportEmpId] = useState('')
  const [reportRows, setReportRows] = useState([])
  const [loadingReports, setLoadingReports] = useState(false)

  const loadRoleAndInitialData = useCallback(async (activeSession) => {
    let me
    try {
      me = await apiRequest('/me', activeSession.token)
    } catch (err) {
      if (err.message === 'No company for this user') {
        me = await apiRequest('/companies', activeSession.token, { method: 'POST' })
      } else {
        throw err
      }
    }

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
      setTab('manual')
      const emps = await apiRequest('/employees', activeSession.token)
      setEmployees(Array.isArray(emps) ? emps : [])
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
    ((profile.role === 'admin' && tab === 'enrol') ||
      (profile.role === 'kiosk' && tab === 'kiosk'))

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

  // Full-screen kiosk auto check-in loop (kiosk role only)
  useEffect(() => {
    if (!session || profile?.role !== 'kiosk' || tab !== 'kiosk' || !cameraReady) {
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
  }, [session, profile, tab, cameraReady])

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

  const fetchAccounts = useCallback(
    async (token = session?.token) => {
      if (!token) return
      setLoadingAccounts(true)
      try {
        const list = await apiRequest('/accounts', token)
        setAccounts(Array.isArray(list) ? list : [])
      } catch (err) {
        setStatus({ tone: 'error', text: err.message })
      } finally {
        setLoadingAccounts(false)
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
    if (nextTab === 'enrol' || nextTab === 'kiosk') {
      setStatus({ tone: 'info', text: 'Loading camera...' })
    } else {
      setStatus({ tone: 'info', text: 'Ready.' })
    }
    if (nextTab === 'manual' || nextTab === 'enrol' || nextTab === 'reports') fetchEmployees()
    if (nextTab === 'accounts') fetchAccounts()
    if (nextTab === 'today') fetchAttendance()
  }

  async function handleSignIn(e) {
    e.preventDefault()
    setAuthError('')
    setAuthInfo('')
    setSigningIn(true)
    try {
      const cognitoUsername =
        loginTab === 'team' ? buildTeamUsername(companyIdInput, teamUsernameInput) : email
      const nextSession = await signInSrp(cognitoUsername, password)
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

  async function handleRegister(e) {
    e.preventDefault()
    setAuthError('')
    setAuthInfo('')
    setSigningIn(true)
    try {
      const res = await signUpAdmin(email, password)
      if (res.userConfirmed) {
        setAuthInfo('Account confirmed. Sign in to create your company.')
        setAuthView('login')
      } else {
        setAuthInfo('Verification code sent to your email.')
        setAuthView('confirm')
      }
    } catch (err) {
      setAuthError(err.message)
    } finally {
      setSigningIn(false)
    }
  }

  async function handleConfirmSignUp(e) {
    e.preventDefault()
    setAuthError('')
    setAuthInfo('')
    setSigningIn(true)
    try {
      await confirmAdminSignUp(email, verifyCode)
      setVerifyCode('')
      setAuthInfo('Email verified! Sign in below to create your company.')
      setAuthView('login')
    } catch (err) {
      setAuthError(err.message)
    } finally {
      setSigningIn(false)
    }
  }

  async function handleResendCode() {
    setAuthError('')
    setAuthInfo('')
    try {
      await resendAdminCode(email)
      setAuthInfo('Verification code resent.')
    } catch (err) {
      setAuthError(err.message)
    }
  }

  async function handleForgotStart(e) {
    e.preventDefault()
    setAuthError('')
    setAuthInfo('')
    setSigningIn(true)
    try {
      await forgotAdminPassword(email)
      setAuthInfo('Reset code sent to your email.')
      setAuthView('forgotConfirm')
    } catch (err) {
      setAuthError(err.message)
    } finally {
      setSigningIn(false)
    }
  }

  async function handleForgotConfirm(e) {
    e.preventDefault()
    setAuthError('')
    setAuthInfo('')
    setSigningIn(true)
    try {
      await confirmAdminPassword(email, verifyCode, password)
      setVerifyCode('')
      setPassword('')
      setAuthInfo('Password updated. Sign in below.')
      setAuthView('login')
    } catch (err) {
      setAuthError(err.message)
    } finally {
      setSigningIn(false)
    }
  }

  function handleSignOut() {
    signOutUser()
    setSession(null)
    setProfile(null)
    setEmployees([])
    setAccounts([])
    setAttendance([])
    setReportRows([])
    setSamples([])
  }

  async function captureEmbedding() {
    if (!cameraReady || busy || !video.current) return null
    setBusy(true)
    setStatus({
      tone: 'info',
      text: modelsLoaded.current ? 'Scanning...' : 'Loading models (first scan is slow)...',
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

  async function handleManualMark(employeeId) {
    if (busy) return
    setBusy(true)
    setStatus({ tone: 'info', text: 'Marking attendance...' })
    try {
      const res = await apiRequest('/attendance/manual', session.token, {
        method: 'POST',
        body: JSON.stringify({ employeeId }),
      })
      if (res.status === 'already_marked') {
        setStatus({ tone: 'warn', text: `${res.name} (${res.employeeCode}): already marked today` })
      } else {
        setStatus({
          tone: 'success',
          text: `Marked manually: ${res.name} (${res.employeeCode}) at ${res.time}`,
        })
      }
    } catch (err) {
      setStatus({ tone: 'error', text: err?.message || 'Failed to mark attendance.' })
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
      setStatus({ tone: 'success', text: `Enrolled ${created.name} (${created.employeeCode}).` })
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
      await apiRequest(`/employees/${encodeURIComponent(id)}`, session.token, { method: 'DELETE' })
      setStatus({ tone: 'success', text: 'Employee deleted.' })
      await fetchEmployees()
    } catch (err) {
      setStatus({ tone: 'error', text: err?.message || 'Failed to delete employee.' })
    } finally {
      setBusy(false)
    }
  }

  async function handleCreateAccount(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setStatus({ tone: 'info', text: 'Creating team account...' })
    try {
      const created = await apiRequest('/accounts', session.token, {
        method: 'POST',
        body: JSON.stringify({
          username: newAcctUsername.trim().toLowerCase(),
          role: newAcctRole,
          password: newAcctPassword,
        }),
      })
      setNewAcctUsername('')
      setNewAcctPassword('')
      setStatus({ tone: 'success', text: `Created ${created.role} account "${created.username}".` })
      await fetchAccounts()
    } catch (err) {
      setStatus({ tone: 'error', text: err?.message || 'Failed to create account.' })
    } finally {
      setBusy(false)
    }
  }

  async function handleResetAccountPassword(e) {
    e.preventDefault()
    if (busy || !resetTarget) return
    setBusy(true)
    setStatus({ tone: 'info', text: `Resetting password for ${resetTarget}...` })
    try {
      await apiRequest(`/accounts/${encodeURIComponent(resetTarget)}/reset-password`, session.token, {
        method: 'POST',
        body: JSON.stringify({ password: resetPasswordVal }),
      })
      setResetTarget('')
      setResetPasswordVal('')
      setStatus({ tone: 'success', text: 'Password updated.' })
    } catch (err) {
      setStatus({ tone: 'error', text: err?.message || 'Failed to reset password.' })
    } finally {
      setBusy(false)
    }
  }

  async function handleDeleteAccount(username) {
    if (busy) return
    setBusy(true)
    try {
      await apiRequest(`/accounts/${encodeURIComponent(username)}`, session.token, {
        method: 'DELETE',
      })
      setStatus({ tone: 'success', text: `Deleted account "${username}".` })
      await fetchAccounts()
    } catch (err) {
      setStatus({ tone: 'error', text: err?.message || 'Failed to delete account.' })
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
            <p className="kiosk-subtitle">Sign in to your company</p>
          </div>
        </header>

        {authView === 'login' && (
          <>
            <div className="tabs" role="tablist">
              <button
                type="button"
                className={`tab ${loginTab === 'admin' ? 'is-active' : ''}`}
                onClick={() => {
                  setLoginTab('admin')
                  setAuthError('')
                }}
              >
                Company admin
              </button>
              <button
                type="button"
                className={`tab ${loginTab === 'team' ? 'is-active' : ''}`}
                onClick={() => {
                  setLoginTab('team')
                  setAuthError('')
                }}
              >
                Team account
              </button>
            </div>

            <form className="form-stack" onSubmit={handleSignIn}>
              {loginTab === 'admin' ? (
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
              ) : (
                <div className="field-row">
                  <label className="field">
                    <span>Company ID</span>
                    <input
                      type="text"
                      required
                      value={companyIdInput}
                      onChange={(e) => setCompanyIdInput(e.target.value)}
                    />
                  </label>
                  <label className="field">
                    <span>Username</span>
                    <input
                      type="text"
                      required
                      autoComplete="username"
                      value={teamUsernameInput}
                      onChange={(e) => setTeamUsernameInput(e.target.value)}
                    />
                  </label>
                </div>
              )}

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

              {authInfo && <p className="status-banner is-success">{authInfo}</p>}
              {authError && <p className="status-banner is-error">{authError}</p>}

              <button type="submit" className="btn btn-primary" disabled={signingIn}>
                {signingIn ? 'Signing in...' : 'Sign in'}
              </button>
            </form>

            {loginTab === 'admin' && (
              <div className="auth-links">
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => {
                    setAuthError('')
                    setAuthInfo('')
                    setAuthView('register')
                  }}
                >
                  Register new company
                </button>
                <button
                  type="button"
                  className="btn-link"
                  onClick={() => {
                    setAuthError('')
                    setAuthInfo('')
                    setAuthView('forgot')
                  }}
                >
                  Forgot password?
                </button>
              </div>
            )}
          </>
        )}

        {authView === 'register' && (
          <form className="form-stack" onSubmit={handleRegister}>
            <h2>Register Company Admin</h2>
            <label className="field">
              <span>Work Email</span>
              <input
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Password (min 8 chars, upper, lower, number, symbol)</span>
              <input
                type="password"
                required
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            {authError && <p className="status-banner is-error">{authError}</p>}
            <button type="submit" className="btn btn-primary" disabled={signingIn}>
              {signingIn ? 'Registering...' : 'Create admin account'}
            </button>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => setAuthView('login')}
            >
              Back to sign in
            </button>
          </form>
        )}

        {authView === 'confirm' && (
          <form className="form-stack" onSubmit={handleConfirmSignUp}>
            <h2>Verify Email</h2>
            <label className="field">
              <span>Verification Code</span>
              <input
                type="text"
                required
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value)}
              />
            </label>
            {authInfo && <p className="status-banner is-success">{authInfo}</p>}
            {authError && <p className="status-banner is-error">{authError}</p>}
            <button type="submit" className="btn btn-primary" disabled={signingIn}>
              {signingIn ? 'Verifying...' : 'Verify email'}
            </button>
            <button type="button" className="btn btn-small" onClick={handleResendCode}>
              Resend code
            </button>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => setAuthView('login')}
            >
              Back to sign in
            </button>
          </form>
        )}

        {authView === 'forgot' && (
          <form className="form-stack" onSubmit={handleForgotStart}>
            <h2>Reset Admin Password</h2>
            <label className="field">
              <span>Email</span>
              <input
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
              />
            </label>
            {authError && <p className="status-banner is-error">{authError}</p>}
            <button type="submit" className="btn btn-primary" disabled={signingIn}>
              {signingIn ? 'Sending...' : 'Send reset code'}
            </button>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => setAuthView('login')}
            >
              Back to sign in
            </button>
          </form>
        )}

        {authView === 'forgotConfirm' && (
          <form className="form-stack" onSubmit={handleForgotConfirm}>
            <h2>Enter Reset Code</h2>
            <label className="field">
              <span>Code</span>
              <input
                type="text"
                required
                value={verifyCode}
                onChange={(e) => setVerifyCode(e.target.value)}
              />
            </label>
            <label className="field">
              <span>New Password</span>
              <input
                type="password"
                required
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            {authInfo && <p className="status-banner is-success">{authInfo}</p>}
            {authError && <p className="status-banner is-error">{authError}</p>}
            <button type="submit" className="btn btn-primary" disabled={signingIn}>
              {signingIn ? 'Updating...' : 'Set new password'}
            </button>
            <button
              type="button"
              className="btn btn-small"
              onClick={() => setAuthView('login')}
            >
              Back to sign in
            </button>
          </form>
        )}
      </main>
    )
  }

  if (profile.role === 'kiosk') {
    return (
      <main className="kiosk-fullscreen">
        <header className="kiosk-header">
          <div className="kiosk-brand">
            <h1 className="kiosk-title">Facy Kiosk</h1>
            <p className="kiosk-subtitle">Company ID: {profile.orgId}</p>
          </div>
          <button type="button" className="btn btn-small" onClick={handleSignOut}>
            Sign out
          </button>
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
            Company ID: <strong>{profile.orgId}</strong> · {profile.role}
          </p>
        </div>
        <button type="button" className="btn btn-small" onClick={handleSignOut}>
          Sign out
        </button>
      </header>

      <nav className="tabs" aria-label="Dashboard screens">
        {isAdmin && (
          <>
            <button
              type="button"
              className={`tab ${tab === 'manual' ? 'is-active' : ''}`}
              onClick={() => switchTab('manual')}
            >
              Manual Check-In
            </button>
            <button
              type="button"
              className={`tab ${tab === 'enrol' ? 'is-active' : ''}`}
              onClick={() => switchTab('enrol')}
            >
              Enrol
            </button>
            <button
              type="button"
              className={`tab ${tab === 'accounts' ? 'is-active' : ''}`}
              onClick={() => switchTab('accounts')}
            >
              Team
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

      {isAdmin && tab === 'manual' && (
        <section className="list-section">
          <div className="list-header">
            <h2>Manual Check-In</h2>
            <button
              type="button"
              className="btn btn-small"
              disabled={loadingEmployees}
              onClick={() => fetchEmployees()}
            >
              Refresh
            </button>
          </div>
          <p className={`status-banner is-${status.tone}`} role="status" aria-live="polite">
            {status.text}
          </p>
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
                  <button
                    type="button"
                    className="btn btn-primary btn-compact"
                    disabled={busy}
                    onClick={() => handleManualMark(emp.id)}
                  >
                    Mark Present
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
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
              <h2>Enrolled Employees ({employees.length}/20)</h2>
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

      {isAdmin && tab === 'accounts' && (
        <section className="list-section">
          <div className="list-header">
            <h2>Team Accounts ({accounts.length}/5)</h2>
            <button
              type="button"
              className="btn btn-small"
              disabled={loadingAccounts}
              onClick={() => fetchAccounts()}
            >
              Refresh
            </button>
          </div>
          <p className={`status-banner is-${status.tone}`} role="status" aria-live="polite">
            {status.text}
          </p>

          <form className="form-stack" onSubmit={handleCreateAccount}>
            <div className="field-row">
              <label className="field">
                <span>Username</span>
                <input
                  type="text"
                  required
                  placeholder="frontdesk"
                  value={newAcctUsername}
                  onChange={(e) => setNewAcctUsername(e.target.value)}
                />
              </label>
              <label className="field">
                <span>Role</span>
                <select
                  value={newAcctRole}
                  onChange={(e) => setNewAcctRole(e.target.value)}
                >
                  <option value="kiosk">kiosk</option>
                  <option value="viewer">viewer</option>
                </select>
              </label>
            </div>
            <label className="field">
              <span>Password (min 8 chars, upper, lower, number, symbol)</span>
              <input
                type="password"
                required
                autoComplete="new-password"
                value={newAcctPassword}
                onChange={(e) => setNewAcctPassword(e.target.value)}
              />
            </label>
            <button
              type="submit"
              className="btn btn-primary"
              disabled={busy || accounts.length >= 5}
            >
              Create Team Account
            </button>
          </form>

          {resetTarget && (
            <form className="form-stack reset-box" onSubmit={handleResetAccountPassword}>
              <strong>Reset password for {resetTarget}</strong>
              <label className="field">
                <span>New Password</span>
                <input
                  type="password"
                  required
                  autoComplete="new-password"
                  value={resetPasswordVal}
                  onChange={(e) => setResetPasswordVal(e.target.value)}
                />
              </label>
              <div className="actions">
                <button type="submit" className="btn btn-primary" disabled={busy}>
                  Update Password
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setResetTarget('')
                    setResetPasswordVal('')
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}

          {accounts.length === 0 ? (
            <p className="empty-text">
              {loadingAccounts ? 'Loading...' : 'No team accounts yet.'}
            </p>
          ) : (
            <ul className="item-list">
              {accounts.map((acct) => (
                <li key={acct.username} className="item-row">
                  <div>
                    <strong>{acct.username}</strong>
                    <span className="item-meta">Role: {acct.role}</span>
                  </div>
                  <div className="header-actions">
                    <button
                      type="button"
                      className="btn btn-small"
                      disabled={busy}
                      onClick={() => {
                        setResetTarget(acct.username)
                        setResetPasswordVal('')
                      }}
                    >
                      Reset PW
                    </button>
                    <button
                      type="button"
                      className="btn btn-danger"
                      disabled={busy}
                      onClick={() => handleDeleteAccount(acct.username)}
                    >
                      Delete
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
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
                      {row.method === 'manual' ? ' · manual' : ''}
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
              <select value={reportEmpId} onChange={(e) => setReportEmpId(e.target.value)}>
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
                      {row.method === 'manual' ? ' · manual' : ''}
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
