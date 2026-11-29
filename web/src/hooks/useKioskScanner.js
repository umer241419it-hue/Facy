import { useEffect, useRef } from 'react'
import { apiRequest } from '../api'

export function useKioskScanner({
  enabled,
  token,
  videoRef,
  human,
  modelsLoadedRef,
  onStatus,
}) {
  const kioskState = useRef({
    steadyCount: 0,
    checkedInThisPresence: false,
    lastRequestAt: 0,
    inFlight: false,
  })

  useEffect(() => {
    if (!enabled || !token) {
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
        onStatus({ tone: 'info', text: 'Paused while tab is hidden.' })
        timerId = window.setTimeout(tick, 500)
        return
      }

      const el = videoRef.current
      if (!el || kioskState.current.inFlight) {
        timerId = window.setTimeout(tick, 350)
        return
      }

      try {
        const { face } = await human.detect(el)
        modelsLoadedRef.current = true
        if (cancelled) return

        if (face.length === 0) {
          kioskState.current.steadyCount = 0
          kioskState.current.checkedInThisPresence = false
          onStatus({ tone: 'info', text: 'Kiosk ready. Look at the camera.' })
        } else if (face.length > 1) {
          kioskState.current.steadyCount = 0
          onStatus({ tone: 'warn', text: 'Show only one face.' })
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
            onStatus({ tone: 'info', text: 'Checking in...' })

            const res = await apiRequest('/attendance/recognize', token, {
              method: 'POST',
              body: JSON.stringify({ embedding: Array.from(face[0].embedding) }),
            })

            if (!cancelled) {
              if (res.status === 'marked') {
                onStatus({
                  tone: 'success',
                  text: `Marked: ${res.name} (${res.employeeCode}) at ${res.time}`,
                })
              } else if (res.status === 'already_marked') {
                onStatus({
                  tone: 'warn',
                  text: `${res.name} (${res.employeeCode}): already marked today`,
                })
              } else {
                onStatus({ tone: 'warn', text: 'Face not recognized.' })
              }
            }
            kioskState.current.inFlight = false
          }
        }
      } catch (err) {
        kioskState.current.inFlight = false
        if (!cancelled) {
          onStatus({ tone: 'error', text: err?.message || 'Kiosk scan error.' })
        }
      }

      if (!cancelled) {
        timerId = window.setTimeout(tick, 350)
      }
    }

    function handleVisibility() {
      if (document.visibilityState === 'hidden') {
        kioskState.current.steadyCount = 0
        onStatus({ tone: 'info', text: 'Paused while tab is hidden.' })
      } else {
        onStatus({ tone: 'info', text: 'Kiosk ready. Look at the camera.' })
      }
    }

    document.addEventListener('visibilitychange', handleVisibility)
    timerId = window.setTimeout(tick, 350)

    return () => {
      cancelled = true
      if (timerId !== null) window.clearTimeout(timerId)
      document.removeEventListener('visibilitychange', handleVisibility)
    }
  }, [enabled, token, videoRef, human, modelsLoadedRef, onStatus])
}
