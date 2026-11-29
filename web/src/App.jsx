import { useCallback, useEffect, useRef, useState } from 'react'
import Human from '@vladmandic/human'
import { apiRequest } from './api'
import { getExistingSession, signOutUser } from './auth'
import AppShell from './components/AppShell'
import ProfileMenu from './components/ProfileMenu'
import StatusBanner from './components/StatusBanner'
import { useCamera } from './hooks/useCamera'
import { useKioskScanner } from './hooks/useKioskScanner'
import AuthScreen from './screens/AuthScreen'
import EnrolScreen from './screens/EnrolScreen'
import KioskScreen from './screens/KioskScreen'
import ManualCheckInScreen from './screens/ManualCheckInScreen'
import ReportsScreen from './screens/ReportsScreen'
import TeamAccountsScreen from './screens/TeamAccountsScreen'
import TodayScreen from './screens/TodayScreen'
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

  const [session, setSession] = useState(null)
  const [profile, setProfile] = useState(null)
  const [authChecking, setAuthChecking] = useState(true)
  const [authError, setAuthError] = useState('')
  const [profileOpen, setProfileOpen] = useState(false)

  const [tab, setTab] = useState('manual')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState({ tone: 'info', text: 'Ready.' })

  const [employees, setEmployees] = useState([])
  const [loadingEmployees, setLoadingEmployees] = useState(false)
  const [accounts, setAccounts] = useState([])
  const [loadingAccounts, setLoadingAccounts] = useState(false)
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

  const { cameraReady, cameraBlocked, setCameraBlocked } = useCamera({
    enabled: needsCamera,
    videoRef: video,
    readyMessage: tab === 'kiosk' ? 'Kiosk ready. Look at the camera.' : 'Camera ready.',
    onStatus: setStatus,
  })

  useKioskScanner({
    enabled: Boolean(session) && profile?.role === 'kiosk' && tab === 'kiosk' && cameraReady,
    token: session?.token,
    videoRef: video,
    human,
    modelsLoadedRef: modelsLoaded,
    onStatus: setStatus,
  })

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

  async function handleAuthenticated(nextSession) {
    setAuthError('')
    setSession(nextSession)
    try {
      await loadRoleAndInitialData(nextSession)
    } catch (err) {
      setSession(null)
      setProfile(null)
      throw err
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
    setAuthError('')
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
    return <AuthScreen initialError={authError} onAuthenticated={handleAuthenticated} />
  }

  if (profile.role === 'kiosk') {
    return (
      <KioskScreen
        session={session}
        profile={profile}
        profileOpen={profileOpen}
        onOpenProfile={() => setProfileOpen(true)}
        onCloseProfile={() => setProfileOpen(false)}
        onProfileUpdated={setProfile}
        onSignOut={handleSignOut}
        videoRef={video}
        cameraReady={cameraReady}
        cameraBlocked={cameraBlocked}
        status={status}
      />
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
            <ManualCheckInScreen
              employees={employees}
              loadingEmployees={loadingEmployees}
              busy={busy}
              status={status}
              onRefresh={() => fetchEmployees()}
              onMarkPresent={handleManualMark}
            />
          )}

          {tab === 'enrol' && (
            <EnrolScreen
              isAdmin={isAdmin}
              token={session.token}
              videoRef={video}
              cameraReady={cameraReady}
              cameraBlocked={cameraBlocked}
              busy={busy}
              setBusy={setBusy}
              status={status}
              setStatus={setStatus}
              onCaptureEmbedding={captureEmbedding}
              employees={employees}
              loadingEmployees={loadingEmployees}
              onRefreshEmployees={() => fetchEmployees()}
            />
          )}

          {isAdmin && tab === 'accounts' && (
            <TeamAccountsScreen
              token={session.token}
              accounts={accounts}
              loadingAccounts={loadingAccounts}
              busy={busy}
              setBusy={setBusy}
              status={status}
              setStatus={setStatus}
              onRefreshAccounts={() => fetchAccounts()}
            />
          )}

          {tab === 'today' && (
            <TodayScreen
              attendance={attendance}
              loadingAttendance={loadingAttendance}
              onRefresh={() => fetchAttendance()}
            />
          )}

          {tab === 'reports' && (
            <ReportsScreen
              employees={employees}
              reportFrom={reportFrom}
              setReportFrom={setReportFrom}
              reportTo={reportTo}
              setReportTo={setReportTo}
              reportEmpId={reportEmpId}
              setReportEmpId={setReportEmpId}
              reportRows={reportRows}
              loadingReports={loadingReports}
              status={status}
              onLoadReport={fetchReports}
            />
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
