let context: CanvasRenderingContext2D | null | undefined;

/** How many lines a text takes in a column, found without putting it on the page first. */
export function countLines(text: string, font: string, width: number, most: number): number {
  if (text === "") return 0;
  context ??= document.createElement("canvas").getContext("2d");
  if (!context) return most;
  context.font = font;
  const space = context.measureText(" ").width;
  let lines = 1;
  let used = 0;
  for (const word of text.split(" ")) {
    const needed = context.measureText(word).width;
    if (used > 0 && used + space + needed <= width) used += space + needed;
    else {
      if (used > 0) lines++;
      // A word longer than the column goes on in the next line.
      lines += Math.ceil(needed / width) - 1;
      used = needed > width ? needed % width : needed;
    }
    if (lines >= most) return most;
  }
  return lines;
}
