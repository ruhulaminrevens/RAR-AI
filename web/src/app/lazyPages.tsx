import { lazy } from 'react';

/**
 * Owner-only pages load on first visit, so the shell every person downloads stays small
 * (N03 budget, docs/01_PRD.md). One import() per feature keeps each to a single chunk.
 */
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
