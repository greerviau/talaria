import { Download, X, ZoomIn, ZoomOut } from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'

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
  const preview = useRef<HTMLButtonElement>(null)
  const viewer = useRef<HTMLDialogElement>(null)
  const canvas = useRef<HTMLDivElement>(null)
  const fullImage = useRef<HTMLImageElement>(null)
  const [zoom, setZoom] = useState<{ x: number; y: number; width: number }>()
  const [viewerError, setViewerError] = useState(false)
  function toggleZoom(point?: { x: number; y: number }) {
    if (zoom) return setZoom(undefined)
    const img = fullImage.current
    const box = img?.parentElement
    if (!box || !img?.naturalWidth) return
    const scale = Math.min(
      1,
      box.clientWidth / img.naturalWidth,
      box.clientHeight / img.naturalHeight,
    )
    const width = img.naturalWidth * scale
    const height = img.naturalHeight * scale
    const bounds = box.getBoundingClientRect()
    setZoom({
      x: point ? 0.5 + (point.x - bounds.left - box.clientWidth / 2) / width : 0.5,
      y: point ? 0.5 + (point.y - bounds.top - box.clientHeight / 2) / height : 0.5,
      width: Math.max(width * 2, img.naturalWidth / window.devicePixelRatio),
    })
  }
  useLayoutEffect(() => {
    const box = canvas.current
    if (!box || !zoom) return
    box.scrollLeft = zoom.x * box.scrollWidth - box.clientWidth / 2
    box.scrollTop = zoom.y * box.scrollHeight - box.clientHeight / 2
  }, [zoom])
  const [failed, setFailed] = useState(false)
  const [open, setOpen] = useState(false)
  const animatePreview = useCallback((closing: boolean) => {
    const source = preview.current
    const image = fullImage.current
    if (!image || !source || !matchMedia('(prefers-reduced-motion: no-preference)').matches) return
    const start = source.getBoundingClientRect()
    const end = image.parentElement?.getBoundingClientRect()
    const thumbnail = source.querySelector('img')
    if (!end?.width || !end.height || !thumbnail?.naturalWidth) return
    const fit = Math.min(
      1,
      end.width / thumbnail.naturalWidth,
      end.height / thumbnail.naturalHeight,
    )
    const x = start.x + start.width / 2 - end.x - end.width / 2
    const y = start.y + start.height / 2 - end.y - end.height / 2
    const scale = Math.min(
      start.width / (thumbnail.naturalWidth * fit),
      start.height / (thumbnail.naturalHeight * fit),
      1,
    )
    return image.animate(
      [{ transform: `translate(${x}px, ${y}px) scale(${scale})` }, { transform: 'none' }],
      {
        duration: 180,
        easing: closing ? 'ease-in' : 'ease-out',
        direction: closing ? 'reverse' : 'normal',
      },
    )
  }, [])
  useLayoutEffect(() => {
    if (!open) return
    const animation = animatePreview(false)
    return () => animation?.cancel()
  }, [open, animatePreview])
  if (failed) return <span className="preview-error">Preview unavailable</span>
  return (
    <>
      <button
        type="button"
        ref={preview}
        className={draft ? 'thumbnail' : 'picture'}
        aria-label={`Preview ${name}`}
        onClick={() => {
          setViewerError(false)
          setOpen(true)
          viewer.current?.showModal()
        }}
      >
        <img src={url} alt="" onError={() => setFailed(true)} />
      </button>
      <dialog
        className="viewer"
        ref={viewer}
        aria-label={`Image preview: ${draft ? 'Draft - ' : ''}${name}`}
        onClose={async (event) => {
          const dialog = event.currentTarget
          if (dialog.open) return
          if (!zoom) animatePreview(true)
          await Promise.allSettled(dialog.getAnimations().map((animation) => animation.finished))
          if (!dialog.open) {
            setOpen(false)
            setZoom(undefined)
          }
        }}
      >
        <div className="viewer-tools">
          <button
            type="button"
            title="Close preview"
            aria-label="Close preview"
            onClick={() => viewer.current?.close()}
          >
            <X />
          </button>
          <span>
            {draft && 'Draft - '}
            {name}
          </span>
          <button
            type="button"
            title={zoom ? 'Zoom out' : 'Zoom in'}
            aria-label={zoom ? 'Zoom out' : 'Zoom in'}
            disabled={viewerError}
            onClick={() => toggleZoom()}
          >
            {zoom ? <ZoomOut /> : <ZoomIn />}
          </button>
          {!draft && (
            <a title="Download" href={url} download={name} aria-label={`Download ${name}`}>
              <Download />
            </a>
          )}
        </div>
        {open && (
          <div ref={canvas} className={zoom ? 'canvas zoom' : 'canvas'}>
            {viewerError ? (
              <p role="alert">Could not open this image. Close the preview and try again.</p>
            ) : (
              <button
                type="button"
                className="zoom-target"
                style={{ width: zoom?.width }}
                aria-label={zoom ? 'Fit image to screen' : 'Enlarge image here'}
                onClick={(event) =>
                  toggleZoom(event.detail ? { x: event.clientX, y: event.clientY } : undefined)
                }
              >
                <img ref={fullImage} src={url} alt="" onError={() => setViewerError(true)} />
              </button>
            )}
          </div>
        )}
      </dialog>
    </>
  )
}
