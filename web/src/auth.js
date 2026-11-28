import {
  AuthenticationDetails,
  CognitoUser,
  CognitoUserPool,
} from 'amazon-cognito-identity-js'

const userPool = new CognitoUserPool({
  UserPoolId: import.meta.env.VITE_USER_POOL_ID,
  ClientId: import.meta.env.VITE_CLIENT_ID,
})

export function signInSrp(email, password) {
  return new Promise((resolve, reject) => {
    const user = new CognitoUser({
      Username: email.trim(),
      Pool: userPool,
    })
    const authDetails = new AuthenticationDetails({
      Username: email.trim(),
      Password: password,
    })

    user.authenticateUser(authDetails, {
      onSuccess(session) {
        resolve({
          token: session.getAccessToken().getJwtToken(),
          email: email.trim(),
        })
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
      resolve({
        token: session.getAccessToken().getJwtToken(),
        email: user.getUsername(),
      })
    })
  })
}

export function signOutUser() {
  const user = userPool.getCurrentUser()
  if (user) {
    user.signOut()
  }
}

