import { MotionConfig } from "framer-motion";
import { BrowserRouter, Navigate, Outlet, Route, Routes } from "react-router-dom";
import { DashboardProvider } from "./context/DashboardContext";
import { PreferencesProvider } from "./context/PreferencesContext";
import { AnalyticsPage } from "./pages/AnalyticsPage";
import { DashboardPage } from "./pages/DashboardPage";
import { LoginPage } from "./pages/LoginPage";
import { LogsPage } from "./pages/LogsPage";
import { OverlayPage } from "./pages/OverlayPage";
import { PublicQueuePage } from "./pages/PublicQueuePage";
import { RegisterPage } from "./pages/RegisterPage";
import { SessionsPage } from "./pages/SessionsPage";
import { SettingsPage } from "./pages/SettingsPage";

function DashboardRoutesWrapper() {
  return (
    <DashboardProvider>
      <Outlet />
    </DashboardProvider>
  );
}

export function App() {
  return (
    <MotionConfig reducedMotion="user">
      <PreferencesProvider>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="/login" element={<LoginPage />} />
            <Route path="/register" element={<RegisterPage />} />

            <Route path="/dashboard" element={<DashboardRoutesWrapper />}>
              <Route index element={<DashboardPage />} />
              <Route path="analytics" element={<AnalyticsPage />} />
              <Route path="sessions" element={<SessionsPage />} />
              <Route path="logs" element={<LogsPage />} />
              <Route path="settings" element={<SettingsPage />} />
            </Route>

            <Route path="/overlay/:overlayToken" element={<OverlayPage />} />
            <Route path="/q/:streamerSlug" element={<PublicQueuePage />} />
            <Route path="*" element={<Navigate to="/dashboard" replace />} />
          </Routes>
        </BrowserRouter>
      </PreferencesProvider>
    </MotionConfig>
  );
}

export default App;
