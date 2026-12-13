'use client'

import { type RefObject, useEffect } from 'react'
import { useEvent } from '#cms/hooks/useEvent.ts'

// A file pasted into the dialog an editor is in, which the editor takes as it takes
// a dropped one: the first on the clipboard that `accepts` lets through. With the
// cursor in a text field, a paste that also has text, like a file copied in the
// Finder, which brings its name, is the field's.
export const usePastedFile = (
  // an element of the editor, in the dialog
  ref: RefObject<HTMLElement | null>,
  onFile: (file: File) => void,
  accepts: (file: File) => boolean = () => true,
) => {
  const handlePaste = useEvent((e: ClipboardEvent) => {
    const data = e.clipboardData
    if (!data) return
    const target = e.target
    const inField =
      target instanceof HTMLElement &&
      (target.isContentEditable || target.matches('input, textarea'))
    if (inField && data.types.includes('text/plain')) return
    const file = Array.from(data.files).find(accepts)
    if (!file) return
    e.preventDefault()
    onFile(file)
  })

  useEffect(() => {
    const dialog = ref.current?.closest('dialog')
    if (!dialog) return
    dialog.addEventListener('paste', handlePaste)
    return () => dialog.removeEventListener('paste', handlePaste)
  }, [ref, handlePaste])
}
