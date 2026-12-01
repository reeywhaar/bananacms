import type sharp from 'sharp'

// sharp, loaded by the first image it's asked to handle. Its native libvips takes
// tens of MB that a site, which converts an image only when it's first asked for
// in a size, would otherwise carry from start to stop.
let loading: Promise<typeof sharp> | undefined

export const loadSharp = (): Promise<typeof sharp> =>
  (loading ??= import('sharp').then((module) => module.default))
