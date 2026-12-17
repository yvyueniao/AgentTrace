export type DemoRole = 'editor' | 'viewer'
export type Capability = 'workspace.read'
const grants: Record<DemoRole, readonly Capability[]> = {
  editor: ['workspace.read'],
  viewer: ['workspace.read'],
}

export function createAccess(role: DemoRole) {
  return (capability: Capability) => grants[role].includes(capability)
}
