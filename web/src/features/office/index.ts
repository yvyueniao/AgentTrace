import { lazy } from 'react'

// 只在这里暴露懒加载包装：apps.tsx 引用本文件时不会把 three 带进首屏。
// 注意：施工图要求 apps.tsx 使用 React.lazy(() => import(...))，直接引用 office-stage。
export const OfficeStage = lazy(() => import('./office-stage'))
