import { Suspense } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router';
import { ChatPage } from '../features/chat/ChatPage';
import { OwnerOnly, PrivateLayout } from './AppShell';
import {
  AgentPage,
  SettingsLayout,
  SettingsPage,
  MemoryPage,
  CommandCenterPage,
  OfficeOsPage,
  CascadePage,
  DailyBriefPage,
  EconomicsPage,
  RsiStudioPage,
  DecisionPage,
  ProvidersPage,
  MembersPage,
  DevicesPage,
  HistoryPage,
  PermissionsPage,
  TaskPage,
  TaskReportPage,
} from './lazyPages';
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
              <Route element={<SettingsLayout />}>
                <Route path="/settings" element={<SettingsPage />} />
                <Route path="/settings/memory" element={<MemoryPage />} />
                <Route
                  path="/settings/command-center"
                  element={
                    <OwnerOnly>
                      <CommandCenterPage />
                    </OwnerOnly>
                  }
                />
                <Route
                  path="/settings/office-os"
                  element={
                    <OwnerOnly>
                      <OfficeOsPage />
                    </OwnerOnly>
                  }
                />
                <Route
                  path="/settings/cascade"
                  element={
                    <OwnerOnly>
                      <CascadePage />
                    </OwnerOnly>
                  }
                />
                <Route
                  path="/settings/daily-brief"
                  element={
                    <OwnerOnly>
                      <DailyBriefPage />
                    </OwnerOnly>
                  }
                />
                <Route
                  path="/settings/economics"
                  element={
                    <OwnerOnly>
                      <EconomicsPage />
                    </OwnerOnly>
                  }
                />
                <Route
                  path="/settings/rsi-studio"
                  element={
                    <OwnerOnly>
                      <RsiStudioPage />
                    </OwnerOnly>
                  }
                />
                <Route
                  path="/settings/decisions"
                  element={
                    <OwnerOnly>
                      <DecisionPage />
                    </OwnerOnly>
                  }
                />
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
            </Route>
            <Route path="/index.html" element={<Navigate to="/" replace />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </Suspense>
      </BrowserRouter>
    </SessionProvider>
  );
}
