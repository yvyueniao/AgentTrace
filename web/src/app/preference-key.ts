import { preferencePrefix } from './config'

// Preserve the original profile only for the default application.
const prefix = preferencePrefix(import.meta.env.VITE_APP_NAME)

export function preferenceKey(suffix: string) {
  return prefix + suffix
}
