export type Rect = { x:number; y:number; width:number; height:number }
export type WindowState = Rect & { maximized:boolean }
const clamp = (n:number, min:number, max:number) => Math.round(Math.max(min, Math.min(max, n)))

export function fitWindow(saved: Partial<WindowState> | undefined, primary: Rect, displays: Rect[]) {
  // Some headless sessions expose a 1×1 placeholder before a real output
  // is attached. Do not save that placeholder as the user's window size.
  const usable=(d:Rect)=>d.width>1 && d.height>1
  displays=displays.filter(usable)
  if (!usable(primary)) primary=displays[0] ?? {x:0,y:0,width:1440,height:940}
  if (!displays.length) displays=[primary]
  const valid = saved && [saved.x,saved.y,saved.width,saved.height].every(Number.isSafeInteger) &&
    saved.width! > 0 && saved.height! > 0 ? saved as WindowState : undefined
  let area = primary
  let overlap = 0
  if (valid) {
    for (const d of displays) {
      const w = Math.min(d.x+d.width,valid.x+valid.width) - Math.max(valid.x,d.x)
      const h = Math.min(d.y+d.height,valid.y+valid.height) - Math.max(valid.y,d.y)
      if (w > 0 && h > 0 && w*h > overlap) { area = d; overlap = w*h }
    }
  }
  const minWidth = Math.min(980,area.width), minHeight = Math.min(660,area.height)
  const width = clamp(valid?.width ?? 1440,minWidth,area.width)
  const height = clamp(valid?.height ?? 940,minHeight,area.height)
  const x = valid && overlap ? valid.x : area.x + (area.width - width)/2
  const y = valid && overlap ? valid.y : area.y + (area.height - height)/2
  return {
    x:clamp(x,area.x,area.x+area.width-width), y:clamp(y,area.y,area.y+area.height-height),
    minWidth,minHeight,width,height,maximized:valid?.maximized===true
  }
}
