import { useEffect, useState } from 'react'
import { apiRequest } from '../api'
import { changeUserPassword } from '../auth'
import PasswordField from './PasswordField'
import StatusBanner from './StatusBanner'

export default function ProfileMenu({
  open,
  onClose,
  session,
  profile,
  onProfileUpdated,
  onSignOut,
}) {
  const [displayName, setDisplayName] = useState(profile.displayName || '')
  const [companyName, setCompanyName] = useState(profile.companyName || '')
  const [savingNames, setSavingNames] = useState(false)

  const [showPwForm, setShowPwForm] = useState(false)
  const [oldPassword, setOldPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [savingPw, setSavingPw] = useState(false)

  const [feedback, setFeedback] = useState({ tone: 'info', text: '' })

  useEffect(() => {
    if (!open) return undefined
    function onKeyDown(e) {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [open, onClose])

  if (!open) return null

  const isAdmin = profile.role === 'admin'

  async function handleSaveNames(e) {
    e.preventDefault()
    setSavingNames(true)
    setFeedback({ tone: 'info', text: '' })
    try {
      const updated = await apiRequest('/me', session.token, {
        method: 'PATCH',
        body: JSON.stringify({
          displayName: displayName.trim(),
          companyName: companyName.trim(),
        }),
      })
      onProfileUpdated(updated)
      setFeedback({ tone: 'success', text: 'Profile updated.' })
    } catch (err) {
      setFeedback({ tone: 'error', text: err?.message || 'Unable to update profile.' })
    } finally {
      setSavingNames(false)
    }
  }

  async function handleChangePassword(e) {
    e.preventDefault()
    setSavingPw(true)
    setFeedback({ tone: 'info', text: '' })
    try {
      await changeUserPassword(oldPassword, newPassword)
      setOldPassword('')
      setNewPassword('')
      setShowPwForm(false)
      setFeedback({ tone: 'success', text: 'Password changed.' })
    } catch (err) {
      setFeedback({ tone: 'error', text: err?.message || 'Unable to change password.' })
    } finally {
      setSavingPw(false)
    }
  }

  return (
    <div className="profile-backdrop" onClick={onClose}>
      <section
        className="profile-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Account profile"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="profile-dialog-header">
          <h2>Account</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="Close profile menu"
            onClick={onClose}
          >
            <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <line x1="18" y1="6" x2="6" y2="18" />
              <line x1="6" y1="6" x2="18" y2="18" />
            </svg>
          </button>
        </div>

        <dl className="profile-meta">
          <div>
            <dt>Email / Account</dt>
            <dd>{session.email}</dd>
          </div>
          <div>
            <dt>Role</dt>
            <dd className="role-pill">{profile.role}</dd>
          </div>
          <div>
            <dt>Company ID</dt>
            <dd>{profile.orgId}</dd>
          </div>
          {profile.displayName && (
            <div>
              <dt>Display Name</dt>
              <dd>{profile.displayName}</dd>
            </div>
          )}
          {profile.companyName && (
            <div>
              <dt>Company Name</dt>
              <dd>{profile.companyName}</dd>
            </div>
          )}
        </dl>

        <StatusBanner tone={feedback.tone} text={feedback.text} />

        {isAdmin && (
          <form className="form-stack profile-section" onSubmit={handleSaveNames}>
            <h3>Company &amp; Display Name</h3>
            <div className="field">
              <label htmlFor="profile-display-name">Display Name</label>
              <input
                id="profile-display-name"
                type="text"
                maxLength={80}
                placeholder="Your name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
              />
            </div>
            <div className="field">
              <label htmlFor="profile-company-name">Company Name</label>
              <input
                id="profile-company-name"
                type="text"
                maxLength={100}
                placeholder="Your company name"
                value={companyName}
                onChange={(e) => setCompanyName(e.target.value)}
              />
            </div>
            <button type="submit" className="btn btn-primary" disabled={savingNames}>
              {savingNames ? 'Saving...' : 'Save names'}
            </button>
          </form>
        )}

        <div className="profile-section">
          {!showPwForm ? (
            <button
              type="button"
              className="btn btn-secondary btn-full"
              onClick={() => {
                setFeedback({ tone: 'info', text: '' })
                setShowPwForm(true)
              }}
            >
              Change password
            </button>
          ) : (
            <form className="form-stack" onSubmit={handleChangePassword}>
              <h3>Change Password</h3>
              <PasswordField
                label="Current Password"
                required
                autoComplete="current-password"
                value={oldPassword}
                onChange={(e) => setOldPassword(e.target.value)}
              />
              <PasswordField
                label="New Password (min 8 chars, upper, lower, number, symbol)"
                required
                minLength={8}
                autoComplete="new-password"
                value={newPassword}
                onChange={(e) => setNewPassword(e.target.value)}
              />
              <div className="actions">
                <button type="submit" className="btn btn-primary" disabled={savingPw}>
                  {savingPw ? 'Updating...' : 'Update password'}
                </button>
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    setShowPwForm(false)
                    setOldPassword('')
                    setNewPassword('')
                  }}
                >
                  Cancel
                </button>
              </div>
            </form>
          )}
        </div>

        <button type="button" className="btn btn-danger btn-full" onClick={onSignOut}>
          Sign out
        </button>
      </section>
    </div>
  )
}
