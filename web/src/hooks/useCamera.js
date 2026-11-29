import { useEffect, useState } from 'react'

export function useCamera({ enabled, videoRef, readyMessage, onStatus }) {
  const [cameraReady, setCameraReady] = useState(false)
  const [cameraBlocked, setCameraBlocked] = useState(false)

  useEffect(() => {
    if (!enabled) {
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
        const el = videoRef.current
        if (el) {
          el.onloadeddata = () => {
            if (!active) return
            setCameraReady(true)
            setCameraBlocked(false)
            onStatus({ tone: 'info', text: readyMessage })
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
        onStatus({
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
  }, [enabled, videoRef, readyMessage, onStatus])

  return { cameraReady, cameraBlocked, setCameraBlocked }
}
