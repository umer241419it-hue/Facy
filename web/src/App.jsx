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
import AppShell from './components/AppShell'
import CameraView from './components/CameraView'
import PasswordField from './components/PasswordField'
import ProfileMenu from './components/ProfileMenu'
import StatusBanner from './components/StatusBanner'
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
  const [profileOpen, setProfileOpen] = useState(false)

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

  function clearAuthFields(keepEmail = false) {
    if (!keepEmail) setEmail('')
    setPassword('')
    setCompanyIdInput('')
    setTeamUsernameInput('')
    setVerifyCode('')
    setAuthError('')
    setAuthInfo('')
  }

  function switchLoginTab(nextTab) {
    setLoginTab(nextTab)
    clearAuthFields(false)
  }

  function switchAuthView(nextView, { keepEmail = false, info = '' } = {}) {
    setAuthView(nextView)
    clearAuthFields(keepEmail)
    if (info) setAuthInfo(info)
  }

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
      clearAuthFields(false)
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
        switchAuthView('login', {
          keepEmail: true,
          info: 'Account confirmed. Sign in to create your company.',
        })
      } else {
        switchAuthView('confirm', {
          keepEmail: true,
          info: 'Verification code sent to your email.',
        })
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
      switchAuthView('login', {
        keepEmail: true,
        info: 'Email verified! Sign in below to create your company.',
      })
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
      switchAuthView('forgotConfirm', {
        keepEmail: true,
        info: 'Reset code sent to your email.',
      })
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
      switchAuthView('login', {
        keepEmail: true,
        info: 'Password updated. Sign in below.',
      })
    } catch (err) {
      setAuthError(err.message)
    } finally {
      setSigningIn(false)
    }
  }

  function handleSignOut() {
    signOutUser()
    setProfileOpen(false)
    setSession(null)
    setProfile(null)
    setEmployees([])
    setAccounts([])
    setAttendance([])
    setReportRows([])
    setSamples([])
    clearAuthFields(false)
    setAuthView('login')
    setLoginTab('admin')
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
      <main className="auth-page">
        <div className="auth-card">
          <StatusBanner tone="info" text="Checking session..." />
        </div>
      </main>
    )
  }

  if (!session || !profile) {
    return (
      <main className="auth-page">
        <section className="auth-card" aria-label="Authentication">
          <header className="auth-brand">
            <img src="/favicon.svg" alt="" className="auth-logo" />
            <div>
              <h1 className="auth-title">Facy</h1>
              <p className="auth-subtitle">Attendance kiosk &amp; admin</p>
            </div>
          </header>

          {authView === 'login' && (
            <>
              <div className="tabs" role="tablist" aria-label="Sign-in type">
                <button
                  type="button"
                  role="tab"
                  aria-selected={loginTab === 'admin'}
                  className={`tab ${loginTab === 'admin' ? 'is-active' : ''}`}
                  onClick={() => switchLoginTab('admin')}
                >
                  Company admin
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={loginTab === 'team'}
                  className={`tab ${loginTab === 'team' ? 'is-active' : ''}`}
                  onClick={() => switchLoginTab('team')}
                >
                  Team account
                </button>
              </div>

              <form className="form-stack" onSubmit={handleSignIn}>
                {loginTab === 'admin' ? (
                  <div className="field">
                    <label htmlFor="login-email">Email</label>
                    <input
                      id="login-email"
                      type="email"
                      required
                      autoComplete="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                    />
                  </div>
                ) : (
                  <div className="field-row">
                    <div className="field">
                      <label htmlFor="login-company-id">Company ID</label>
                      <input
                        id="login-company-id"
                        type="text"
                        required
                        value={companyIdInput}
                        onChange={(e) => setCompanyIdInput(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="login-username">Username</label>
                      <input
                        id="login-username"
                        type="text"
                        required
                        autoComplete="username"
                        value={teamUsernameInput}
                        onChange={(e) => setTeamUsernameInput(e.target.value)}
                      />
                    </div>
                  </div>
                )}

                <PasswordField
                  label="Password"
                  required
                  autoComplete="current-password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />

                <StatusBanner tone="success" text={authInfo} />
                <StatusBanner tone="error" text={authError} />

                <button type="submit" className="btn btn-primary" disabled={signingIn}>
                  {signingIn ? 'Signing in...' : 'Sign in'}
                </button>
              </form>

              {loginTab === 'admin' && (
                <div className="auth-links">
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => switchAuthView('register')}
                  >
                    Register new company
                  </button>
                  <button
                    type="button"
                    className="btn-link"
                    onClick={() => switchAuthView('forgot')}
                  >
                    Forgot password?
                  </button>
                </div>
              )}
            </>
          )}

          {authView === 'register' && (
            <form className="form-stack" onSubmit={handleRegister}>
              <h2 className="auth-title">Register Company Admin</h2>
              <div className="field">
                <label htmlFor="reg-email">Work Email</label>
                <input
                  id="reg-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <PasswordField
                label="Password (min 8 chars, upper, lower, number, symbol)"
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <StatusBanner tone="error" text={authError} />
              <button type="submit" className="btn btn-primary" disabled={signingIn}>
                {signingIn ? 'Registering...' : 'Create admin account'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => switchAuthView('login')}
              >
                Back to sign in
              </button>
            </form>
          )}

          {authView === 'confirm' && (
            <form className="form-stack" onSubmit={handleConfirmSignUp}>
              <h2 className="auth-title">Verify Email</h2>
              <div className="field">
                <label htmlFor="confirm-code">Verification Code</label>
                <input
                  id="confirm-code"
                  type="text"
                  required
                  autoComplete="one-time-code"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value)}
                />
              </div>
              <StatusBanner tone="success" text={authInfo} />
              <StatusBanner tone="error" text={authError} />
              <button type="submit" className="btn btn-primary" disabled={signingIn}>
                {signingIn ? 'Verifying...' : 'Verify email'}
              </button>
              <button type="button" className="btn btn-secondary" onClick={handleResendCode}>
                Resend code
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => switchAuthView('login')}
              >
                Back to sign in
              </button>
            </form>
          )}

          {authView === 'forgot' && (
            <form className="form-stack" onSubmit={handleForgotStart}>
              <h2 className="auth-title">Reset Admin Password</h2>
              <div className="field">
                <label htmlFor="forgot-email">Email</label>
                <input
                  id="forgot-email"
                  type="email"
                  required
                  autoComplete="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                />
              </div>
              <StatusBanner tone="error" text={authError} />
              <button type="submit" className="btn btn-primary" disabled={signingIn}>
                {signingIn ? 'Sending...' : 'Send reset code'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => switchAuthView('login')}
              >
                Back to sign in
              </button>
            </form>
          )}

          {authView === 'forgotConfirm' && (
            <form className="form-stack" onSubmit={handleForgotConfirm}>
              <h2 className="auth-title">Enter Reset Code</h2>
              <div className="field">
                <label htmlFor="reset-code">Code</label>
                <input
                  id="reset-code"
                  type="text"
                  required
                  autoComplete="one-time-code"
                  value={verifyCode}
                  onChange={(e) => setVerifyCode(e.target.value)}
                />
              </div>
              <PasswordField
                label="New Password (min 8 chars, upper, lower, number, symbol)"
                required
                minLength={8}
                autoComplete="new-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
              />
              <StatusBanner tone="success" text={authInfo} />
              <StatusBanner tone="error" text={authError} />
              <button type="submit" className="btn btn-primary" disabled={signingIn}>
                {signingIn ? 'Updating...' : 'Set new password'}
              </button>
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => switchAuthView('login')}
              >
                Back to sign in
              </button>
            </form>
          )}
        </section>
      </main>
    )
  }

  if (profile.role === 'kiosk') {
    return (
      <div className="kiosk-fullscreen">
        <AppShell
          profile={profile}
          navItems={[]}
          activeTab="kiosk"
          onSelectTab={() => { }}
          onOpenProfile={() => setProfileOpen(true)}
          profileOpen={profileOpen}
        >
          <div className="kiosk-fullscreen-body">
            <CameraView
              videoRef={video}
              cameraReady={cameraReady}
              cameraBlocked={cameraBlocked}
            />
            <StatusBanner tone={status.tone} text={status.text} />
          </div>
        </AppShell>
        <ProfileMenu
          open={profileOpen}
          onClose={() => setProfileOpen(false)}
          session={session}
          profile={profile}
          onProfileUpdated={setProfile}
          onSignOut={handleSignOut}
        />
      </div>
    )
  }

  const isAdmin = profile.role === 'admin'
  const navItems = isAdmin
    ? [
      { id: 'manual', label: 'Manual Check-In' },
      { id: 'enrol', label: 'Enrol' },
      { id: 'accounts', label: 'Team' },
      { id: 'today', label: 'Today' },
      { id: 'reports', label: 'Reports' },
    ]
    : [
      { id: 'today', label: 'Today' },
      { id: 'enrol', label: 'Employees' },
      { id: 'reports', label: 'Reports' },
    ]

  return (
    <>
      <AppShell
        profile={profile}
        navItems={navItems}
        activeTab={tab}
        onSelectTab={switchTab}
        onOpenProfile={() => setProfileOpen(true)}
        profileOpen={profileOpen}
      >
        <div className="page-stack">
          {isAdmin && tab === 'manual' && (
            <section className="panel">
              <div className="panel-header">
                <h1>Manual Check-In</h1>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={loadingEmployees}
                  onClick={() => fetchEmployees()}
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
                            onClick={() => handleManualMark(emp.id)}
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
          )}

          {tab === 'enrol' && (
            <div className={isAdmin ? 'split-grid' : 'page-stack'}>
              {isAdmin && (
                <section className="panel">
                  <div className="panel-header">
                    <h1>Enrol Employee</h1>
                  </div>
                  <CameraView
                    videoRef={video}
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
                    onClick={() => fetchEmployees()}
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
          )}

          {isAdmin && tab === 'accounts' && (
            <div className="split-grid">
              <section className="panel">
                <div className="panel-header">
                  <h1>Create Team Account</h1>
                </div>
                <StatusBanner tone={status.tone} text={status.text} />
                <form className="form-stack" onSubmit={handleCreateAccount}>
                  <div className="field-row">
                    <div className="field">
                      <label htmlFor="acct-username">Username</label>
                      <input
                        id="acct-username"
                        type="text"
                        required
                        placeholder="frontdesk"
                        value={newAcctUsername}
                        onChange={(e) => setNewAcctUsername(e.target.value)}
                      />
                    </div>
                    <div className="field">
                      <label htmlFor="acct-role">Role</label>
                      <select
                        id="acct-role"
                        value={newAcctRole}
                        onChange={(e) => setNewAcctRole(e.target.value)}
                      >
                        <option value="kiosk">kiosk</option>
                        <option value="viewer">viewer</option>
                      </select>
                    </div>
                  </div>
                  <PasswordField
                    label="Password (min 8 chars, upper, lower, number, symbol)"
                    required
                    minLength={8}
                    autoComplete="new-password"
                    value={newAcctPassword}
                    onChange={(e) => setNewAcctPassword(e.target.value)}
                  />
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
                    <PasswordField
                      label="New Password"
                      required
                      minLength={8}
                      autoComplete="new-password"
                      value={resetPasswordVal}
                      onChange={(e) => setResetPasswordVal(e.target.value)}
                    />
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
              </section>

              <section className="panel">
                <div className="panel-header">
                  <h2>Team Accounts ({accounts.length}/5)</h2>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    disabled={loadingAccounts}
                    onClick={() => fetchAccounts()}
                  >
                    {loadingAccounts ? 'Refreshing...' : 'Refresh'}
                  </button>
                </div>
                {accounts.length === 0 ? (
                  <p className="empty-text">
                    {loadingAccounts ? 'Loading team accounts...' : 'No team accounts yet.'}
                  </p>
                ) : (
                  <table className="data-table">
                    <thead>
                      <tr>
                        <th scope="col">Username</th>
                        <th scope="col">Role</th>
                        <th scope="col">Actions</th>
                      </tr>
                    </thead>
                    <tbody>
                      {accounts.map((acct) => (
                        <tr key={acct.username}>
                          <td data-label="Username">
                            <strong>{acct.username}</strong>
                          </td>
                          <td data-label="Role">{acct.role}</td>
                          <td data-label="Actions">
                            <div className="row-actions">
                              <button
                                type="button"
                                className="btn btn-secondary"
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
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </section>
            </div>
          )}

          {tab === 'today' && (
            <section className="panel">
              <div className="panel-header">
                <h1>Today&apos;s Attendance (IST)</h1>
                <button
                  type="button"
                  className="btn btn-secondary"
                  disabled={loadingAttendance}
                  onClick={() => fetchAttendance()}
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
          )}

          {tab === 'reports' && (
            <div className="split-grid">
              <section className="panel">
                <div className="panel-header">
                  <h1>Attendance Reports</h1>
                </div>
                <form className="form-stack" onSubmit={fetchReports}>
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
          )}
        </div>
      </AppShell>

      <ProfileMenu
        open={profileOpen}
        onClose={() => setProfileOpen(false)}
        session={session}
        profile={profile}
        onProfileUpdated={setProfile}
        onSignOut={handleSignOut}
      />
    </>
  )
}
