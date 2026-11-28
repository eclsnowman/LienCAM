import { projectThumbnail } from './host'

/** Copy the production viewport immediately after its own renderer paints. A resize can clear
 * a WebGL buffer and schedule the paint for a later frame; copying then only captures blank pixels.
 * No animation-frame wait or timeout may hold Save up in a hidden/throttled window. */
export async function captureProjectThumbnail(): Promise<string | undefined> {
  if (typeof document === 'undefined') return undefined
  try {
    const canvases = Array.from(document.querySelectorAll('canvas')).filter((canvas) => {
      const rect = canvas.getBoundingClientRect()
      return rect.width > 100 && rect.height > 100 && canvas.checkVisibility?.({ checkVisibilityCSS: true, checkOpacity: true }) !== false
    }).sort((a, b) => b.clientWidth * b.clientHeight - a.clientWidth * a.clientHeight)
    const source = canvases[0]
    // Design home shows part pictures in place of a viewport. Use the already rendered PNG,
    // without constructing a renderer or waiting for a mesh/worker just to Save.
    if (!source) {
      const image = projectThumbnail(document.querySelector<HTMLImageElement>('.ui2-dhome-pic img')?.src)
      if (image) return image
    }
    const outline = !source ? document.querySelector<SVGSVGElement>('.ui2-dhome-pic svg') : null
    if (!source && !outline) return undefined
    source?.dispatchEvent(new Event('liencam:capture-preview'))
    const picture = document.createElement('canvas')
    picture.width = 320
    picture.height = 200
    const context = picture.getContext('2d')
    if (!context) return undefined
    context.fillStyle = '#20252c'
    context.fillRect(0, 0, 320, 200)
    if (source) {
      const scale = Math.min(320 / source.width, 200 / source.height)
      const width = source.width * scale, height = source.height * scale
      context.drawImage(source, (320 - width) / 2, (200 - height) / 2, width, height)
    } else if (outline) {
      // The 2D cards already have a fitted outline; copy its polylines without waiting for SVG
      // image decoding or creating another WebGL context. Design home's viewBox is 100 x 64.
      context.scale(3.125, 3.125)
      context.lineWidth = 0.6
      for (const line of outline.querySelectorAll('polygon, polyline')) {
        const points = (line.getAttribute('points') ?? '').trim().split(/[\s,]+/).map(Number)
        if (points.length < 4 || points.some(n => !Number.isFinite(n))) continue
        context.strokeStyle = getComputedStyle(line).color || '#8fb3e8'
        context.beginPath()
        context.moveTo(points[0], points[1])
        for (let i = 2; i + 1 < points.length; i += 2) context.lineTo(points[i], points[i + 1])
        if (line.tagName === 'polygon') context.closePath()
        context.stroke()
      }
    }
    return projectThumbnail(picture.toDataURL('image/png'))
  } catch { return undefined } // A lost graphics context must never prevent saving the project.
}
