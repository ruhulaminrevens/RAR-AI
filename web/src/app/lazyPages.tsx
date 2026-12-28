import { lazy } from 'react';

/**
 * Administration and settings pages load on first visit, so the shell every person downloads stays small
 * (N03 budget, docs/01_PRD.md). One import() per feature keeps each to a single chunk.
 */
export const HistoryPage = lazy(() =>
  import('../features/history/HistoryPage').then((m) => ({ default: m.HistoryPage })),
);
export const AgentPage = lazy(() => import('../features/agent').then((m) => ({ default: m.AgentPage })));
export const TaskPage = lazy(() => import('../features/agent').then((m) => ({ default: m.TaskPage })));
export const TaskReportPage = lazy(() =>
  import('../features/agent').then((m) => ({ default: m.TaskReportPage })),
);
export const DevicesPage = lazy(() =>
  import('../features/devices').then((m) => ({ default: m.DevicesPage })),
);
export const PermissionsPage = lazy(() =>
  import('../features/devices').then((m) => ({ default: m.PermissionsPage })),
);
export const MembersPage = lazy(() =>
  import('../features/members/MembersPage').then((m) => ({ default: m.MembersPage })),
);
export const ProvidersPage = lazy(() =>
  import('../features/providers/ProvidersPage').then((m) => ({ default: m.ProvidersPage })),
);
export const MemoryPage = lazy(() =>
  import('../features/memory/MemoryPage').then((m) => ({ default: m.MemoryPage })),
);
export const SettingsLayout = lazy(() =>
  import('../features/settings/SettingsLayout').then((m) => ({ default: m.SettingsLayout })),
);
export const SettingsPage = lazy(() =>
  import('../features/settings/SettingsPage').then((m) => ({ default: m.SettingsPage })),
);

export const DecisionPage = lazy(() =>
  import('../features/decisions/DecisionPage').then((m) => ({ default: m.DecisionPage })),
);

export const CommandCenterPage = lazy(() =>
  import('../features/commandCenter/CommandCenterPage').then((m) => ({
    default: m.CommandCenterPage,
  })),
);

export const OfficeOsPage = lazy(() =>
  import('../features/officeOs/OfficeOsPage').then((m) => ({
    default: m.OfficeOsPage,
  })),
);

export const CascadePage = lazy(() =>
  import('../features/cascade/CascadePage').then((m) => ({
    default: m.CascadePage,
  })),
);

export const DailyBriefPage = lazy(() =>
  import('../features/jarvis/DailyBriefPage').then((m) => ({
    default: m.DailyBriefPage,
  })),
);

export const EconomicsPage = lazy(() =>
  import('../features/economics/EconomicsPage').then((m) => ({
    default: m.EconomicsPage,
  })),
);

export const RsiStudioPage = lazy(() =>
  import('../features/rsiStudio/RsiStudioPage').then((m) => ({
    default: m.RsiStudioPage,
  })),
);
