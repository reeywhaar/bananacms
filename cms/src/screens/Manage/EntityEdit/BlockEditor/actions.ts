'use server'

import { mkdir, unlink, writeFile } from 'fs/promises'
import { join } from 'path'
import { assetVariantFilenames } from '#cms/lib/assetHash.ts'
import { type AudioTagEdits, readAudioMeta, yearError } from '#cms/lib/audioMeta.ts'
import { writeAudioTags } from '#cms/lib/audioTags.ts'
import { valita } from '#cms/utils/valita.ts'
import {
  AssetStore,
  type AssetContent,
  type AssetContentUpdate,
  type AssetOutputFormat,
  assetContentSchema,
  assetOutputFormatSchema,
} from '#cms/services/AssetStore.ts'
import { v7 } from 'uuid'
import { adminAction } from '#cms/lib/adminAction.ts'
import { getDb } from '#cms/framework/context.ts'
import { ApiError } from '#cms/lib/api/error.ts'
import { filenameError } from '#cms/lib/filename.ts'
import { loadSharp } from '#cms/lib/sharp.ts'

export const uploadAsset = adminAction(async (ctx, formData: FormData): Promise<{ id: string }> => {
  const file = formData.get('file')
  if (!(file instanceof File)) throw new Error('No file provided')
  // the name it was given in the dialog, or its own
  const given = formData.get('filename')
  const filename = typeof given === 'string' ? checkedFilename(given) : file.name

  const id = v7()
  const arrayBuffer = await file.arrayBuffer()
  // an audio file with the tags the dialog gave it written in
  const tags = formData.get('tags')
  const data =
    typeof tags === 'string' && file.type.startsWith('audio/')
      ? Buffer.from(await writeAudioTags(new Uint8Array(arrayBuffer), checkedTags(tags)))
      : Buffer.from(arrayBuffer)

  const content: AssetContent = await (async () => {
    if (file.type.startsWith('audio/')) {
      // Missing metadata is not a failed upload: an unreadable or truncated
      // file is still an asset worth keeping, and `db backfill audio-meta`
      // can fill it in later.
      const meta = await readAudioMeta(data, file.type)
      return assetContentSchema.parse({ type: 'audio', ...(meta ?? {}) })
    }
    if (!file.type.startsWith('image/')) return { type: 'file' as const }
    const rawRes = formData.get('resolution')
    const resolution = typeof rawRes === 'string' && rawRes ? rawRes : '@1x'
    const rawOutputAs = formData.get('output_as')
    const output_as: AssetOutputFormat = (() => {
      if (typeof rawOutputAs !== 'string' || !rawOutputAs) return { type: 'original' }
      return assetOutputFormatSchema.parse(JSON.parse(rawOutputAs))
    })()
    const rawMaxSize = formData.get('maxSize')
    const maxSize: unknown =
      typeof rawMaxSize === 'string' && rawMaxSize ? JSON.parse(rawMaxSize) : undefined
    const sharp = await loadSharp()
    const meta = await sharp(data)
      .metadata()
      .catch(() => null)
    const width = meta?.autoOrient?.width ?? meta?.width
    const height = meta?.autoOrient?.height ?? meta?.height
    return assetContentSchema.parse({
      type: 'image',
      resolution,
      output_as,
      width,
      height,
      maxSize,
    })
  })()

  const db = getDb(ctx)
  await new AssetStore(db).add(id, { filename, mime: file.type, data, content })
  await cacheFile(id, data)

  return { id }
})

// Writes tags into a saved audio file. Its bytes are served as never changing, so
// the file with them is a new asset, under the old one's filename or `filename`,
// and the old one goes once nothing uses it.
export const retagAudio = adminAction(
  async (ctx, id: string, edits: string, filename?: string): Promise<{ id: string }> => {
    const store = new AssetStore(getDb(ctx))
    const [meta, data] = await Promise.all([store.getMeta(id), store.getData(id)])
    if (!meta || !data) throw new ApiError('There is no such file').expose().withStatus(404)
    const tagged = Buffer.from(await writeAudioTags(new Uint8Array(data), checkedTags(edits)))
    const audio = await readAudioMeta(tagged, meta.mime)
    const newId = v7()
    await store.add(newId, {
      filename: filename === undefined ? meta.filename : checkedFilename(filename),
      mime: meta.mime,
      data: tagged,
      content: assetContentSchema.parse({ type: 'audio', ...(audio ?? {}) }),
    })
    await cacheFile(newId, tagged)
    return { id: newId }
  },
)

// a copy of an asset's file in ASSETS_DIRECTORY, which the site serves from
const cacheFile = async (id: string, data: Buffer): Promise<void> => {
  const assetsDir = process.env.ASSETS_DIRECTORY
  if (!assetsDir) return
  await mkdir(assetsDir, { recursive: true })
  await writeFile(join(assetsDir, id), data)
}

const audioTagEditsSchema = valita.object({
  title: valita.string().optional(),
  artist: valita.string().optional(),
  album: valita.string().optional(),
  year: valita.number().optional(),
})

// tag edits, as JSON, which have to be fields of the tags a file is written with
const checkedTags = (json: string): AudioTagEdits => {
  let edits: AudioTagEdits
  try {
    edits = audioTagEditsSchema.parse(JSON.parse(json))
  } catch {
    throw new ApiError("Those aren't tags to write into a file").expose().withStatus(400)
  }
  const error = edits.year === undefined ? null : yearError(edits.year)
  if (error) throw new ApiError(error).expose().withStatus(400)
  return edits
}

// Gives an asset another filename, which a download is saved as: every block
// that shows the asset has it.
export const renameAsset = adminAction(async (ctx, id: string, filename: string): Promise<void> => {
  await new AssetStore(getDb(ctx)).rename(id, checkedFilename(filename))
})

const checkedFilename = (name: string): string => {
  const error = filenameError(name)
  if (error) throw new ApiError(error).expose().withStatus(400)
  return name.trim()
}

export const updateAssetContent = adminAction(
  async (ctx, id: string, patch: AssetContentUpdate): Promise<void> => {
    const toValidate: Record<string, unknown> = { type: 'image' }
    for (const [key, value] of Object.entries(patch)) {
      if (value !== null && value !== undefined) toValidate[key] = value
    }
    assetContentSchema.parse(toValidate)
    const db = getDb(ctx)
    const store = new AssetStore(db)
    // Variant files on disk are named by hashes of the pre-update content's
    // params — capture it before the update so the purge can address them.
    const oldContent = (await store.getMeta(id))?.content ?? null
    await store.updateContent(id, patch)
    await purgeGeneratedAssetFiles(id, oldContent)
  },
)

const purgeGeneratedAssetFiles = async (
  id: string,
  content: AssetContent | null,
): Promise<void> => {
  const assetsDir = process.env.ASSETS_DIRECTORY
  if (!assetsDir) return
  const names = assetVariantFilenames(id, content?.type === 'image' ? content : null)
  await Promise.all(names.map((name) => unlink(join(assetsDir, name)).catch(() => {})))
}
