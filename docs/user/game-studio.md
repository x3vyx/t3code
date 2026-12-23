# Game Studio

See everything a project takes and how far it is, find each finished video, song, or character with all of its versions, look at the images, videos, sounds, and 3D models your agents make as soon as they are made, say what to change on the file itself, follow how each version came about, run your games and pages, and keep track of the tools that make them, without leaving the thread.

Open **Plan**, **Assets**, **Games**, **Canvas**, or **Tools** from the buttons at the top of a thread, or from the command palette. They open wide, and the width you drag them to is kept for every thread. A thread without a project is on its own: it shows only what it made itself.

## See everything a project takes

**Plan** is the roadmap of a game, an app, a video, or a song, from the first idea to after the release: what is done, what is being made now, what comes next, and what is still missing. There is nothing to fill in. Ask for what you want in a thread, such as "make a racing game with cats". The app writes down all that such a game takes, and marks what each thread makes as it goes.

Your agents know nothing of it, and it takes up no room in their threads. The app reads what was asked for and made with your [text generation model](./text-generation.md).

- **Roadmap** has the milestones in a line, with how far each one is. Below it is what agents make now, what waits for your review, and the tasks of the milestone the project is in. Choose another milestone to see what it is for and what it takes.
- **Content** has what each character, level, screen, or video needs, with what is missing in red.
- **Board** has the same tasks by how far they are. Drop a card on **In progress** to write the request for it.
- For a project that is already under way, choose **Scan project**. The app reads its files, and marks what is there and what is missing.
- Something small gets a short plan. **Plan the full production** adds what a finished game takes, such as more content, testing with players, a store page, and a launch.
- What no agent can do, such as asking a friend to play, stands under **Only you can do this**.
- What the project does without is **Out of scope**, where you can bring it back.
- Every thread of the project works on the same plan. To keep it by hand, turn off **Update automatically** in its **⋯** menu.

## Find what was made

**Assets** opens with your **Pieces**: every finished video, song, character, and picture, newest first. Open one to see its final version, the ones before it, and how it was made, with what you asked for in which thread. **Make another one like this** writes the request for the next one.

Below them are the project's folders. The files of the current chat come first, and a media file an agent links in its reply opens here.

- Folders are told by their names: finished pieces are in one such as `finished`, `final`, or `out`, what they are made from in `source`, `raw`, or `footage`, and tries in `drafts` or `work`. If one shows in the wrong place, say what it holds in its **⋯** menu. Agents are told that too.
- For a project that grew without order, **Put it in order** has an agent show you what it would move. Nothing moves without your OK.
- Working folders stay out of the way: dot folders, vendored code, and build output beside a `package.json`. Hide any other folder from its **⋯** menu, and see hidden ones again under **View options**.
- A numbered run of 12 or more frames appears once, and plays.
- Aseprite files play as they do in Aseprite, one named animation at a time if you like.
- Drop files on the panel to add them to the project, up to 24 MiB each.

## Clear out drafts

Tries and test renders are what fills a disk. **Clean up drafts** shows what the project weighs, which drafts take the most, and which finished piece each of them led to.

- Open one to see what is in it, or choose **Ask an agent what can go**. The agent finds out what is still needed and marks each one **Can go** or **Keep**. It cannot delete anything.
- **Set aside** takes what you picked out of the project at once. If you miss something, **Put back** returns it. **Delete for good** frees the space.
- What git keeps, and what changed in the last few minutes, stays where it is.

## Review a file

Open a file, then **Approve** it, mark that it **Needs changes**, or write a note. A note on a video or sound keeps the moment you stopped at, and can point at a spot in the picture.

Your agents can read all of it, so "fix what I marked" is enough of a prompt. To point at one file, use **Send to chat**. Decisions are kept in the project, in `.t3/studio-reviews.json`, and a file that changed after you judged it says so.

