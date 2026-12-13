'use client'

import { type FC, type DragEvent, useEffect, useRef, useState } from 'react'
import type { BlockData, BlockTypeImage } from '#cms/lib/blocks/declarations.ts'
import type {
  AssetImageContent,
  AssetOutputFormat,
  AssetResolution,
} from '#cms/services/AssetStore.ts'
import type { Translations } from '#cms/services/LocalizationStore.ts'
import { LocalizableField } from '#cms/screens/Manage/LocalizableField.tsx'
import { SegmentedControl } from '#cms/components/SegmentedControl/SegmentedControl.tsx'
import { FilenameField } from './FilenameField.tsx'
import { usePastedFile } from './usePastedFile.ts'
import { getAssetUrl } from '#cms/lib/getAssetUrl.ts'
import { formatSize } from '#cms/utils/formatSize.ts'
import { updateAssetContent } from './actions.ts'
import { handleServerResult } from '#cms/lib/serverActions.ts'
import { useToast } from '#cms/components/Toast/Toast.tsx'
import { useWithProgress } from '#cms/components/ProgressOverlay/ProgressOverlay.tsx'
import { extractErrorMessage } from '#cms/utils/extractErrorMessage.ts'

const RESOLUTIONS: AssetResolution[] = ['@1x', '@2x', '@3x']

type FormatType = AssetOutputFormat['type']
const FORMATS: FormatType[] = ['original', 'gif', 'png8', 'png24', 'jpeg', 'webp']
const QUALITIES = [60, 70, 75, 85, 100] as const
const DEFAULT_QUALITY = 75

const hasQuality = (f: AssetOutputFormat): f is Extract<AssetOutputFormat, { quality: number }> =>
  f.type === 'jpeg' || f.type === 'webp'

const defaultFormatFor = (type: FormatType): AssetOutputFormat => {
  if (type === 'jpeg' || type === 'webp') return { type, quality: DEFAULT_QUALITY }
  return { type }
}

type ImageBlockEditProps = {
  block: BlockData & { content: BlockTypeImage }
  content: AssetImageContent | null
  size: number | null
  // the asset's filename, which a download is saved as
  filename: string | null
  onChange: (block: BlockData) => void
  translations: Translations
  onTranslationsChange: (translations: Translations) => void
}

