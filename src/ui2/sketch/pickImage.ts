// The reference-image file picker, one for Sketch > Image and Design's Image: a PNG or JPG,
// handed to the host's insert.
export function pickReferenceImage(insert: (file: File) => Promise<unknown>): void {
  document.querySelector('[data-testid="sketch-insert-image-file"]')?.remove()
  const input = document.createElement('input')
  input.type = 'file'
  input.accept = '.png,.jpg,.jpeg'
  input.hidden = true
  input.dataset.testid = 'sketch-insert-image-file'
  input.addEventListener('change', () => {
    const file = input.files?.[0]
    input.remove()
    if (file) void insert(file)
  })
  input.addEventListener('cancel', () => input.remove())
  document.body.appendChild(input)
  input.click()
}
