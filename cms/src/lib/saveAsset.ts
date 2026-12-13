import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { v7 } from 'uuid'
import type { Db } from './db/client.ts'
import { readAudioMeta } from './audioMeta.ts'
import { loadSharp } from './sharp.ts'
import {
  AssetStore,
  assetContentSchema,
  type AssetContent,
  type AssetOutputFormat,
} from '../services/AssetStore.ts'

// how an image is served, as the image editor sets it: each unset is its default
export type ImageSettings = {
  resolution?: string
  output_as?: AssetOutputFormat
  maxSize?: unknown
}

// Keeps a file as a new asset, for the admin's uploads and the agents' alike, with
// what's measured from it as its content, and a copy in ASSETS_DIRECTORY: its id
export async function saveAsset(
  db: Db,
  file: { data: Buffer; mime: string; filename: string },
  image: ImageSettings = {},
): Promise<string> {
  const id = v7()
  const content = await measure(file.data, file.mime, image)
  await new AssetStore(db).add(id, { ...file, content })
  await cacheAssetFile(id, file.data)
  return id
}

// a copy of an asset's file in ASSETS_DIRECTORY, which the site serves from
export async function cacheAssetFile(id: string, data: Buffer): Promise<void> {
  const assetsDir = process.env.ASSETS_DIRECTORY
  if (!assetsDir) return
  await mkdir(assetsDir, { recursive: true })
  await writeFile(join(assetsDir, id), data)
}

async function measure(data: Buffer, mime: string, image: ImageSettings): Promise<AssetContent> {
  if (mime.startsWith('audio/')) {
    // Missing metadata is not a failed upload: an unreadable or truncated file is
    // still an asset worth keeping, and `db backfill audio-meta` can fill it in later.
    const meta = await readAudioMeta(data, mime)
    return assetContentSchema.parse({ type: 'audio', ...(meta ?? {}) })
  }
  if (!mime.startsWith('image/')) return { type: 'file' }
  const sharp = await loadSharp()
  const meta = await sharp(data)
    .metadata()
    .catch(() => null)
  return assetContentSchema.parse({
    type: 'image',
    resolution: image.resolution || '@1x',
    output_as: image.output_as ?? { type: 'original' },
    width: meta?.autoOrient?.width ?? meta?.width,
    height: meta?.autoOrient?.height ?? meta?.height,
    maxSize: image.maxSize,
  })
}
