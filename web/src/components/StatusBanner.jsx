export default function StatusBanner({ tone = 'info', text }) {
  if (!text) return null
  return (
    <p className={`status-banner is-${tone}`} role="status" aria-live="polite">
      {text}
    </p>
  )
}
