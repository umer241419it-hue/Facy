import AppShell from '../components/AppShell'
import CameraView from '../components/CameraView'
import ProfileMenu from '../components/ProfileMenu'
import StatusBanner from '../components/StatusBanner'

export default function KioskScreen({
  session,
  profile,
  profileOpen,
  onOpenProfile,
  onCloseProfile,
  onProfileUpdated,
  onSignOut,
  videoRef,
  cameraReady,
  cameraBlocked,
  status,
}) {
  return (
    <div className="kiosk-fullscreen">
      <AppShell
        profile={profile}
        navItems={[]}
        activeTab="kiosk"
        onSelectTab={() => {}}
        onOpenProfile={onOpenProfile}
        profileOpen={profileOpen}
      >
        <div className="kiosk-fullscreen-body">
          <CameraView
            videoRef={videoRef}
            cameraReady={cameraReady}
            cameraBlocked={cameraBlocked}
          />
          <StatusBanner tone={status.tone} text={status.text} />
        </div>
      </AppShell>
      <ProfileMenu
        open={profileOpen}
        onClose={onCloseProfile}
        session={session}
        profile={profile}
        onProfileUpdated={onProfileUpdated}
        onSignOut={onSignOut}
      />
    </div>
  )
}
