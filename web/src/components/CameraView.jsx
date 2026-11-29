export default function CameraView({ videoRef, cameraReady, cameraBlocked }) {
  return (
    <div className="preview-frame">
      <video ref={videoRef} className="preview-video" autoPlay muted playsInline />
      <div className="face-guide" aria-hidden="true">
        <div className="face-guide-oval" />
      </div>
      {!cameraReady && (
        <div className="preview-overlay">
          {cameraBlocked ? 'Camera access is blocked' : 'Loading camera...'}
        </div>
      )}
    </div>
  )
}
