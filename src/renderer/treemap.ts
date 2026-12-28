export interface Block { x: number; y: number; width: number; height: number }

/** Splits a rectangle into blocks sized by value, as close to square as it can. Values have to be above zero, largest first. */
export function squares(values: number[], width: number, height: number): Block[] {
  const scale = (width * height) / values.reduce((a, b) => a + b, 0)
  const areas = values.map((v) => v * scale)
  const blocks: Block[] = []
  let left: Block = { x: 0, y: 0, width, height }
  /** The least square block, if these areas filled one side. */
  const worst = (row: number[], side: number): number => {
    const sum = row.reduce((a, b) => a + b, 0)
    return Math.max((side * side * row[0]!) / (sum * sum), (sum * sum) / (side * side * row.at(-1)!))
  }
  for (let at = 0; at < areas.length;) {
    const side = Math.min(left.width, left.height)
    let end = at + 1
    while (end < areas.length && worst(areas.slice(at, end + 1), side) <= worst(areas.slice(at, end), side)) end++
    const row = areas.slice(at, end)
    const depth = row.reduce((a, b) => a + b, 0) / side
    const upright = left.width >= left.height
    let along = 0
    for (const area of row) {
      const length = area / depth
      blocks.push(upright ? { x: left.x, y: left.y + along, width: depth, height: length } : { x: left.x + along, y: left.y, width: length, height: depth })
      along += length
    }
    left = upright ? { ...left, x: left.x + depth, width: left.width - depth } : { ...left, y: left.y + depth, height: left.height - depth }
    at = end
  }
  return blocks
}
