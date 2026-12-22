import type { SVGProps } from "react";

import { cn } from "~/lib/utils";

const X3 = ["#   # ####", " # #     #", "  #    ###", " # #     #", "#   # ####"];
const STUDIO = [
  " ### ##### #  # ###  #  ## ",
  "#      #   #  # #  # # #  #",
  " ##    #   #  # #  # # #  #",
  "   #   #   #  # #  # # #  #",
  "###    #    ##  ###  #  ## ",
];

/** A line almost without length is a lamp when its ends are round. */
const lamps = (rows: readonly string[], left: number) =>
  rows
    .flatMap((row, y) =>
      [...row].map((cell, x) => (cell === "#" ? `M${left + x * 2} ${1 + y * 2}h.01` : "")),
    )
    .join("");

const LETTERS = { x3: lamps(X3, 1.5), studio: lamps(STUDIO, 27.5) };

/**
 * The name of the app in the lamps of its icon, X3 brighter than the rest.
 * An odd height puts every lamp on the middle of a pixel in a bar of even height, which keeps it sharp.
 */
export function X3Lights({
  className,
  studioClassName,
  ...props
}: SVGProps<SVGSVGElement> & { studioClassName?: string }) {
  return (
    <svg
      {...props}
      aria-hidden
      className={cn("h-2.75 w-20.25 shrink-0", className)}
      viewBox="0 0 81 11"
      xmlns="http://www.w3.org/2000/svg"
    >
      <g fill="none" stroke="currentColor" strokeLinecap="round" strokeWidth="1.9">
        <path d={LETTERS.x3} />
        <path className={studioClassName} d={LETTERS.studio} />
      </g>
    </svg>
  );
}

/**
 * Only the X3, for a 16 pixel icon box that it reaches over at both sides.
 * Its dots are quiet already, and dimmed as solid icons are they would be gone.
 */
export function X3Mark({ className, ...props }: SVGProps<SVGSVGElement>) {
  return (
    <svg
      {...props}
      className={cn("overflow-visible", className, "opacity-100")}
      viewBox="2 -3.5 16 16"
      xmlns="http://www.w3.org/2000/svg"
    >
      <path
        d={LETTERS.x3}
        fill="none"
        stroke="currentColor"
        strokeLinecap="round"
        strokeWidth="1.9"
      />
    </svg>
  );
}