export const ImageBlockEdit: FC<ImageBlockEditProps> = ({
  block,
  content,
  size,
  filename,
  onChange,
  translations,
  onTranslationsChange,
}) => {
  const [dragging, setDragging] = useState(false)
  // the pending file's own preview, made anew when another file is dropped
  const [objectUrl, setObjectUrl] = useState<string | null>(null)
  const [naturalDims, setNaturalDims] = useState<{ width: number; height: number } | null>(null)
  const [resolution, setResolution] = useState<AssetResolution>(
    block.content.pendingResolution ?? content?.resolution ?? '@1x',
  )
  const [format, setFormat] = useState<AssetOutputFormat>(
    block.content.pendingOutputAs ?? content?.output_as ?? { type: 'original' },
  )
  const initialMaxSize = block.content.pendingMaxSize ?? content?.maxSize ?? null
  const [maxSize, setMaxSize] = useState<{ width: number; height: number } | null>(initialMaxSize)
  const [maxWidthInput, setMaxWidthInput] = useState<string>(
    initialMaxSize ? String(initialMaxSize.width) : '',
  )
  const [maxHeightInput, setMaxHeightInput] = useState<string>(
    initialMaxSize ? String(initialMaxSize.height) : '',
  )
  const inputRef = useRef<HTMLInputElement>(null)
  const withProgress = useWithProgress()
  const showToast = useToast()

  useEffect(() => {
    const file = block.content.pendingFile
    if (!file) return
    const url = URL.createObjectURL(file)
    setObjectUrl(url)
    return () => URL.revokeObjectURL(url)
  }, [block.content.pendingFile])

  useEffect(() => {
    const file = block.content.pendingFile
    if (!file) return
    let cancelled = false
    createImageBitmap(file).then(
      (bmp) => {
        if (!cancelled) setNaturalDims({ width: bmp.width, height: bmp.height })
        bmp.close()
      },
      () => {},
    )
    return () => {
      cancelled = true
    }
  }, [block.content.pendingFile])

  const update = (patch: Partial<BlockTypeImage>) => {
    onChange({ ...block, content: { ...block.content, ...patch } })
  }

  // Another file takes the place of the image in the same block: its id, which
  // the alt's translations are under, its alt, key and attributes stay, and the
  // settings shown are the ones its asset is uploaded with, under the file's own
  // name. The file is a new asset; the old one goes once nothing uses it.
  const handleFile = (file: File) => {
    update({
      assetId: '',
      pendingFile: file,
      pendingFilename: undefined,
      pendingResolution: resolution,
      pendingOutputAs: format,
      pendingMaxSize: maxSize ?? undefined,
    })
  }

  usePastedFile(inputRef, handleFile, (file) => file.type.startsWith('image/'))

  const persistContent = (next: {
    resolution: AssetResolution
    output_as: AssetOutputFormat
    maxSize: { width: number; height: number } | null
  }) => {
    if (block.content.pendingFile) {
      update({
        pendingResolution: next.resolution,
        pendingOutputAs: next.output_as,
        pendingMaxSize: next.maxSize ?? undefined,
      })
      return
    }
    if (!block.content.assetId) return
    withProgress(async () => {
      try {
        handleServerResult(
          await updateAssetContent(block.content.assetId, {
            resolution: next.resolution,
            output_as: next.output_as,
            maxSize: next.maxSize,
          }),
        )
      } catch (e) {
        showToast('error', extractErrorMessage(e), { timeout: 3000 })
      }
    })
  }

  const displayDims =
    naturalDims ??
    (content?.width && content?.height ? { width: content.width, height: content.height } : null)

  const handleResolutionChange = (next: AssetResolution) => {
    setResolution(next)
    persistContent({ resolution: next, output_as: format, maxSize })
  }

  const handleFormatTypeChange = (nextType: FormatType) => {
    const next = defaultFormatFor(nextType)
    setFormat(next)
    persistContent({ resolution, output_as: next, maxSize })
  }

  const handleQualityChange = (quality: number) => {
    if (!hasQuality(format)) return
    const next: AssetOutputFormat = { type: format.type, quality }
    setFormat(next)
    persistContent({ resolution, output_as: next, maxSize })
  }

  const commitMaxSize = () => {
    if (maxSize === null) return
    const wN = Number(maxWidthInput)
    const hN = Number(maxHeightInput)
    if (!Number.isInteger(wN) || wN <= 0 || !Number.isInteger(hN) || hN <= 0) {
      setMaxWidthInput(String(maxSize.width))
      setMaxHeightInput(String(maxSize.height))
      return
    }
    if (maxSize.width === wN && maxSize.height === hN) return
    const next = { width: wN, height: hN }
    setMaxSize(next)
    persistContent({ resolution, output_as: format, maxSize: next })
  }

  const handleMaxSizeToggle = (checked: boolean) => {
    if (checked) {
      const seed = displayDims ?? { width: 1, height: 1 }
      setMaxWidthInput(String(seed.width))
      setMaxHeightInput(String(seed.height))
      setMaxSize(seed)
      persistContent({ resolution, output_as: format, maxSize: seed })
    } else {
      setMaxSize(null)
      persistContent({ resolution, output_as: format, maxSize: null })
    }
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(false)
    const file = e.dataTransfer.files[0]
    if (file) handleFile(file)
  }

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragging(true)
  }

  const handleDragLeave = () => setDragging(false)

  const previewSrc = block.content.pendingFile
    ? objectUrl
    : block.content.assetId && getAssetUrl(block.content.assetId)
  const displayName = block.content.pendingFile?.name ?? filename
  const fileSize = block.content.pendingFile?.size ?? (block.content.assetId ? size : null)

  return (
    <div className="flex flex-col gap-2">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
        <div
          className={[
            'border-2 border-dashed rounded p-4 flex flex-col items-center gap-2 cursor-pointer transition-colors',
            dragging ? 'border-accent-500 bg-accent-50' : 'border-gray-200 hover:border-gray-400',
          ]
            .filter(Boolean)
            .join(' ')}
          onClick={() => inputRef.current?.click()}
          onDrop={handleDrop}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
        >
          {previewSrc ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={previewSrc} alt={block.content.alt} className="max-h-48 object-contain" />
          ) : (
            <span className="text-sm text-gray-400">
              Drop or paste an image here, or click to select
            </span>
          )}
          {previewSrc && (
            <div className="w-full text-xs text-gray-500 flex flex-col items-center gap-0.5">
              {displayName && (
                <FilenameField
                  name={displayName}
                  pending={block.content.pendingFilename}
                  onChange={(pendingFilename) => update({ pendingFilename })}
                />
              )}
              {displayDims && (
                <span>
                  {displayDims.width} × {displayDims.height}
                </span>
              )}
              {fileSize != null && <span>{formatSize(fileSize)}</span>}
            </div>
          )}
          {previewSrc && (
            <span className="text-xs text-gray-400">Drop, paste or click to replace</span>
          )}
          <input
            ref={inputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0]
              if (file) handleFile(file)
              e.target.value = ''
            }}
          />
        </div>

        <div className="flex flex-col gap-2">
          <LocalizableField
            label="Alt text"
            value={block.content.alt}
            onChange={(alt) => update({ alt })}
            translationKey={'block:' + block.id + ':alt'}
            translations={translations}
            onTranslationsChange={onTranslationsChange}
            className="input-cnt"
            render={(value, onChange, label, placeholder) => (
              <label className="label">
                <span>{label}</span>
                <input
                  value={value}
                  onChange={(e) => onChange(e.target.value)}
                  placeholder={placeholder}
                  className="input"
                />
              </label>
            )}
          />

          <div className="flex flex-row gap-2">
            <div className="input-cnt">
              {/* not a <label>, whose click would reach the control's first button */}
              <div className="label">
                <span>Resolution</span>
                <SegmentedControl
                  value={resolution}
                  onChange={handleResolutionChange}
                  options={RESOLUTIONS.map((r) => ({ value: r, label: r }))}
                  size="sm"
                  className="w-full"
                />
              </div>
            </div>

            <div className="input-cnt">
              <label className="label">
                <span>Output format</span>
                <select
                  value={format.type}
                  onChange={(e) => handleFormatTypeChange(e.target.value as FormatType)}
                  className="input h-7.5"
                >
                  {FORMATS.map((f) => (
                    <option key={f} value={f}>
                      {f}
                    </option>
                  ))}
                </select>
              </label>
            </div>

            {hasQuality(format) && (
              <div className="input-cnt">
                <label className="label">
                  <span>Quality</span>
                  <select
                    value={format.quality}
                    onChange={(e) => handleQualityChange(Number(e.target.value))}
                    className="input h-7.5"
                  >
                    {QUALITIES.map((q) => (
                      <option key={q} value={q}>
                        {q}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            )}
          </div>

          <div className="input-cnt flex flex-row gap-2 mt-2">
            <label className="label-row flex items-center gap-2">
              <input
                type="checkbox"
                className="checkbox"
                checked={maxSize !== null}
                onChange={(e) => handleMaxSizeToggle(e.target.checked)}
              />
              <span className="text-sm">Max size</span>
            </label>
            <div className="flex flex-1 gap-2 items-center">
              <input
                type="number"
                min={1}
                step={1}
                disabled={maxSize === null}
                value={maxSize === null ? (displayDims?.width ?? '') : maxWidthInput}
                onChange={(e) => setMaxWidthInput(e.target.value)}
                onBlur={commitMaxSize}
                className="input disabled:bg-gray-300 disabled:opacity-30"
              />
              <span className="text-gray-400">×</span>
              <input
                type="number"
                min={1}
                step={1}
                disabled={maxSize === null}
                value={maxSize === null ? (displayDims?.height ?? '') : maxHeightInput}
                onChange={(e) => setMaxHeightInput(e.target.value)}
                onBlur={commitMaxSize}
                className="input disabled:bg-gray-300 disabled:opacity-30"
              />
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
