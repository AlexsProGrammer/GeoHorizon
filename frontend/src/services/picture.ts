/** A chart as a PNG with a caption, to the clipboard or as a file. */

const PADDING = 8
const CAPTION_PX = 22
const SCALE = 2 // sharp on dense screens

async function toPng(svg: SVGSVGElement, caption: string): Promise<Blob> {
  const { width, height } = svg.getBoundingClientRect()
  const clone = svg.cloneNode(true) as SVGSVGElement
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg')
  clone.setAttribute('width', String(width))
  clone.setAttribute('height', String(height))
  clone.setAttribute('font-family', 'sans-serif')
  const image = new Image()
  image.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(
    new XMLSerializer().serializeToString(clone))}`
  await image.decode()

  const canvas = document.createElement('canvas')
  canvas.width = (width + 2 * PADDING) * SCALE
  canvas.height = (height + CAPTION_PX + 2 * PADDING) * SCALE
  const context = canvas.getContext('2d')!
  context.scale(SCALE, SCALE)
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.fillStyle = '#18181b'
  context.font = '600 12px sans-serif'
  context.fillText(caption, PADDING, PADDING + 12, width)
  context.drawImage(image, PADDING, PADDING + CAPTION_PX, width, height)
  return new Promise((resolve, reject) =>
    canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('No picture'))), 'image/png'))
}

/** Returns whether it is on the clipboard; otherwise it was saved as a file. */
export async function copyPicture(
  svg: SVGSVGElement, caption: string, filename: string,
): Promise<'copied' | 'saved'> {
  const png = toPng(svg, caption)
  try {
    // Only available over HTTPS or on localhost. Takes the promise, so that
    // Safari still sees it as the answer to the click.
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': png })])
    return 'copied'
  } catch {
    const url = URL.createObjectURL(await png)
    const link = document.createElement('a')
    link.href = url
    link.download = filename
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    return 'saved'
  }
}
