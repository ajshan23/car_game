/** Writes to the DOM only when the text really changed. */
export class Text {
  private last = ''
  private n = NaN
  constructor(private el: HTMLElement) {}
  set(s: string) { if (s !== this.last) { this.last = s; this.el.textContent = s } }
  /** for figures: the string is only built when the rounded number moves */
  num(v: number, make: (n: number) => string = String) { if (v !== this.n) { this.n = v; this.set(make(v)) } }
}
export const flag = (el: HTMLElement, name: string, v: string) => { if (el.dataset[name] !== v) el.dataset[name] = v }
