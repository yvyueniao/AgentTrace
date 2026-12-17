export type DemoRole = 'editor' | 'viewer'
export type Capability =
  'apps.read' | 'apps.write' | 'checkup.read' | 'logs.read' | 'approvals.decide' | 'settings.write'
const grants: Record<DemoRole, readonly Capability[]> = {
  editor: ['apps.read', 'apps.write', 'checkup.read', 'logs.read', 'approvals.decide', 'settings.write'],
  viewer: ['apps.read', 'checkup.read', 'logs.read'],
}

export function createAccess(role: DemoRole) {
  return (capability: Capability) => grants[role].includes(capability)
}
