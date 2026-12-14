import {
  EnvironmentId,
  type GameCanvasBoard,
  type GameStudioCanvasApplyOpsInput,
} from "@t3tools/contracts";
import { expect, it, vi } from "vite-plus/test";
import { userEvent } from "vite-plus/test/browser";
import "~/index.css";
import { render } from "../../../test/render";
import { CanvasPanel } from "./CanvasPanel";
import { AssetsPanel } from "./AssetsPanel";
import { GameServerPanel } from "./GameServerPanel";
import { StudioQuickActions } from "./StudioQuickActions";

const { apply, listCalls } = vi.hoisted(() => ({ apply: vi.fn(), listCalls: vi.fn() }));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Component browser harness supplies deterministic Game Studio atoms without a live server.
vi.mock("../../state/gameStudio", async () => {
  const { Atom, AsyncResult } = await import("effect/reactivity");
  const board: GameCanvasBoard = {
    id: "main",
    title: "Main",
    revision: 1,
    updatedAt: "2026-01-01T00:00:00.000Z",
    edges: [],
    nodes: [
      {
        kind: "note",
        title: "Ideas",
        body: "Intro",
        id: "a",
        x: 50,
        y: 30,
        width: 260,
        height: 180,
      },
    ],
  };
  const initial = Atom.make(AsyncResult.success({ board })),
    events = Atom.make(AsyncResult.initial()),
    boards = Atom.make(AsyncResult.success({ boards: [] })),
    allowed = Atom.make(true);
  const guarded = { permissionAtom: () => allowed };
  const assets = Atom.make(
    AsyncResult.success({
      assets: [
        {
          relativePath: "assets/hero.png",
          name: "hero.png",
          directory: "assets",
          kind: "image",
          sizeBytes: 500,
          dimensions: { width: 64, height: 32 },
        },
      ],
      folders: [
        { relativePath: "art", name: "art", count: 14 },
        { relativePath: "art/old", name: "old", count: 3 },
      ],
      total: 17,
      truncated: false,
      config: { useDefaultExcludes: true },
    }),
  );
  const status = Atom.make(
    AsyncResult.success({
      state: "running",
      url: window.location.origin,
      reloadToken: 0,
      logs: [],
    }),
  );
  const inspection = Atom.make(
    AsyncResult.success({ detectedMode: "static", availableScripts: [] }),
  );
  return {
    gameStudioEnvironment: {
      listAssets: (args: unknown) => {
        listCalls(args);
        return assets;
      },
      saveAssetsConfig: guarded,
      cropAsset: guarded,
      deleteAsset: guarded,
      startServer: guarded,
      inspectServer: () => inspection,
      serverEvents: () => status,
      readCanvasBoard: () => initial,
      canvasEvents: () => events,
      listCanvasBoards: () => boards,
      applyCanvasOps: { permissionAtom: () => allowed },
    },
    readAssetsViewState: () => ({
      directory: "",
      kind: "all",
      sort: "name",
      showExcluded: false,
      compact: false,
      pixelated: false,
      foldersCollapsed: false,
    }),
    saveAssetsViewState: () => {},
    rememberAssetConfig: () => {},
    resolveAssetImportDir: () => "assets",
    useAssetImport: () => ({ allowed: true }),
    useWorkspaceAssetUrl: () =>
      "data:image/svg+xml," +
      encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"/>'),
  };
});
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Component browser harness captures command inputs from studio panel buttons.
vi.mock("../../state/use-atom-command", () => ({ useAtomCommand: () => apply }));
// oxlint-disable-next-line t3code/no-mock-soup-in-tests -- Component browser harness resolves loopback URLs without desktop bridge.
vi.mock("../../browser/browserTargetResolver", () => ({
  resolveReachableExternalServerUrl: (_id: EnvironmentId, url: string) => url,
}));

it("clamps the crop to decoded image bounds and writes a sibling file", async () => {
  apply.mockReset().mockResolvedValue({
    _tag: "Success",
    value: { asset: { relativePath: "assets/hero-crop.png" } },
  });
  await using screen = await render(
    <div className="h-96">
      <AssetsPanel environmentId={EnvironmentId.make("studio")} cwd="/game" />
    </div>,
  );
  await userEvent.click(screen.getByRole("button", { name: "assets/hero.png" }));
  await userEvent.click(screen.getByRole("button", { name: "Crop", exact: true }));
  await userEvent.fill(screen.getByRole("spinbutton", { name: "X", exact: true }), "48");
  await expect.element(screen.getByRole("spinbutton", { name: "Width" })).toHaveValue(16);
  await userEvent.click(screen.getByRole("button", { name: "Save Crop" }));
  expect(apply).toHaveBeenCalledWith({
    environmentId: "studio",
    input: {
      cwd: "/game",
      relativePath: "assets/hero.png",
      outputPath: "assets/hero-crop.png",
      x: 48,
      y: 0,
      width: 16,
      height: 32,
    },
  });
});

