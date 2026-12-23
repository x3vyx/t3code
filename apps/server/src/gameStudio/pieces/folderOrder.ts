import type { StudioFolderHolds } from "@t3tools/contracts/gameStudio";
import type { GameStudioPiecesListResult } from "@t3tools/contracts/studioPieces";

const MAX_LISTED = 12;

/** The folders that hold each thing, as someone said. */
export type SaidFolders = Readonly<Partial<Record<StudioFolderHolds, ReadonlyArray<string>>>>;

const list = (paths: ReadonlyArray<string>) => paths.map((path) => `\`${path}\``).join(", ");

/** What a project's folders hold, said as a fact, since the user may want something else this time. */
export function describeSaidFolders({ pieces = [], source = [], drafts = [] }: SaidFolders) {
  const has = [
    ...(pieces.length > 0 ? [`finished pieces in ${list(pieces)}`] : []),
    ...(source.length > 0 ? [`what they are made from in ${list(source)}`] : []),
    ...(drafts.length > 0 ? [`drafts in ${list(drafts)}`] : []),
  ];
  return `This project keeps ${has.join(", ")}.`;
}

/** What the user sees after someone said what the folders hold. */
export function describeFolders({ folders, shelves, total }: GameStudioPiecesListResult) {
  const holding = (holds: StudioFolderHolds) =>
    folders.flatMap((folder) => (folder.holds === holds ? folder.path : []));
  const listed = shelves.slice(0, MAX_LISTED).map((shelf) => `${shelf.path} (${shelf.total})`);
  const more = shelves.length - listed.length;
  const part = (name: string, paths: ReadonlyArray<string>) =>
    `${name}: ${paths.length > 0 ? paths.join(", ") : "none"}.`;
  return [
    `${total} finished ${total === 1 ? "piece" : "pieces"}${total > 0 ? ` in ${listed.join(", ")}${more > 0 ? ` and ${more} more` : ""}` : ""}.`,
    part("Source", holding("source")),
    part("Drafts", holding("drafts")),
  ].join(" ");
}
