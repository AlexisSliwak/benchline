// A user can name a third process exactly like a disambiguated pair.
// Number every row in that case so the displayed labels are still unique.
export function processLabels(names:string[],numbered:(name:string,position:number)=>string,position=(i:number)=>i+1) {
  const counts=new Map<string,number>()
  for (const name of names) counts.set(name,(counts.get(name) ?? 0)+1)
  const labels=names.map((name,i)=>counts.get(name)===1 ? name : numbered(name,position(i)))
  return new Set(labels).size===names.length ? labels : names.map((name,i)=>position(i)+' · '+name)
}
