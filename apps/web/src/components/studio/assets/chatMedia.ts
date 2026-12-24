import type { OrchestrationV2ProjectedTurnItem } from "@t3tools/contracts/orchestrationV2";
import {
  extractInlineCodeSpans,
  extractMarkdownLinkHrefs,
  parseMarkdownFileLink,
} from "@t3tools/shared/markdownLinks";

const MEDIA_FILE =
  /\.(?:png|jpe?g|webp|gif|svg|avif|bmp|tga|tiff?|psd|exr|hdr|mp3|wav|ogg|opus|flac|m4a|aac|aiff?|mp4|m4v|mov|webm|mkv|avi|glb|gltf|obj|fbx|stl|vrm)$/iu;
const MAX_PATHS = 60;

export const isStudioMedia = (path: string) => MEDIA_FILE.test(path);

function mediaPathsIn(text: string): ReadonlyArray<string> {
  const links = extractMarkdownLinkHrefs(text).map((href) => parseMarkdownFileLink(href)?.path);
  return [...links, ...extractInlineCodeSpans(text)].flatMap((path) =>
    path !== undefined && isStudioMedia(path) ? [path.replaceAll("\\", "/")] : [],
  );
}

/** A chat is searched again with every word it gets, and only its last message has changed. */
const searched = new WeakMap<object, ReadonlyArray<string>>();

/** Files the agent named in this chat, newest message first, whether or not they still exist. */
export function chatMediaPaths(
  items: ReadonlyArray<OrchestrationV2ProjectedTurnItem>,
): ReadonlyArray<string> {
  const paths = new Set<string>();
  for (let index = items.length - 1; index >= 0 && paths.size < MAX_PATHS; index--) {
    const { item } = items[index]!;
    if (item.type !== "assistant_message") continue;
    const found = searched.get(item) ?? mediaPathsIn(item.text);
    searched.set(item, found);
    for (const path of found) paths.add(path);
  }
  return [...paths].slice(0, MAX_PATHS);
}
