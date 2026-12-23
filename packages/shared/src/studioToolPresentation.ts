import type { T3McpToolDefinition } from "./t3McpToolPresentation.ts";

const studio = (...labels: T3McpToolDefinition["labels"]): T3McpToolDefinition => ({
  displayName: `${labels[0]} ${labels[3]}`,
  labels,
  icon: "t3-code",
  summaryAction: "studio",
});

export const STUDIO_TOOL_DEFINITIONS = {
  studio_guide: studio("Check", "Checking", "Checked", "the tools on this computer"),
  studio_mcp_call: studio("Use", "Using", "Used", "an MCP server"),
  studio_save_method: studio("Save", "Saving", "Saved", "how to use a tool"),
  studio_save_best: studio("Save", "Saving", "Saved", "the best tool for a job"),
  studio_save_find: studio("Judge", "Judging", "Judged", "a tool on the web"),
  // Only in chats from before the app wrote plans itself.
  studio_plan_start: studio("Write", "Writing", "Wrote", "the project's plan"),
  studio_plan_read: studio("Read", "Reading", "Read", "the project's plan"),
  studio_plan_edit: studio("Update", "Updating", "Updated", "the project's plan"),
  studio_canvas_list: studio("List", "Listing", "Listed", "canvases"),
  studio_canvas_read: studio("Read", "Reading", "Read", "a canvas"),
  studio_canvas_edit: studio("Edit", "Editing", "Edited", "a canvas"),
  studio_assets_list: studio("Look at", "Looking at", "Looked at", "the project's assets"),
  studio_notes_resolve: studio("Resolve", "Resolving", "Resolved", "notes on an asset"),
  studio_assets_configure: studio("Change", "Changing", "Changed", "the asset settings"),
  studio_assets_crop: studio("Crop", "Cropping", "Cropped", "an image"),
  studio_assets_split_spritesheet: studio("Split", "Splitting", "Split", "a sprite sheet"),
  studio_play_list: studio("Look for", "Looking for", "Looked for", "games to run"),
  studio_play_status: studio("Check", "Checking", "Checked", "the running game"),
  studio_play_start: studio("Start", "Starting", "Started", "the game"),
  studio_play_stop: studio("Stop", "Stopping", "Stopped", "the game"),
} satisfies Record<string, T3McpToolDefinition>;
