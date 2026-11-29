import { useState } from 'react'
import { apiRequest } from '../api'
import PasswordField from '../components/PasswordField'
import StatusBanner from '../components/StatusBanner'

export default function TeamAccountsScreen({
  token,
  accounts,
  loadingAccounts,
  busy,
  setBusy,
  status,
  setStatus,
  onRefreshAccounts,
}) {
  const [newAcctUsername, setNewAcctUsername] = useState('')
  const [newAcctRole, setNewAcctRole] = useState('kiosk')
  const [newAcctPassword, setNewAcctPassword] = useState('')
  const [resetTarget, setResetTarget] = useState('')
  const [resetPasswordVal, setResetPasswordVal] = useState('')

  async function handleCreateAccount(e) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setStatus({ tone: 'info', text: 'Creating team account...' })
    try {
      const created = await apiRequest('/accounts', token, {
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
      await onRefreshAccounts()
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
      await apiRequest(`/accounts/${encodeURIComponent(resetTarget)}/reset-password`, token, {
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
      await apiRequest(`/accounts/${encodeURIComponent(username)}`, token, {
        method: 'DELETE',
      })
      setStatus({ tone: 'success', text: `Deleted account "${username}".` })
      await onRefreshAccounts()
    } catch (err) {
      setStatus({ tone: 'error', text: err?.message || 'Failed to delete account.' })
    } finally {
      setBusy(false)
    }
  }

  return (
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
            onClick={onRefreshAccounts}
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
  )
}
