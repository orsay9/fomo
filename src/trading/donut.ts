// 작은 비중도 조각 사이의 간격보다 좁아져 역방향으로 그려지지 않도록 제한한다.
export function sector(start: number, end: number) {
  const outer = 122,
    inner = 86
  const radius = Math.min(4, ((end - start) * inner) / 5)
  const gap = Math.min(0.016, (end - start) / 10)
  const a = start + gap,
    b = end - gap
  const outerInset = radius / outer,
    innerInset = radius / inner
  const point = (angle: number, r: number) => [Math.sin(angle) * r, -Math.cos(angle) * r].join(' ')
  const arc = (r: number, inset: number, sweep: 0 | 1) =>
    `A ${r} ${r} 0 ${Number(b - a - 2 * inset > Math.PI)} ${sweep} ${point(sweep ? b - inset : a + inset, r)}`
  return [
    'M',
    point(a + outerInset, outer),
    arc(outer, outerInset, 1),
    'Q',
    point(b, outer),
    point(b, outer - radius),
    'L',
    point(b, inner + radius),
    'Q',
    point(b, inner),
    point(b - innerInset, inner),
    arc(inner, innerInset, 0),
    'Q',
    point(a, inner),
    point(a, inner + radius),
    'L',
    point(a, outer - radius),
    'Q',
    point(a, outer),
    point(a + outerInset, outer),
    'Z',
  ].join(' ')
}
