import {
  AuthenticationDetails,
  CognitoUser,
  CognitoUserAttribute,
  CognitoUserPool,
} from 'amazon-cognito-identity-js'

const userPool = new CognitoUserPool({
  UserPoolId: import.meta.env.VITE_USER_POOL_ID,
  ClientId: import.meta.env.VITE_CLIENT_ID,
})

export function buildTeamUsername(companyId, username) {
  return `${username.trim().toLowerCase()}@${companyId.trim().toLowerCase()}.facy.invalid`
}

function extractSessionInfo(session, fallbackUsername) {
  const idPayload = session.getIdToken()?.decodePayload?.() || {}
  return {
    token: session.getAccessToken().getJwtToken(),
    email: idPayload.email || fallbackUsername,
  }
}

export function signInSrp(username, password) {
  return new Promise((resolve, reject) => {
    const cleanUsername = username.trim().toLowerCase()
    const user = new CognitoUser({
      Username: cleanUsername,
      Pool: userPool,
    })
    const authDetails = new AuthenticationDetails({
      Username: cleanUsername,
      Password: password,
    })

    user.authenticateUser(authDetails, {
      onSuccess(session) {
        resolve(extractSessionInfo(session, cleanUsername))
      },
      onFailure(err) {
        reject(new Error(err?.message || 'Sign-in failed'))
      },
      newPasswordRequired() {
        reject(new Error('New password required. Set a permanent password first.'))
      },
    })
  })
}

export function signUpAdmin(email, password) {
  return new Promise((resolve, reject) => {
    const cleanEmail = email.trim().toLowerCase()
    const attrs = [new CognitoUserAttribute({ Name: 'email', Value: cleanEmail })]
    userPool.signUp(cleanEmail, password, attrs, null, (err, result) => {
      if (err) {
        reject(new Error(err?.message || 'Registration failed'))
        return
      }
      resolve({ email: cleanEmail, userConfirmed: Boolean(result?.userConfirmed) })
    })
  })
}

export function confirmAdminSignUp(email, code) {
  return new Promise((resolve, reject) => {
    const user = new CognitoUser({ Username: email.trim().toLowerCase(), Pool: userPool })
    user.confirmRegistration(code.trim(), true, (err) => {
      if (err) {
        reject(new Error(err?.message || 'Verification failed'))
        return
      }
      resolve()
    })
  })
}

export function resendAdminCode(email) {
  return new Promise((resolve, reject) => {
    const user = new CognitoUser({ Username: email.trim().toLowerCase(), Pool: userPool })
    user.resendConfirmationCode((err) => {
      if (err) {
        reject(new Error(err?.message || 'Unable to resend code'))
        return
      }
      resolve()
    })
  })
}

export function forgotAdminPassword(email) {
  return new Promise((resolve, reject) => {
    const user = new CognitoUser({ Username: email.trim().toLowerCase(), Pool: userPool })
    user.forgotPassword({
      onSuccess() {
        resolve()
      },
      onFailure(err) {
        reject(new Error(err?.message || 'Unable to start password reset'))
      },
    })
  })
}

export function confirmAdminPassword(email, code, newPassword) {
  return new Promise((resolve, reject) => {
    const user = new CognitoUser({ Username: email.trim().toLowerCase(), Pool: userPool })
    user.confirmPassword(code.trim(), newPassword, {
      onSuccess() {
        resolve()
      },
      onFailure(err) {
        reject(new Error(err?.message || 'Password reset failed'))
      },
    })
  })
}

export function changeUserPassword(oldPassword, newPassword) {
  return new Promise((resolve, reject) => {
    const user = userPool.getCurrentUser()
    if (!user) {
      reject(new Error('No active session'))
      return
    }
    user.getSession((err, session) => {
      if (err || !session || !session.isValid()) {
        reject(new Error('Session expired. Please sign in again.'))
        return
      }
      user.changePassword(oldPassword, newPassword, (changeErr) => {
        if (changeErr) {
          reject(new Error(changeErr?.message || 'Unable to change password'))
          return
        }
        resolve()
      })
    })
  })
}

export function getExistingSession() {
  return new Promise((resolve) => {
    const user = userPool.getCurrentUser()
    if (!user) {
      resolve(null)
      return
    }
    user.getSession((err, session) => {
      if (err || !session || !session.isValid()) {
        resolve(null)
        return
      }
      resolve(extractSessionInfo(session, user.getUsername()))
    })
  })
}

export function signOutUser() {
  const user = userPool.getCurrentUser()
  if (user) {
    user.signOut()
  }
}
