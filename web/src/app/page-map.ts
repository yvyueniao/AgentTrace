// Route paths and lazy entry modules used by both the router and the preload manifest.
export const pages = {
  workspace: { capability: 'workspace.read', path: '/workspace', entry: 'app/bootstrap/workspace' },
  settings: { path: '/settings', entry: 'features/settings/settings' },
} as const