- **Versions** are found by name: `Teaser.mp4`, `Teaser_V2.mp4`, and `Teaser_v3.mp4` belong together. **Compare** shows them side by side, or two pictures under a slider, and plays videos in step. You can also select up to four files and compare those.
- Short text files kept beside a picture or video, such as a caption, appear under it ready to copy.

## Run a game

**Games** finds Godot projects, web pages and builds, dev servers in `package.json`, exported Windows games, and launcher scripts at the top of the project. Pages open in the [built-in browser](./browser.md). Everything else opens in its own window, on the computer that runs the project, so you will not see that window from your phone.

What the game writes appears below it with errors marked. **Send problems to chat** hands them to the agent, which can also run and stop games itself.

For anything it does not find, use **Add a command**. Godot runs from your `PATH`; to use another copy, set the `GODOT` environment variable to its path.

## Follow the work

**Canvas** draws the thread as a map. Each request is a card with what came of it, connected to the version it came from, so you can see how a cover or an edit got where it is and go back to any version of it.

- Select a card to light up the path that led to it, compare it with the version before, or continue from it instead of from the newest one.
- Add notes, pictures, videos, and sounds beside a request, and connect them. **Send to chat** on a note also mentions the files it is connected to.
- **Topics** takes you to anything the thread worked on. Files an agent only needed on the way are counted on the card instead of shown.
- For ideas that belong to no thread, make a board from the menu at the top left. Agents can read boards and add to them.

## Know your tools

**Tools** lists the programs, downloaded AI models, and MCP servers on the computer that runs your projects, with the scripts that already use them. Agents in every project look there before they make something, recommend a tool, or download one. It is found for you. For a website, or a program that is missing, use **+ → Add one I have**.

- **Best for each job** says which one agents use, such as for voices or for upscaling. Choose it yourself, or leave it on the best one here. **Find the best now** has an agent compare the newest open models. If something does the job better, you see it there and decide whether to get it.
- Paste a link to a post or a repository in the search box to ask whether it is worth adding. The answer stays in **Links you checked**, and **Try it** shows what it makes next to what you use now.
- When a thread got something to work, choose **Save what worked**. It is kept with the tool, and the next agent starts from there.
- Write a note on a tool to say how you want it used, or turn it off for agents.

### Add MCP servers without filling up your threads

An MCP server that loads in every thread takes up part of what the agent can keep in mind, used or not. One that loads **Only when needed** takes up none of it: agents know its name, look up the tool they need, and the app starts it then. Servers you add from **Tools** begin that way, and you can change each one in the list.

Agents need **Full access** to use a server that starts when needed, since you are not asked about each call.

## See the project behind its chats

With the **X3 Studio** theme, the best a project has made so far stands behind its chats, and the app takes its colors. It is chosen for you from finished pictures and calm moments of videos, never from screenshots or textures, and changes as the project does. Pictures about as good take turns, one a day. Until there is one, the project gets a light of its own.

- **Scene**, at the bottom of the sidebar, passes to another picture or keeps the one you see. To use a file of your choice, open its menu in **Assets** and choose **Use behind the chats**.
- What you approve is preferred, and what **Needs changes** is left out.
- Videos play slowly and pictures drift, but only while you use the app. Turn **Motion** off in the same menu.
- For a plain background, choose another theme in **Settings → Appearance**.
- The chat stays in the middle of the window, and moves only when a panel on the right needs the room.

The card beside a chat opens the project's folder and shows the newest pictures, videos, and sounds the chat made. Click one to see it large, or **See all** for the whole story in the **Canvas**.

What only programmers need starts hidden:

- **Pull requests** and **Issues** in the sidebar. Turn them on under **Settings → General → Navigation entries**.
- The branch, changes, checkout, and scripts of a project on the card beside a chat. Right-click the card, or go to **Settings → Appearance → Thread details**.

## Requirements

Install [ffmpeg](https://ffmpeg.org) on the computer that runs the project. Without it, videos and sounds still play, but have no covers or waveforms, formats a browser cannot draw, such as PSD and TIFF, are not shown, and chats have only light behind them.
