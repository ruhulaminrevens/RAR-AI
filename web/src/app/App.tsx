import { Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { ChatPage } from '../features/chat/ChatPage';
import { HistoryPage } from '../features/history/HistoryPage';
import { MemoryPage } from '../features/memory/MemoryPage';
import { MembersPage } from '../features/members/MembersPage';
import { ProvidersPage } from '../features/providers/ProvidersPage';
import { SettingsPage } from '../features/settings/SettingsPage';
import { OwnerOnly, PrivateLayout } from './AppShell';
import { AgentPage, DevicesPage, PermissionsPage, TaskPage, TaskReportPage } from './lazyPages';
import { AccessDeniedPage, HelpPage, LandingPage, NotFoundPage } from './pages';
import { SessionProvider } from './session';

/** Client routes from docs/02_AppFlow.md. /api is never routed here (the Worker owns it). */
export function App() {
  return (
    <SessionProvider>
      <BrowserRouter>
        <Suspense fallback={null}>
          <Routes>
            <Route path="/" element={<LandingPage />} />
            <Route path="/help" element={<HelpPage />} />
            <Route path="/access-denied" element={<AccessDeniedPage />} />
            <Route element={<PrivateLayout />}>
              {/* One optional-segment route keeps the page mounted while a new chat gets its ID. */}
              <Route path="/chat/:id?" element={<ChatPage />} />
              <Route path="/history" element={<HistoryPage />} />
              <Route
                path="/agent"
                element={
                  <OwnerOnly>
                    <AgentPage />
                  </OwnerOnly>
                }
              />
              <Route
                path="/agent/tasks/:id"
                element={
                  <OwnerOnly>
                    <TaskPage />
                  </OwnerOnly>
                }
              />
              <Route
                path="/devices"
                element={
                  <OwnerOnly>
                    <DevicesPage />
                  </OwnerOnly>
                }
              />
              <Route
                path="/devices/:id/permissions"
                element={
                  <OwnerOnly>
                    <PermissionsPage />
                  </OwnerOnly>
                }
              />
              <Route
                path="/agent/tasks/:id/report"
                element={
                  <OwnerOnly>
                    <TaskReportPage />
                  </OwnerOnly>
                }
              />
              <Route path="/settings" element={<SettingsPage />} />
              <Route path="/settings/memory" element={<MemoryPage />} />
              <Route
                path="/settings/providers"
                element={
                  <OwnerOnly>
                    <ProvidersPage />
                  </OwnerOnly>
                }
              />
              <Route
                path="/settings/members"
                element={
                  <OwnerOnly>
                    <MembersPage />
                  </OwnerOnly>
                }
              />
            </Route>
            <Route path="/index.html" element={<Navigate to="/" replace />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </SessionProvider>
  );
}
