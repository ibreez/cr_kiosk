import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckSquare,
  Edit3,
  Film,
  Image as ImageIcon,
  RefreshCw,
  Search,
  Square,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { useAuth } from '../../context/AuthContext';
import {
  cn,
  extractMediaFileMetadata,
  formatBytes,
  formatDuration,
} from '../../lib/utils';
import type { MediaAsset } from '../../types/signage';
import {
  Button,
  Card,
  ConfirmDialog,
  EmptyState,
  Input,
  Modal,
  Select,
} from '../ui/Primitives';

const CATEGORIES = ['Promotions', 'Breakfast', 'Lunch', 'Dinner', 'Beverages', 'Desserts', 'Events'];

export const MediaLibraryView: React.FC<{
  onToast: (msg: string, tone?: 'success' | 'error' | 'info') => void;
}> = ({ onToast }) => {
  const { apiFetch, getIdToken } = useAuth();
  const [items, setItems] = useState<MediaAsset[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterType, setFilterType] = useState<'all' | 'image' | 'video'>('all');
  const [filterCategory, setFilterCategory] = useState('all');
  const [uploadCategory, setUploadCategory] = useState('Promotions');
  const [dragActive, setDragActive] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  const [previewItem, setPreviewItem] = useState<MediaAsset | null>(null);
  const [editingItem, setEditingItem] = useState<MediaAsset | null>(null);
  const [editTitle, setEditTitle] = useState('');
  const [editCategory, setEditCategory] = useState('Promotions');
  const [deleteTarget, setDeleteTarget] = useState<MediaAsset | null>(null);
  const [bulkDeleteOpen, setBulkDeleteOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [storageWarning, setStorageWarning] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const replaceInputRef = useRef<HTMLInputElement | null>(null);
  const [replaceTargetId, setReplaceTargetId] = useState<string | null>(null);

  const loadMedia = useCallback(async () => {
    try {
      setLoading(true);
      const params = new URLSearchParams();
      if (search.trim()) params.set('search', search.trim());
      if (filterType !== 'all') params.set('mediaType', filterType);
      if (filterCategory !== 'all') params.set('category', filterCategory);

      const res = await apiFetch<{ items: MediaAsset[]; storageWarning?: string | null }>(
        `/api/admin/media?${params.toString()}`
      );
      setItems(res.items);
      setStorageWarning(res.storageWarning || null);
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load media library', 'error');
    } finally {
      setLoading(false);
    }
  }, [apiFetch, filterCategory, filterType, onToast, search]);

  useEffect(() => {
    loadMedia();
  }, [loadMedia]);

  const handleUploadFiles = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    if (storageWarning) {
      onToast(storageWarning, 'error');
      return;
    }

    const allowedExt = /\.(mp4|webm|jpe?g|png|webp)$/i;
    for (const f of files) {
      if (!allowedExt.test(f.name)) {
        onToast(`Unsupported file "${f.name}". Allowed: MP4, WebM, JPG, JPEG, PNG, WebP.`, 'error');
        return;
      }
    }

    setUploading(true);
    setUploadProgress(5);

    try {
      const token = await getIdToken();
      if (!token) throw new Error('Authentication required');

      const directFiles: File[] = [];
      const multipartFiles: File[] = [];
      for (const f of files) {
        if (f.size > 4 * 1024 * 1024) {
          directFiles.push(f);
        } else {
          multipartFiles.push(f);
        }
      }

      // Upload >4MB files directly via presigned R2/S3 URLs when configured (bypasses serverless 6MB limit)
      for (const file of directFiles) {
        const extracted = await extractMediaFileMetadata(file);
        const presign = await apiFetch<{
          mode: 'presigned' | 'multipart';
          assetId?: string;
          storageKey?: string;
          uploadUrl?: string;
          thumbnailKey?: string | null;
          thumbnailUploadUrl?: string | null;
        }>('/api/admin/media/presign', {
          method: 'POST',
          body: JSON.stringify({
            filename: file.name,
            mimeType: file.type || 'application/octet-stream',
            fileSizeBytes: file.size,
            hasThumbnail: Boolean(extracted.thumbnailBlob),
          }),
        });

        if (presign.mode !== 'presigned' || !presign.uploadUrl || !presign.assetId || !presign.storageKey) {
          // Fall back to multipart if R2/S3 isn't configured (works on Node server, warns if Netlify rejects >6MB)
          multipartFiles.push(file);
          continue;
        }

        const buf = await file.arrayBuffer();
        const digest = await crypto.subtle.digest('SHA-256', buf);
        const checksumSha256 = Array.from(new Uint8Array(digest))
          .map((b) => b.toString(16).padStart(2, '0'))
          .join('');

        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('PUT', presign.uploadUrl!);
          xhr.setRequestHeader('Content-Type', file.type || 'application/octet-stream');
          xhr.upload.onprogress = (evt) => {
            if (evt.lengthComputable) {
              setUploadProgress(Math.max(10, Math.round((evt.loaded / evt.total) * 90)));
            }
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) resolve();
            else reject(new Error(`Direct storage upload failed (${xhr.status})`));
          };
          xhr.onerror = () =>
            reject(
              new Error(
                'Direct storage upload was blocked. Ensure PUT CORS is enabled on your R2/S3 bucket for this domain.'
              )
            );
          xhr.send(file);
        });

        if (extracted.thumbnailBlob && presign.thumbnailUploadUrl) {
          await fetch(presign.thumbnailUploadUrl, {
            method: 'PUT',
            headers: { 'Content-Type': 'image/jpeg' },
            body: extracted.thumbnailBlob,
          });
        }

        await apiFetch('/api/admin/media/complete', {
          method: 'POST',
          body: JSON.stringify({
            assetId: presign.assetId,
            storageKey: presign.storageKey,
            thumbnailKey: presign.thumbnailKey || null,
            originalFilename: file.name,
            mimeType: file.type || 'application/octet-stream',
            title: file.name.replace(/\.[^.]+$/, ''),
            category: uploadCategory,
            width: extracted.width,
            height: extracted.height,
            durationSec: extracted.durationSec,
            checksumSha256,
          }),
        });
      }

      if (multipartFiles.length > 0) {
        const formData = new FormData();
        formData.append('category', uploadCategory);
        const metadataArray = [];

        for (const file of multipartFiles) {
          const extracted = await extractMediaFileMetadata(file);
          formData.append('files', file);
          if (extracted.thumbnailBlob) {
            formData.append('thumbnails', extracted.thumbnailBlob, `${file.name}.jpg`);
          }
          metadataArray.push({
            title: file.name.replace(/\.[^.]+$/, ''),
            category: uploadCategory,
            width: extracted.width,
            height: extracted.height,
            durationSec: extracted.durationSec,
            hasThumbnail: Boolean(extracted.thumbnailBlob),
          });
        }

        formData.append('metadata', JSON.stringify(metadataArray));

        await new Promise<void>((resolve, reject) => {
          const xhr = new XMLHttpRequest();
          xhr.open('POST', '/api/admin/media');
          xhr.setRequestHeader('Authorization', `Bearer ${token}`);
          xhr.upload.onprogress = (evt) => {
            if (evt.lengthComputable) {
              setUploadProgress(Math.max(10, Math.round((evt.loaded / evt.total) * 100)));
            }
          };
          xhr.onload = () => {
            if (xhr.status >= 200 && xhr.status < 300) {
              resolve();
            } else if (xhr.status === 413) {
              reject(
                new Error(
                  'Upload exceeds the serverless 6 MB limit. Configure Cloudflare R2 or S3 storage for large videos.'
                )
              );
            } else {
              try {
                const err = JSON.parse(xhr.responseText);
                reject(new Error(err.error || `Upload failed (${xhr.status})`));
              } catch {
                reject(new Error(`Upload failed (${xhr.status})`));
              }
            }
          };
          xhr.onerror = () => reject(new Error('Network error while uploading media'));
          xhr.send(formData);
        });
      }

      onToast(`Uploaded ${files.length} media file(s).`, 'success');
      await loadMedia();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Media upload failed', 'error');
    } finally {
      setUploading(false);
      setUploadProgress(0);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  };

  const handleReplaceFile = async (file: File) => {
    if (!replaceTargetId) return;
    setBusy(true);
    try {
      const token = await getIdToken();
      if (!token) throw new Error('Authentication required');
      const extracted = await extractMediaFileMetadata(file);
      const formData = new FormData();
      formData.append('file', file);
      if (extracted.thumbnailBlob) {
        formData.append('thumbnail', extracted.thumbnailBlob, `${file.name}.jpg`);
      }
      if (extracted.width) formData.append('width', String(extracted.width));
      if (extracted.height) formData.append('height', String(extracted.height));
      if (extracted.durationSec) formData.append('durationSec', String(extracted.durationSec));

      const res = await fetch(`/api/admin/media/${replaceTargetId}/replace`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}` },
        body: formData,
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Replacement failed');

      onToast('Media file replaced and linked playlists versioned.', 'success');
      await loadMedia();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Replace failed', 'error');
    } finally {
      setBusy(false);
      setReplaceTargetId(null);
      if (replaceInputRef.current) replaceInputRef.current.value = '';
    }
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem) return;
    setBusy(true);
    try {
      await apiFetch(`/api/admin/media/${editingItem.id}`, {
        method: 'PATCH',
        body: JSON.stringify({ title: editTitle, category: editCategory }),
      });
      onToast('Media details updated.', 'success');
      setEditingItem(null);
      await loadMedia();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Update failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setBusy(true);
    try {
      await apiFetch(`/api/admin/media/${deleteTarget.id}`, { method: 'DELETE' });
      onToast('Media deleted.', 'success');
      setDeleteTarget(null);
      selectedIds.delete(deleteTarget.id);
      setSelectedIds(new Set(selectedIds));
      await loadMedia();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleBulkDelete = async () => {
    setBusy(true);
    try {
      await apiFetch('/api/admin/media/bulk-delete', {
        method: 'POST',
        body: JSON.stringify({ ids: Array.from(selectedIds) }),
      });
      onToast(`Deleted ${selectedIds.size} media item(s).`, 'success');
      setSelectedIds(new Set());
      setBulkDeleteOpen(false);
      await loadMedia();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Bulk delete failed', 'error');
    } finally {
      setBusy(false);
    }
  };

  const handleBulkCategorize = async (category: string) => {
    if (!category || selectedIds.size === 0) return;
    try {
      await apiFetch('/api/admin/media/bulk-category', {
        method: 'POST',
        body: JSON.stringify({ ids: Array.from(selectedIds), category }),
      });
      onToast(`Updated category to ${category} for ${selectedIds.size} item(s).`, 'success');
      setSelectedIds(new Set());
      await loadMedia();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Bulk categorize failed', 'error');
    }
  };

  const toggleSelect = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  const toggleSelectAll = () => {
    if (selectedIds.size === items.length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(items.map((i) => i.id)));
    }
  };

  return (
    <div className="space-y-6">
      {/* Drag & Drop Upload Zone */}
      <Card
        className={cn(
          'p-5 transition-colors',
          dragActive ? 'border-blue-600 bg-blue-50/40' : 'border-zinc-200/90 bg-white'
        )}
      >
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDragActive(true);
          }}
          onDragLeave={() => setDragActive(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDragActive(false);
            if (e.dataTransfer.files?.length) {
              handleUploadFiles(e.dataTransfer.files);
            }
          }}
          className="flex flex-col items-center justify-between gap-4 rounded-xl border border-dashed border-zinc-300/90 bg-zinc-50/70 p-6 sm:flex-row"
        >
          <div className="flex items-center gap-4">
            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-blue-600 text-white shadow-xs">
              <UploadCloud className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-sm font-semibold text-zinc-900">
                Upload Restaurant Photos & Promotional Videos
              </h2>
              <p className="mt-0.5 text-xs text-zinc-500">
                Drag and drop multiple MP4, WebM, JPG, JPEG, PNG, or WebP files here. Thumbnails and
                video duration are extracted automatically.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <Select
              value={uploadCategory}
              onChange={(e) => setUploadCategory(e.target.value)}
              className="w-36"
              aria-label="Default upload category"
            >
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              accept="video/mp4,video/webm,image/jpeg,image/png,image/webp"
              className="hidden"
              onChange={(e) => {
                if (e.target.files?.length) handleUploadFiles(e.target.files);
              }}
            />
            <Button
              type="button"
              variant="primary"
              disabled={uploading}
              onClick={() => fileInputRef.current?.click()}
            >
              {uploading ? `Uploading ${uploadProgress}%` : 'Choose Files'}
            </Button>
          </div>
        </div>

        {storageWarning && (
          <div className="mt-4 flex items-start gap-2.5 rounded-xl border border-amber-300 bg-amber-50 px-3.5 py-2.5 text-xs text-amber-900">
            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" />
            <div>
              <p className="font-semibold">Cloud Storage Configuration Required</p>
              <p className="mt-0.5 text-amber-800">{storageWarning}</p>
            </div>
          </div>
        )}

        {uploading && (
          <div className="mt-4">
            <div className="flex items-center justify-between text-xs text-zinc-600 mb-1.5">
              <span>Uploading and indexing media assets...</span>
              <span className="font-mono tabular-nums">{uploadProgress}%</span>
            </div>
            <div className="h-2 w-full overflow-hidden rounded-full bg-zinc-200">
              <div
                className="h-full bg-blue-600 transition-all duration-150"
                style={{ width: `${uploadProgress}%` }}
              />
            </div>
          </div>
        )}
      </Card>

      {/* Search, Filter & Bulk Actions Bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-[260px]">
          <div className="relative flex-1 min-w-[200px] max-w-sm">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-400" />
            <Input
              placeholder="Search title, filename, category..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="pl-9.5"
            />
          </div>
          <div className="flex items-center gap-1 rounded-xl border border-zinc-200/80 bg-zinc-100/80 p-1">
            {(['all', 'image', 'video'] as const).map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => setFilterType(t)}
                className={cn(
                  'rounded-lg px-3 py-1 text-xs font-medium transition-colors cursor-pointer whitespace-nowrap',
                  filterType === t
                    ? 'bg-white text-zinc-900 shadow-2xs'
                    : 'text-zinc-600 hover:text-zinc-900'
                )}
              >
                {t === 'all' ? 'All Media' : t === 'image' ? 'Images' : 'Videos'}
              </button>
            ))}
          </div>
          <Select
            value={filterCategory}
            onChange={(e) => setFilterCategory(e.target.value)}
            className="w-40"
            aria-label="Filter by category"
          >
            <option value="all">All Categories</option>
            {CATEGORIES.map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </div>

        <div className="flex items-center gap-2">
          {items.length > 0 && (
            <Button type="button" variant="outline" size="sm" onClick={toggleSelectAll}>
              {selectedIds.size === items.length ? (
                <CheckSquare className="h-3.5 w-3.5 text-blue-600" />
              ) : (
                <Square className="h-3.5 w-3.5" />
              )}
              {selectedIds.size > 0 ? `${selectedIds.size} Selected` : 'Select All'}
            </Button>
          )}
          {selectedIds.size > 0 && (
            <>
              <Select
                defaultValue=""
                onChange={(e) => {
                  if (e.target.value) handleBulkCategorize(e.target.value);
                  e.target.value = '';
                }}
                className="w-40 text-xs py-1.5"
                aria-label="Bulk assign category"
              >
                <option value="" disabled>
                  Move to Category...
                </option>
                {CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </Select>
              <Button
                type="button"
                variant="danger"
                size="sm"
                onClick={() => setBulkDeleteOpen(true)}
              >
                <Trash2 className="h-3.5 w-3.5" />
                Delete ({selectedIds.size})
              </Button>
            </>
          )}
        </div>
      </div>

      {/* Hidden Replacement File Input */}
      <input
        ref={replaceInputRef}
        type="file"
        accept="video/mp4,video/webm,image/jpeg,image/png,image/webp"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) handleReplaceFile(f);
        }}
      />

      {/* Media Grid */}
      {loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {Array.from({ length: 8 }).map((_, idx) => (
            <div key={idx} className="h-60 animate-pulse rounded-2xl border border-zinc-200 bg-white" />
          ))}
        </div>
      ) : items.length === 0 ? (
        <EmptyState
          icon={<ImageIcon className="h-6 w-6" />}
          title="No media assets found"
          description="Upload restaurant photography or promotional MP4 videos above to start building your kiosk playlists."
          action={
            <Button variant="primary" size="sm" onClick={() => fileInputRef.current?.click()}>
              Upload First Asset
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {items.map((item) => {
            const selected = selectedIds.has(item.id);
            return (
              <Card
                key={item.id}
                className={cn(
                  'overflow-hidden flex flex-col transition-colors',
                  selected
                    ? 'border-blue-600 ring-2 ring-blue-600/20'
                    : 'border-zinc-200/90 hover:border-zinc-300'
                )}
              >
                <div
                  className="relative aspect-video bg-zinc-950 cursor-pointer group overflow-hidden"
                  onClick={() => setPreviewItem(item)}
                >
                  {item.thumbnailUrl || item.mediaType === 'image' ? (
                    <img
                      src={item.thumbnailUrl || item.previewUrl}
                      alt={item.title}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-zinc-500">
                      <Film className="h-8 w-8" />
                    </div>
                  )}

                  <div className="absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/35 to-transparent px-3 py-2 flex items-center justify-between text-[11px] font-mono text-white">
                    <span>{item.mediaType.toUpperCase()}</span>
                    {item.mediaType === 'video' && (
                      <span className="tabular-nums">{formatDuration(item.durationSec)}</span>
                    )}
                  </div>

                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSelect(item.id);
                    }}
                    aria-label={`Select ${item.title}`}
                    className="absolute left-2.5 top-2.5 rounded-lg bg-zinc-950/75 p-1.5 text-white hover:bg-zinc-950 transition-colors cursor-pointer"
                  >
                    {selected ? (
                      <CheckSquare className="h-4 w-4 text-blue-400" />
                    ) : (
                      <Square className="h-4 w-4" />
                    )}
                  </button>
                </div>

                <div className="flex flex-1 flex-col justify-between p-4">
                  <div>
                    <h3
                      className="truncate text-sm font-semibold text-zinc-900 cursor-pointer hover:text-blue-600 transition-colors"
                      onClick={() => setPreviewItem(item)}
                    >
                      {item.title}
                    </h3>
                    <p className="mt-1 text-xs text-zinc-500 tabular-nums">
                      {item.category} · {formatBytes(item.fileSizeBytes)}
                      {item.width && item.height ? ` · ${item.width}×${item.height}` : ''}
                    </p>
                  </div>

                  <div className="mt-3 flex items-center justify-between border-t border-zinc-100 pt-3">
                    <div className="flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => {
                          setEditingItem(item);
                          setEditTitle(item.title);
                          setEditCategory(item.category);
                        }}
                        className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 transition-colors cursor-pointer"
                        title="Rename or recategorize"
                        aria-label="Edit media"
                      >
                        <Edit3 className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setReplaceTargetId(item.id);
                          replaceInputRef.current?.click();
                        }}
                        className="rounded-lg p-1.5 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 transition-colors cursor-pointer"
                        title="Replace media file"
                        aria-label="Replace media file"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={() => setDeleteTarget(item)}
                      className="rounded-lg p-1.5 text-zinc-500 hover:bg-rose-50 hover:text-rose-600 transition-colors cursor-pointer"
                      title="Delete media"
                      aria-label="Delete media"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Preview Modal */}
      <Modal
        open={Boolean(previewItem)}
        onClose={() => setPreviewItem(null)}
        title={previewItem?.title || ''}
        subtitle={
          previewItem
            ? `${previewItem.originalFilename} · ${formatBytes(previewItem.fileSizeBytes)}${
                previewItem.width && previewItem.height
                  ? ` · ${previewItem.width}×${previewItem.height}`
                  : ''
              }`
            : ''
        }
        maxWidth="max-w-3xl"
      >
        {previewItem && (
          <div className="space-y-4">
            <div className="overflow-hidden rounded-xl bg-zinc-950 flex items-center justify-center max-h-[65vh]">
              {previewItem.mediaType === 'video' ? (
                <video
                  src={previewItem.previewUrl}
                  controls
                  autoPlay
                  className="max-h-[65vh] w-full"
                />
              ) : (
                <img
                  src={previewItem.previewUrl}
                  alt={previewItem.title}
                  referrerPolicy="no-referrer"
                  className="max-h-[65vh] w-auto object-contain"
                />
              )}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-500">
              <span>Category: {previewItem.category}</span>
              <span className="font-mono">SHA-256: {previewItem.checksumSha256.slice(0, 16)}…</span>
            </div>
          </div>
        )}
      </Modal>

      {/* Edit Modal */}
      <Modal
        open={Boolean(editingItem)}
        onClose={() => setEditingItem(null)}
        title="Edit Media Details"
      >
        <form onSubmit={handleSaveEdit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">Title</label>
            <Input
              value={editTitle}
              onChange={(e) => setEditTitle(e.target.value)}
              required
              maxLength={160}
            />
          </div>
          <div>
            <label className="block text-xs font-medium text-zinc-700 mb-1">Category</label>
            <Select value={editCategory} onChange={(e) => setEditCategory(e.target.value)}>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setEditingItem(null)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary" disabled={busy}>
              {busy ? 'Saving...' : 'Save Changes'}
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Delete Media Asset"
        description={`Remove "${deleteTarget?.title}" from the library and any playlists using it? This action cannot be undone.`}
        confirmLabel="Delete Asset"
        busy={busy}
        onConfirm={handleDelete}
        onCancel={() => setDeleteTarget(null)}
      />

      <ConfirmDialog
        open={bulkDeleteOpen}
        title="Delete Selected Media"
        description={`Permanently delete ${selectedIds.size} selected media asset(s) from storage and remove them from playlists?`}
        confirmLabel="Delete Selected"
        busy={busy}
        onConfirm={handleBulkDelete}
        onCancel={() => setBulkDeleteOpen(false)}
      />
    </div>
  );
};
