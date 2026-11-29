import { useState } from 'react'
import {
  buildTeamUsername,
  confirmAdminPassword,
  confirmAdminSignUp,
  forgotAdminPassword,
  resendAdminCode,
  signInSrp,
  signOutUser,
  signUpAdmin,
} from '../auth'
import PasswordField from '../components/PasswordField'
import StatusBanner from '../components/StatusBanner'

export default function AuthScreen({ initialError = '', onAuthenticated }) {
  const [loginTab, setLoginTab] = useState('admin') // 'admin' | 'team'
  const [authView, setAuthView] = useState('login') // 'login' | 'register' | 'confirm' | 'forgot' | 'forgotConfirm'
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [companyIdInput, setCompanyIdInput] = useState('')
  const [teamUsernameInput, setTeamUsernameInput] = useState('')
  const [verifyCode, setVerifyCode] = useState('')
  const [signingIn, setSigningIn] = useState(false)
  const [authError, setAuthError] = useState(initialError)
  const [authInfo, setAuthInfo] = useState('')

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
      await onAuthenticated(nextSession)
    } catch (err) {
      setAuthError(err.message)
      signOutUser()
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
