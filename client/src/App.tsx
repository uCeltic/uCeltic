import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom'
import EntryNotice from './components/EntryNotice'
import LandingPage from './pages/LandingPage'
import WorkspacePage from './pages/WorkspacePage'
import GuidePage from './pages/GuidePage'
import SearchHistoryPage from './pages/SearchHistoryPage'
import LoginPage from './pages/account/LoginPage'
import SignupPage from './pages/account/SignupPage'
import CheckEmailPage from './pages/account/CheckEmailPage'
import VerifyEmailPage from './pages/account/VerifyEmailPage'
import PasswordResetRequestPage from './pages/account/PasswordResetRequestPage'
import PasswordResetKeyPage from './pages/account/PasswordResetKeyPage'
import ProfilePage from './pages/account/ProfilePage'
import { logSessionStarted } from './api/log'
import { useAuthStore } from './store/authStore'
import { useRuntimeStore } from './store/runtimeStore'
import { getHighlight, HIGHLIGHT_PRIORITIES } from './tei/highlight'
import { useEffect, type ReactElement } from 'react'
// Register every named highlight the app paints into, in the order that decides
// which covers which where two land on the same words. The painters in
// tei/highlight.ts register their own name on first use, so this declares
// nothing they need — it puts the whole set in the registry before either
// feature runs, from the one table that names it (HIGHLIGHT_PRIORITIES).
if (typeof CSS !== "undefined" && "highlights" in CSS) {
  for (const name of Object.keys(HIGHLIGHT_PRIORITIES)) getHighlight(name);
}

/* Rounter */
function App() {
  const probeAuth = useAuthStore((s) => s.probe)
  const probeRuntime = useRuntimeStore((s) => s.probe)
  const desktopMode = useRuntimeStore((s) => s.desktopMode)
  const runtimeResolved = useRuntimeStore((s) => s.resolved)

  useEffect(() => {
    logSessionStarted({ screen: window.location.pathname })
  }, [])

  // Probe backend runtime mode first (`GET /api/health/`), then who is signed in.
  // Chaining avoids a desktop-mode flash of LandingPage and lets the local server
  // plant the CSRF cookie before any subsequent request (#229, #230).
  useEffect(() => {
    let cancelled = false
    probeRuntime().then(() => {
      if (!cancelled) {
        void probeAuth()
      }
    })
    return () => {
      cancelled = true
    }
  }, [probeRuntime, probeAuth])

  const workspaceRedirect = <Navigate to="/workspace" replace />
  const webOnlyRoute = (element: ReactElement) =>
    !runtimeResolved ? null : desktopMode ? workspaceRedirect : element

  return (
    <BrowserRouter>
      {/* At the app root, not inside a route, so it shows identically to guest and
          signed-in visitors no matter which URL they land on first (ADR-0005).
          Omitted in offline desktop mode where there is no remote study server (#230). */}
      {runtimeResolved && !desktopMode && <EntryNotice />}
      <Routes>
        <Route path="/" element={desktopMode ? workspaceRedirect : <LandingPage />} />
        <Route path="/workspace" element={<WorkspacePage />} />
        <Route path="/guide" element={<GuidePage />} />
        <Route
          path="/history"
          element={
            !runtimeResolved ? null : desktopMode ? (
              <SearchHistoryPage />
            ) : (
              <Navigate to="/account/profile" replace />
            )
          }
        />

        {/* /account/* — the paths allauth puts in its emails are fixed by the backend's
            HEADLESS_FRONTEND_URLS (#64); these routes are where those links land.
            In desktop mode, web-only auth routes redirect cleanly to /workspace and
            /account/profile redirects to /history (#230). */}
        <Route path="/account/login" element={webOnlyRoute(<LoginPage />)} />
        <Route path="/account/signup" element={webOnlyRoute(<SignupPage />)} />
        <Route path="/account/verify-email/sent" element={webOnlyRoute(<CheckEmailPage />)} />
        <Route path="/account/verify-email/:key" element={webOnlyRoute(<VerifyEmailPage />)} />
        <Route path="/account/password/reset" element={webOnlyRoute(<PasswordResetRequestPage />)} />
        <Route path="/account/password/reset/key/:key" element={webOnlyRoute(<PasswordResetKeyPage />)} />
        <Route
          path="/account/profile"
          element={
            !runtimeResolved ? null : desktopMode ? (
              <Navigate to="/history" replace />
            ) : (
              <ProfilePage />
            )
          }
        />

        <Route path="*" element={<Navigate to={desktopMode ? "/workspace" : "/"} replace />} />
      </Routes>
    </BrowserRouter>
  )
}

export default App