it("keeps game scripts out of the app origin even when the server reports a running URL", async () => {
  apply.mockReset();
  await using screen = await render(
    <GameServerPanel
      environmentId={EnvironmentId.make("studio")}
      cwd="/game"
      onOpenInBrowserTab={vi.fn()}
    />,
  );
  await expect.element(screen.getByRole("button", { name: "Open in Browser Tab" })).toBeEnabled();
  expect(screen.container.querySelector("iframe")).toBeNull();
});

it("keeps Backspace in the note editor and saves before deleting the selected node", async () => {
  apply.mockReset();
  const note = {
    kind: "note",
    title: "Ideas",
    body: "Intr",
    id: "a",
    x: 50,
    y: 30,
    width: 260,
    height: 180,
  } as const;
  apply.mockImplementation(({ input }: { input: GameStudioCanvasApplyOpsInput }) => ({
    _tag: "Success",
    value: {
      board: {
        id: "main",
        title: "Main",
        revision: (input.expectedRevision ?? 0) + 1,
        nodes: input.ops[0]?.op === "remove-node" ? [] : [note],
        edges: [],
      },
    },
  }));
  await using screen = await render(
    <div className="h-96 w-full">
      <CanvasPanel environmentId={EnvironmentId.make("studio")} cwd="/game" />
    </div>,
  );
  const body = screen.getByRole("textbox", { name: "Note text" });
  await userEvent.click(body);
  await userEvent.keyboard("{End}{Backspace}");
  await expect.element(body).toHaveValue("Intr");
  expect(apply).not.toHaveBeenCalled();
  await userEvent.click(screen.getByText("Ideas"));
  await userEvent.keyboard("{Delete}");
  await expect.element(body).not.toBeInTheDocument();
  expect(apply.mock.calls.map(([target]) => target.input)).toEqual([
    {
      cwd: "/game",
      boardId: "main",
      expectedRevision: 1,
      ops: [{ op: "update-node", nodeId: "a", patch: { body: "Intr" } }],
    },
    {
      cwd: "/game",
      boardId: "main",
      expectedRevision: 2,
      ops: [{ op: "remove-node", nodeId: "a" }],
    },
  ]);
});

it("navigates into an asset folder and persists hiding a noisy folder", async () => {
  apply.mockReset().mockResolvedValue({
    _tag: "Success",
    value: { cwd: "/game", config: { excludeDirs: ["art/old"], useDefaultExcludes: true } },
  });
  listCalls.mockReset();
  await using screen = await render(
    <div className="h-96">
      <AssetsPanel environmentId={EnvironmentId.make("studio")} cwd="/game" />
    </div>,
  );
  await userEvent.click(screen.getByRole("button", { name: /art\s*14/i }));
  expect(listCalls).toHaveBeenLastCalledWith(
    expect.objectContaining({
      input: expect.objectContaining({ cwd: "/game", directory: "art" }),
    }),
  );
  await userEvent.click(screen.getByRole("button", { name: "Folder actions for old" }));
  await userEvent.click(screen.getByRole("menuitem", { name: "Hide folder" }));
  expect(apply).toHaveBeenCalledWith({
    environmentId: "studio",
    input: {
      cwd: "/game",
      config: { excludeDirs: ["art/old"], useDefaultExcludes: true },
    },
  });
});

it("launches Assets, Canvas, and Game server directly from StudioQuickActions", async () => {
  const onOpenAssets = vi.fn();
  const onOpenCanvas = vi.fn();
  const onOpenGameServer = vi.fn();
  await using screen = await render(
    <div className="@container/right-panel-tabbar w-[600px]">
      <StudioQuickActions
        available
        activeKind="canvas"
        onOpenAssets={onOpenAssets}
        onOpenCanvas={onOpenCanvas}
        onOpenGameServer={onOpenGameServer}
      />
    </div>,
  );
  await userEvent.click(screen.getByRole("button", { name: "Assets" }));
  await userEvent.click(screen.getByRole("button", { name: "Canvas" }));
  await userEvent.click(screen.getByRole("button", { name: "Game server" }));
  expect(onOpenAssets).toHaveBeenCalledOnce();
  expect(onOpenCanvas).toHaveBeenCalledOnce();
  expect(onOpenGameServer).toHaveBeenCalledOnce();
});
