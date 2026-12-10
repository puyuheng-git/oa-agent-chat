import { apiUrl } from '../shared/http'
import type { ChatDocumentItem } from './api'
import type { ArtifactFile, ArtifactKind, PendingAttachment } from './types'

export type PreviewSource = 'export' | 'upload' | 'artifact'

export interface PreviewFile {
  id: string
  name: string
  kind: ArtifactKind
  source: PreviewSource
  exportTicket?: string
  fileId?: string
  mime?: string
  sizeLabel?: string
  /** 本地面板预览用 blob:/data URL（如刚上传的图片缩略图）。 */
  localPreviewUrl?: string
  /** 下载走哪条 API；由适配函数设置，预览面板只认此字段。 */
  downloadVia?: 'export' | 'owned' | 'document'
}

export function inferPreviewKind(name: string, mime?: string): ArtifactKind {
  const m = (mime || '').toLowerCase().trim()
  if (m.startsWith('image/') || m === 'image') return 'image'
  if (m === 'application/pdf' || m === 'pdf') return 'pdf'
  if (m.includes('spreadsheet') || m === 'sheet' || m === 'xlsx') return 'xlsx'
  if (m.includes('wordprocessing') || m === 'docx') return 'docx'
  if (m === 'text/csv' || m === 'csv') return 'csv'
  if (m.startsWith('text/') || m === 'markdown') return 'markdown'
  const n = (name || '').toLowerCase()
  if (/\.(png|jpe?g|webp|gif)$/.test(n)) return 'image'
  if (/\.csv$/.test(n)) return 'csv'
  if (/\.(md|markdown|txt|json|log)$/.test(n)) return 'markdown'
  if (/\.pdf$/.test(n)) return 'pdf'
  if (/\.docx$/.test(n)) return 'docx'
  if (/\.xlsx$/.test(n)) return 'xlsx'
  return 'generic'
}

export function exportDownloadAbsoluteUrl(ticket: string, pageOrigin?: string): string {
  const path = apiUrl(`/v1/chat/exports/${encodeURIComponent(ticket)}`)
  if (/^https?:\/\//i.test(path)) return path
  const origin = pageOrigin ?? (typeof window !== 'undefined' ? window.location.origin : '')
  return `${origin}${path}`
}

export function officeOnlineViewerUrl(absoluteFileUrl: string): string {
  return `https://view.officeapps.live.com/op/view.aspx?src=${encodeURIComponent(absoluteFileUrl)}`
}

/** 微软云能否拉到该 URL（公网 HTTPS；排除本机与私网）。 */
export function isLikelyPublicHttpsUrl(url: string): boolean {
  try {
    const u = new URL(url)
    if (u.protocol !== 'https:') return false
    const host = u.hostname.toLowerCase()
    if (host === 'localhost' || host.endsWith('.local') || host.endsWith('.localhost')) return false
    if (host === '::1') return false
    if (/^(127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[0-1])\.)/.test(host)) return false
    return true
  } catch {
    return false
  }
}

/**
 * 是否走 Office Online。
 * 默认关闭：OA/内网地址微软拉不到，会报 “can't open this for you”。
 * 仅当 `VITE_ENABLE_OFFICE_ONLINE=true` 且导出绝对 URL 像公网 HTTPS 时启用。
 */
export function canUseOfficeOnline(file: PreviewFile, absoluteUrl?: string): boolean {
  if (!file.exportTicket || (file.kind !== 'docx' && file.kind !== 'xlsx')) return false
  const enabled = String(import.meta.env.VITE_ENABLE_OFFICE_ONLINE || '') === 'true'
  if (!enabled) return false
  const abs = absoluteUrl || exportDownloadAbsoluteUrl(file.exportTicket)
  return isLikelyPublicHttpsUrl(abs)
}

export function previewFromArtifact(a: ArtifactFile): PreviewFile {
  const downloadVia = a.exportTicket ? 'export' : undefined
  return {
    id: a.id,
    name: a.name,
    kind: a.kind,
    source: a.exportTicket ? 'export' : 'artifact',
    exportTicket: a.exportTicket,
    sizeLabel: a.sizeLabel,
    downloadVia,
  }
}

export function previewFromAttachment(a: PendingAttachment): PreviewFile {
  const localId = !a.id || a.id.startsWith('att_')
  return {
    id: a.id,
    name: a.name,
    kind: inferPreviewKind(a.name, a.mime),
    source: 'upload',
    fileId: localId ? undefined : a.id,
    mime: a.mime,
    localPreviewUrl: a.previewUrl,
    downloadVia: localId ? undefined : 'owned',
  }
}

export function previewFromDocument(d: ChatDocumentItem): PreviewFile {
  const origin = d.origin === 'export' ? 'export' : 'upload'
  const downloadVia = origin === 'export' && d.ticket ? 'export' : 'document'
  return {
    id: d.file_id,
    name: d.filename || '文件',
    kind: inferPreviewKind(d.filename || '', d.media_kind || undefined),
    source: origin,
    exportTicket: d.ticket || undefined,
    fileId: d.file_id,
    sizeLabel: undefined,
    downloadVia,
  }
}