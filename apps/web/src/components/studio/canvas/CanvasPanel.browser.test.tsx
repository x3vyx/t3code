import { EnvironmentId, ThreadId } from "@t3tools/contracts/baseSchemas";
import type {
  GameAssetEntry,
  GameCanvasBoard,
  GameStudioCanvasApplyOpsInput,
} from "@t3tools/contracts/gameStudio";
import { expect, it, vi } from "vite-plus/test";
import { page, userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../../test/render";
import { applyOps } from "./boardLogic";
import { CanvasPanel } from "./CanvasPanel";

const { apply, opened } = vi.hoisted(() => ({
  apply: vi.fn(),
  opened: {
    id: "main",
    title: "Main",
    revision: 1,
    updatedAt: "2026-01-01T00:00:00.000Z",
    edges: [],
    nodes: [
      { kind: "note", title: "", body: "Intro", id: "a", x: 0, y: 0, width: 260, height: 180 },
    ],
  } satisfies GameCanvasBoard,
}));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Supplies a board without a live server.
vi.mock("~/state/gameStudio", async (importOriginal) => {
  const actual = await importOriginal<typeof import("~/state/gameStudio")>();
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const board = Atom.make(AsyncResult.success(opened));
  const story = Atom.make(AsyncResult.success({ steps: [], earlier: false }));
  const allowed = Atom.make(true);
  return {
    ...actual,
    gameStudioEnvironment: {
      ...actual.gameStudioEnvironment,
      canvasBoard: () => board,
      story: () => story,
      applyCanvasOps: { permissionAtom: () => allowed },
    },
  };
});
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Captures what the board sends to the server.
vi.mock("~/state/use-atom-command", () => ({ useAtomCommand: () => apply }));

const environmentId = EnvironmentId.make("studio");
const panel = (pendingAssetDrop: GameAssetEntry | null = null) => (
  <div className="h-96 w-full">
    <CanvasPanel
      environmentId={environmentId}
      cwd="/game"
      threadRef={{ environmentId, threadId: ThreadId.make("thread") }}
      chat={{}}
      pendingAssetDrop={pendingAssetDrop}
    />
  </div>
);

it("loses no typed text and no added file", async () => {
  let kept: GameCanvasBoard = opened;
  apply.mockImplementation(({ input }: { input: GameStudioCanvasApplyOpsInput }) => {
    kept = { ...applyOps(kept, input.ops), revision: kept.revision + 1 };
    return { _tag: "Success", value: { board: kept } };
  });
  await using screen = await render(panel());
  // The first click selects the note and the next one writes in it.
  await userEvent.click(screen.getByText("Intro"));
  await userEvent.click(screen.getByText("Intro"));
  const text = screen.getByRole("textbox", { name: "Note text" });
  // Backspace edits the text here. It deletes the note only when the canvas has the focus.
  await userEvent.keyboard("{Backspace}");
  await expect.element(text).toHaveValue("Intr");
  await userEvent.keyboard("{Escape}");
  await expect.element(screen.getByText("Intr")).toBeInTheDocument();
  expect(kept.nodes).toMatchObject([{ id: "a", body: "Intr" }]);

  await screen.rerender(
    panel({
      relativePath: "art/hero.png",
      name: "hero.png",
      directory: "art",
      kind: "image",
      extension: ".png",
      sizeBytes: 500,
      modifiedAt: "2026-01-01T00:00:00.000Z",
    }),
  );
  await expect.element(screen.getByText("art/hero.png")).toBeInTheDocument();
  expect(kept.nodes).toMatchObject([{ id: "a" }, { relativePath: "art/hero.png" }]);
  // With one, a file would be refused when an agent changed the board in the meantime.
  expect(apply.mock.lastCall?.[0].input).not.toHaveProperty("expectedRevision");

  await userEvent.click(screen.getByText("Intr"));
  await userEvent.keyboard("{Delete}");
  await expect.element(screen.getByText("Intr")).not.toBeInTheDocument();
  await userEvent.click(screen.getByRole("button", { name: "Add" }));
  await userEvent.click(page.getByRole("menuitem", { name: "Note" }));
  await expect.element(text).toHaveFocus();
  await userEvent.keyboard("New idea");
  // The panel closes while the note is being written.
  await screen.unmount();
  await expect
    .poll(() => kept.nodes)
    .toMatchObject([{ relativePath: "art/hero.png" }, { kind: "note", body: "New idea" }]);
});
