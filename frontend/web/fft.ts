// Shared by offline workers only. Inputs must be equal power-of-two planes.
// The inverse is unscaled, so the caller owns normalization.
export function transform(real: Float64Array, imag: Float64Array, inverse = false) {
  const n = real.length
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1
    while (j & bit) { j ^= bit; bit >>= 1 }
    j ^= bit
    if (i < j) {
      const r = real[i], x = imag[i]
      real[i] = real[j]; imag[i] = imag[j]
      real[j] = r; imag[j] = x
    }
  }
  for (let step = 2; step <= n; step <<= 1) {
    const angle = (inverse ? 2 : -2) * Math.PI / step
    const c = Math.cos(angle), s = Math.sin(angle)
    const half = step >> 1
    for (let base = 0; base < n; base += step) {
      let x = 1, y = 0
      for (let i = base; i < base + half; i++) {
        const j = i + half
        const r = x * real[j] - y * imag[j], v = y * real[j] + x * imag[j]
        real[j] = real[i] - r; imag[j] = imag[i] - v
        real[i] += r; imag[i] += v
        const next = x * c - y * s
        y = y * c + x * s
        x = next
      }
    }
  }
}
