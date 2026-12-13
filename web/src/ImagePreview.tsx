import { Download, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'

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
  const canvas = useRef<HTMLDivElement>(null)
  const [zoom, setZoom] = useState<{ x: number; y: number }>()
  useLayoutEffect(() => {
    const box = canvas.current
    if (!box || !zoom) return
    box.scrollLeft = zoom.x * box.scrollWidth - box.clientWidth / 2
    box.scrollTop = zoom.y * box.scrollHeight - box.clientHeight / 2
  }, [zoom])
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
          setZoom(undefined)
        }}
      >
        <div className="viewer-tools">
          <button type="button" aria-label="Close preview" onClick={() => viewer.current?.close()}>
            <X />
          </button>
          <span>
            {draft && 'Draft - '}
            {name}
          </span>
          <button
            type="button"
            aria-label={zoom ? 'Zoom out' : 'Zoom in'}
            onClick={() => setZoom(zoom ? undefined : { x: 0.5, y: 0.5 })}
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
          <div ref={canvas} className={zoom ? 'canvas zoom' : 'canvas'}>
            <button
              type="button"
              className="zoom-target"
              aria-label={zoom ? 'Fit image to screen' : 'Enlarge image here'}
              onClick={(event) => {
                if (zoom) return setZoom(undefined)
                const box = event.currentTarget.getBoundingClientRect()
                const image = event.currentTarget.querySelector('img')
                if (!event.detail || !image) return setZoom({ x: 0.5, y: 0.5 })
                const scale = Math.min(
                  box.width / image.naturalWidth,
                  box.height / image.naturalHeight,
                )
                setZoom({
                  x:
                    0.5 + (event.clientX - box.left - box.width / 2) / (image.naturalWidth * scale),
                  y:
                    0.5 +
                    (event.clientY - box.top - box.height / 2) / (image.naturalHeight * scale),
                })
              }}
            >
              <img src={url} alt={name} onError={() => setFailed(true)} />
            </button>
          </div>
        )}
      </dialog>
    </>
  )
}
