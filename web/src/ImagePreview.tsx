import { Download, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'

export function isImage(mime: string) {
  return /^image\/(jpeg|png|gif|webp|avif)$/.test(mime)
}

export function DraftImage({ file }: { file: File }) {
  const [url, setUrl] = useState('')
  useEffect(() => {
    const source = URL.createObjectURL(file)
    setUrl(source)
    return () => URL.revokeObjectURL(source)
  }, [file])
  return url ? <ImagePreview url={url} name={file.name} draft /> : null
}

export function ImagePreview({
  url,
  name,
  draft = false,
}: {
  url: string
  name: string
  draft?: boolean
}) {
  const viewer = useRef<HTMLDialogElement>(null)
  const [zoom, setZoom] = useState(false)
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  if (failed) return <span className="preview-error">Preview unavailable</span>
  return (
    <>
      <button
        type="button"
        className={draft ? 'thumbnail' : 'picture'}
        aria-label={`Preview ${name}`}
        onClick={() => {
          setOpen(true)
          viewer.current?.showModal()
        }}
      >
        <img src={url} alt="" onError={() => setFailed(true)} />
      </button>
      <dialog
        className="viewer"
        ref={viewer}
        aria-label={`Image preview: ${name}`}
        onClose={() => {
          setOpen(false)
          setZoom(false)
        }}
      >
        <div className="viewer-tools">
          <button type="button" aria-label="Close preview" onClick={() => viewer.current?.close()}>
            <X />
          </button>
          <span>{name}</span>
          <button
            type="button"
            aria-label={zoom ? 'Zoom out' : 'Zoom in'}
            onClick={() => setZoom(!zoom)}
          >
            {zoom ? <ZoomOut /> : <ZoomIn />}
          </button>
          {!draft && (
            <a href={url} download={name} aria-label={`Download ${name}`}>
              <Download />
            </a>
          )}
        </div>
        {open && (
          <div className={zoom ? 'canvas zoom' : 'canvas'}>
            <img src={url} alt={name} onError={() => setFailed(true)} />
          </div>
        )}
      </dialog>
    </>
  )
}
