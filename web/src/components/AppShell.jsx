import { useEffect, useRef, useState } from 'react'

export default function AppShell({
  profile,
  navItems,
  activeTab,
  onSelectTab,
  onOpenProfile,
  profileOpen,
  children,
}) {
  const [menuOpen, setMenuOpen] = useState(false)
  const menuBtnRef = useRef(null)

  useEffect(() => {
    if (!menuOpen) return undefined
    function onKeyDown(e) {
      if (e.key === 'Escape') {
        setMenuOpen(false)
        menuBtnRef.current?.focus()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [menuOpen])

  function handleSelect(id) {
    setMenuOpen(false)
    onSelectTab(id)
  }

  function closeDrawer() {
    setMenuOpen(false)
    menuBtnRef.current?.focus()
  }

  return (
    <div className="app-shell">
      <header className="shell-header">
        <div className="shell-header-inner">
          <div className="shell-left">
            {navItems.length > 0 && (
              <button
                ref={menuBtnRef}
                type="button"
                className="icon-btn mobile-menu-btn"
                aria-label="Open navigation menu"
                aria-expanded={menuOpen}
                aria-controls="mobile-nav-drawer"
                onClick={() => setMenuOpen(true)}
              >
                <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="3" y1="6" x2="21" y2="6" />
                  <line x1="3" y1="12" x2="21" y2="12" />
                  <line x1="3" y1="18" x2="21" y2="18" />
                </svg>
              </button>
            )}

            <div className="shell-brand">
              <img src="/favicon.svg" alt="" className="shell-logo" />
              <div className="shell-brand-text">
                <span className="shell-title">Facy</span>
                {profile.companyName && (
                  <span className="shell-org">{profile.companyName}</span>
                )}
              </div>
            </div>
          </div>

          {navItems.length > 0 && (
            <nav className="shell-nav-desktop" aria-label="Primary navigation">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-link ${activeTab === item.id ? 'is-active' : ''}`}
                  aria-current={activeTab === item.id ? 'page' : undefined}
                  onClick={() => handleSelect(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </nav>
          )}

          <div className="shell-right">
            <span className="header-org-pill">Company ID: {profile.orgId}</span>
            <button
              type="button"
              className="profile-trigger"
              aria-label="Open profile menu"
              aria-expanded={profileOpen}
              aria-haspopup="dialog"
              onClick={onOpenProfile}
            >
              <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" />
                <circle cx="12" cy="7" r="4" />
              </svg>
              <span className="profile-trigger-role">
                {profile.displayName || profile.role}
              </span>
            </button>
          </div>
        </div>
      </header>

      {menuOpen && navItems.length > 0 && (
        <div className="drawer-backdrop" onClick={closeDrawer}>
          <nav
            id="mobile-nav-drawer"
            className="shell-nav-drawer"
            aria-label="Mobile navigation"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="drawer-header">
              <div className="shell-brand">
                <img src="/favicon.svg" alt="" className="shell-logo" />
                <div className="shell-brand-text">
                  <span className="shell-title">Facy</span>
                  <span className="shell-org">Company ID: {profile.orgId}</span>
                </div>
              </div>
              <button
                type="button"
                className="icon-btn"
                aria-label="Close navigation menu"
                onClick={closeDrawer}
              >
                <svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                  <line x1="18" y1="6" x2="6" y2="18" />
                  <line x1="6" y1="6" x2="18" y2="18" />
                </svg>
              </button>
            </div>
            <div className="drawer-links">
              {navItems.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-link-mobile ${activeTab === item.id ? 'is-active' : ''}`}
                  aria-current={activeTab === item.id ? 'page' : undefined}
                  onClick={() => handleSelect(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </nav>
        </div>
      )}

      <main className="shell-main">{children}</main>
    </div>
  )
}
