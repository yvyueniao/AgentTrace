// Route paths and lazy entry modules used by both the router and the preload manifest.
export const pages = {
  apps: { capability: 'apps.read', path: '/apps', entry: 'app/bootstrap/apps' },
  checkup: { capability: 'checkup.read', path: '/checkup', entry: 'app/bootstrap/checkup' },
  logs: { capability: 'logs.read', path: '/logs', entry: 'app/bootstrap/logs' },
  settings: { path: '/settings', entry: 'features/settings/settings' },
} as const
