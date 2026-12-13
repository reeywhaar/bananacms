// SERVER_URL, the site's address, like https://example.com, when it's set: what
// the links the CMS makes go on
export function serverUrl(): URL | undefined {
  const url = process.env.SERVER_URL
  if (!url) return undefined
  try {
    return new URL(url)
  } catch {
    throw new Error(`SERVER_URL is not a URL: ${url}`)
  }
}
