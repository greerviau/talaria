# Talaria UI review

Both reviewers must score the same build at least 9/10. Each review uses a fresh session, the same brief and screenshots of synthetic conversations from the built app.

The first review attempt was cancelled before scoring when the work was scheduled to move to mark-01. Work resumed on Hermes.

| Reviewer  | Round 1 | Round 2 | Round 3 | Round 4 | Round 5 | Round 6 | Round 7 |
| --------- | ------- | ------- | ------- | ------- | ------- | ------- | ------- |
| Opus 5.5  | 7       | 7       | 8       | 8       | 8       | 8       | 8       |
| Fable 5.2 | 8       | 8       | 7       | 8       | 8       | 8       | 8       |

## Round 1

The first pass separated the desktop inbox from the reading pane, aligned both composers, distinguished disabled actions and grouped approval controls. It added a shortcut to focus the new conversation field, loading and empty states, keyboard focus restoration and selection of individual search hits.

Four browser tests failed during development. Closing Settings left a hidden checkbox mounted briefly, and inbox status messages conflicted with the offline queue announcement. All four passed after the fixes. The keyboard navigation test and nine axe and overflow checks also passed.

Opus scored c7c1e38 **7/10**. Fable scored it **8/10**. Both used screenshots and source. Both wanted dates in the transcript, clearer separation of new messages and replies, better keyboard access to actions and announcements for completed replies.

Opus also flagged right-aligned prose tables, tight tracking, accidental sends on touch keyboards, raw Markdown previews and the lack of a way back to the latest message. Fable flagged the desktop title alignment, native dialogs, sticky hover on touch, lost reading position on tab changes and inconsistent settings rules.

## Round 2

The next build adds day separators and years for older dates. Tables default to left alignment and honor explicit Markdown alignment. Text uses normal tracking and the desktop title follows the transcript column. Return inserts a newline on coarse pointers. Hover styles require hover support.

Rename, delete and revoke use native HTML dialogs styled like Settings. Opus suggested a dialog and Fable preferred inline rename. The dialog gives long titles the full width on phones. Destructive dialogs identify the target and focus Cancel. The menu supports arrow keys, Escape and outside clicks.

The composers now have different prompts. The sidebar recedes while reading. A save indicator tracks draft writes, and the attachment test waits for the write before reloading. Desktop tab changes preserve the open thread. Other changes include a Latest button, reply announcements, cleaner previews, a quieter welcome action and consistent dividers and counts.

We kept Reopen in Done instead of adding a timed Undo, so recovery stays available. More keeps its short visible label to fit the 320px approval row and has the accessible name More options. The wordmark retains the supplied artwork and accessible name. Only the working indicator rotates, with reduced motion respected. The streaming caret stays still to avoid a second motion cue.

Opus scored 521f3cd **7/10** and Fable scored it **8/10**. All 25 browser tests and 20 web unit tests passed. Eleven captures passed the axe and overflow checks.

## Phone testing backlog

- Images from Hermes were limited to 45% width and 160px height. Tapping one downloaded the attachment. Show the full image at the message width and open an in-app viewer on tap. Keep download separate.
- The composer only showed filenames. Preview image attachments before sending, including restored drafts, and separate preview from removal.
- Outgoing photos also appeared in a small, oddly proportioned box. Verify portrait and landscape sizing in the owner bubble separately from incoming media.

## Round 3

Opus reproduced two round 2 bugs. Desktop search replaced the open chat, and closing the revoke dialog also closed Settings. Both have browser regression tests. Rename, delete and revoke now await success and keep errors in the dialog. Both reviewers flagged ambiguous times and repeated avatar controls. Times now follow the device locale. Change photo moved to the actions menu.

Both phone reports are fixed in the local build. A touch-emulated Chromium test attaches a screenshot, checks the restored thumbnail, opens and removes it, sends it again, zooms the sent image and verifies that only the download link starts a download. The first thumbnail crop hid the contents of a tall screenshot. Thumbnails now fit the whole image. Sent images use the message width. The dialog fits the entire image to the screen and supports zoom and scrolling.

Both reviewers also suggested code copying and clearer approvals. The command now names the requesting agent. More approval options sits below the two answers. Other changes include higher count contrast, a two-line title, Home and End in the menu, and distinct reply and reopen cues.

We kept the new conversation field available while reading so a second draft and its attachments stay visible. Pending approvals still require a supported response. Sending a note with a denial would change the protocol. We kept the native checkbox and existing shortcuts to avoid changing device settings behavior or intercepting typing.

Opus scored b51a3a0 **8/10** and Fable scored it **7/10**. All 27 browser tests passed. Both reviewers found that a 705px portrait image exceeded the 640px transcript. They also wanted more recognizable draft thumbnails, zoom centered on the tap, Delete separated from routine actions and copy feedback that leaves preceding text readable. Fable flagged the narrow Mark done control and a timestamp shift when the unread dot disappears.

## Round 4

Outgoing previews now preserve the image ratio and use the available transcript height. A 390px phone shows the whole portrait screenshot above the composer. Landscape images use the available message width in both directions. The browser tests check the rendered ratio, full portrait visibility, incoming and outgoing taps, zoom and explicit download. The tests use synthetic inbox screenshots.

Draft attachments scroll horizontally. A top-aligned thumbnail shows more detail, and tapping it shows the uncropped image. We kept filenames and separate remove buttons so removing an attachment does not cover the thumbnail. The full-screen viewer labels drafts and zooms around the tap. Pasting an image also creates a preview.

The inbox reserves space for unread dots, hides zero counts and omits duplicate snippets. Mark done becomes a labelled check button below 376px. Delete appears last and copy feedback stays inside the code block. The server owns the default chat title and does not provide image dimensions. We kept both API contracts unchanged.

Opus and Fable each scored ddd782b **8/10**. All 28 browser tests and 15 screenshot audits passed. Opus flagged oversized incoming portraits and icons. Fable wanted visible edges on white images, a more compact phone header and a single composer border. Both found the zoom factor excessive for high-resolution images.

## Round 5

Both senders now use the same aspect-preserving image rules. The maximum size follows the transcript width and height, and small images retain their intrinsic size. A fine outline separates pale screenshots from the background. Browser tests now cover received portraits and small images. The viewer zooms to twice the fitted dimensions and keeps Close and Download available after a load failure. Draft previews share the message field border. Narrow headers show a labelled icon for Mark done. Read rows say Reply instead of New reply.

The image-only title remains New chat until text arrives or the title changes. It comes from a database view shared by other clients. Changing it there would affect more than the web UI, and guessing in the browser would override an explicit user title with the same name.

Opus and Fable each scored 8daf39f **8/10**. All 29 browser tests, 20 web unit tests and 16 screenshot audits passed. The tests used Chromium with touch emulation for phone flows.

Both judges wanted a shorter image footer and more control over zoom. Opus raised a keyboard resize risk. Fable wanted the Done label restored at phone widths where earlier reviews preferred only an icon.

## Round 6

Preview height now depends on viewport width. A regression test focuses Reply and shrinks the viewport from 844px to 480px without changing the portrait height. The sent image timestamp shares the download row. The viewer fits images without enlarging small originals and can zoom to device resolution for large screenshots. Done has a text label from 360px, and narrower phones keep the accessible check button.

Opus and Fable each scored 8a26084 **8/10**. All 29 browser tests, 20 web unit tests and 16 screenshot audits passed. Lint and typecheck passed.

Opus identified an uneven divider and timestamp in document rows. Fable wanted less emphasis on disabled Send, consistent viewer controls and space around the fitted image. Both raised phone rotation and header tradeoffs. Testing used Chromium rather than physical phone hardware.

## Round 7

The document divider now spans the file and timestamp. A document without a caption has no leading divider. The new browser test measures alignment in document-only, captioned and mixed messages. The viewer has an inset in fit mode, matching toolbar controls and a centered outgoing preview. Disabled Send uses a muted icon. Latest restores keyboard focus to the transcript.

Opus and Fable each scored dbb9e32 **8/10**. Both reviewed screenshots and source. The builder ran all 30 browser tests, 20 web unit tests, 17 screenshot audits, lint and typecheck. All passed.

## Initial decision

Stopped after round 7 with diminishing returns. Both scores stayed at 8 for four successive rounds. The 9/10 threshold was not met. No push or PR.

Round 6 asked for centered portraits and a shorter Done label. Round 7 asked for left-aligned narrow images and the full Mark done label at the same widths. Earlier reviewers alternately requested less zoom and more detail. The current design keeps the full portrait visible on the tested 390px phone, gives titles room, and lets the viewer enlarge high-resolution images. Further changes to those tradeoffs need evidence from actual phone use.

Open findings from round 7 include the following.

- Opus flagged a pre-existing sign-out risk. Sign out clears local drafts and queued messages without warning. A conditional confirmation would need to check pending writes and queued sends across tabs. The current tests verify clearing drafts, not a confirmation flow.
- Both reviewers wanted more consistent caption and file insets, file sizes in drafts and sent images, and clearer blocked-notification guidance. Fable also wanted stronger dark dialog contrast, an outline around the expanded image, clearer selection and count cues, and a different home action.
- Opus suggested earlier attachment size checks, drag and drop, preview retry, and confirmation for permanent approvals and queued-message discard. Late-loading images moving search results remains unverified.
- Fable proposed moving Stop into the composer. It remains separate so Stop and Send can both be available during a run. The server-derived title remains unchanged for the reasons in round 5.

## Motion review

The follow-up brief adds recordings of the same synthetic exchange at 390 x 844 with normal and reduced motion. Reviews still cover the whole UI. The clips use Chromium on Hermes with delayed requests, not a physical phone. The pre-motion build is b8c5e6a.

| Reviewer  | Round 8 | Round 9 | Round 10 | Round 11 | Round 12 | Round 13 | Round 14 | Round 15 | Round 16 | Round 17 |
| --------- | ------- | ------- | -------- | -------- | -------- | -------- | -------- | -------- | -------- | -------- |
| Opus 5.5  | 7       | 8       | 8        | 8        | 8        | 9        | 9        | 8        | 9        | 9        |
| Fable 5.2 | 7       | 8       | 8        | 8        | 8        | 8        | 8        | 8        | 8        | 8        |

### Round 8

Build b72a75c added loading skeletons, working dots, a streaming cursor, sent checks and transitions for messages, conversations, menus, dialogs and images. Both judges saw the reply vanish for the duration of a slow request and the header jump when the send banner appeared. Opus flagged the moving composer, loading alignment and weak thumbnail boundary. Fable flagged the lost conversation title, abrupt viewer and broad cursor. Both wanted the agent name to stay put between working and streaming.

The full browser run caught two failures. The test released the request before the delayed skeleton appeared, and the loading status conflicted with offline announcements. Both passed in a targeted rerun after waiting for the animation and using a polite live region for loading.

### Round 9

Pending replies now come from the local outbox. The app keeps the header and input steady, carries the selected title through loading and places the agent name above the activity indicator. Skeletons wait 160 ms in both modes. The viewer expands from the tapped preview and fades on close. Tests hold the send request open to check the text, header and composer positions. Other suggestions about settings, permanent approvals and discard confirmation remain outside this motion pass. The phone action label follows the earlier decision.

Both judges scored d258aac 8/10. Opus spotted one missing frame after the outbox drained. Fable saw a late check. Both wanted a stable loading layout, an avatar and working label that appear together, and a return transition for images. The browser run passed 31 of 32 tests. The failing inbox test treated the new pending bubble as evidence of delivery.

### Round 10

New owner messages use the existing send ID prefixed with `owner:` so a delayed history refresh can replace exactly the right pending bubble. Older message IDs are unchanged. The inbox test now waits for the sent check. Both motion tests hold the history request after the outbox empties, then check for exactly one visible reply before and after release.

Loading reserves space for header actions, shows an inert composer and aligns the skeleton with the day divider. The whole working indicator enters together. Queued images use the sent image dimensions. The viewer uses the fitted image bounds and reverses the transition when closed at fit size. A zoomed preview fades out to avoid moving across a panned image.

Kept the stable composer height over reclaiming the Stop row and kept static reduced-motion cues. Loading uses a polite live region because a second status role conflicted with offline announcements. The delete dialog already focuses Cancel, covered by the screenshot test. File metadata, discard controls and the Done label retain the earlier tradeoffs.

Both judges scored 9b97479 8/10. The delivery gap was gone in the recording. Both flagged the reply placeholder moving sideways when the attachment button appeared. Opus also questioned the pending image handoff, skeleton alignment and delivery announcements. Fable noted the late checkmark, dark backdrop, blank draft frame and overlapping titles when the viewer closed. All 32 browser tests, 36 server tests, 20 web tests and 17 screenshot audits passed.

### Round 11

The same reply form stays mounted while the conversation loads. The inbox supplies the agent name. The input and both buttons are disabled while waiting. The test compares the input rectangle before and after loading. The draft preview now creates its URL before paint, the check starts with the timestamp, the viewer toolbar fades out earlier and the dark backdrop is stronger.

Kept the static reduced-motion cues and the selected row outline for clarity. Streaming edits update in place so new tokens do not repeatedly fade in. Centering small images follows the earlier decision. The pending image uses local data until its message arrives. Decoding an uncached remote image can still take longer than the send.

Both judges scored 1d406d4 8/10. Opus delayed the image download by 400 ms and saw the bubble shrink from 488px to 104px before growing to 504px. Fable found a blank frame between the skeleton and transcript, plus text showing through the expanding image. The full browser rerun passed. An earlier run exposed a race between closing the revoke dialog and opening it again.

### Round 12

An outgoing reply keeps its local image until the server image decodes. Pending and sent attachments use matching footer heights. A new test holds the upload and download independently and measures all three heights. The transcript remains opaque, and the viewer animates the crop with the image, hides the source thumbnail and fades the background separately. The settings test waits for the first confirmation to close before reopening it.

Kept image metadata and database schema unchanged. Older and incoming images still need to load before their dimensions are known. Serving cached chats before a fresh session check would change offline behavior, so that suggestion stays out of this pass. The earlier decisions on static reduced motion, desktop selection and the Done label still apply.

Both reviewers scored cf5b3d6 8/10. Both found a frame at 10.06 seconds when the expanded image had disappeared and the draft thumbnail had yet to return. The recording showed the thumbnail again at 10.10 seconds. Opus also flagged the zoomed exit. Fable found the viewer colors depended on the motion setting. All 33 browser tests, 20 web tests, 36 server tests and 17 screenshot audits passed.

### Round 13

The source thumbnail now follows the native dialog state. It returns before the viewer finishes closing. The expanded image holds its final crop during the handoff, and a zoomed image fades out. The viewer uses the same colors in both motion modes. A browser test samples every animation frame from before Escape until the viewer disappears and checks that the source is fully visible whenever the viewer image is gone.

The judges disagreed about pulsing the reduced-motion indicator. Static text and dots keep that mode free of repeated animation. Earlier rounds alternately asked to remove and add the skeleton fade, reserve and reclaim Stop space and shorten and expand Done. The current layout prioritizes immediate text visibility, stable input position and title space.

Opus scored 83a8626 9/10. Fable scored it 8/10. Both found the thumbnail handoff intact. Both wanted an in-app confirmation for discarding failed sends. Fable also found that Settings and action dialogs unmounted before their exit transitions finished. The complete run passed 33 browser tests.

### Round 14

Settings, Rename, Delete, Revoke and Discard now share dismissal behavior. The modal stays mounted through the fade and closes immediately under reduced motion. The [failed-send confirmation](ui-review/after/discard.png) shows the message excerpt and focuses Cancel. Browser tests check intermediate opacity, keyboard dismissal, restored focus, queue preservation on cancel and removal after confirmation and reload. The inbox test now waits for Settings to close and selects the exact textbox instead of matching a similarly named checkbox.

Both reviewers wanted a short skeleton entrance after the 160 ms delay. Only the skeleton fades in. The transcript stays opaque to prevent the blank frame seen in round 11. Stop and Send stay separate so a message can be queued during a run. The composition and reduced-motion decisions from round 13 stand.

Opus scored 2995c17 9/10 and Fable scored it 8/10. Both requested a clearer discard warning. Opus wanted failures visually distinct from normal delivery. Fable saw Saving flash during a fast reduced-motion save, a toolbar overlap and an empty interval before conversation loading. Opus found the header and composer stable. All 35 browser tests, 20 web tests, 36 server tests and 18 screenshot audits passed.

### Round 15

Both modes now wait 300 ms before showing Saving. The test observes the DOM for brief flashes. The image backdrop finishes before the toolbar appears. The conversation skeleton starts immediately and follows the layout of a question and reply. It keeps header actions visible but disabled. List and search skeletons keep the delay to avoid flashing on fast requests. The transcript starts at 80% opacity, preserving visible content during the transition. A failed send gets an alert icon and error color. Discard quotes the message and explains what will be removed.

The existing geometry test measures the input before and after Stop appears. It found no change in position. Kept the current composer height, the static reduced-motion cues and the existing title breakpoints rather than revisiting the competing suggestions from earlier rounds.

Opus and Fable each scored 763aa88 8/10. Opus found that Deny could make Approve look like the pending action. Fable reproduced the keyboard test failure five times. The test tried to focus Conversation actions while the header was disabled, so Enter activated Back. Opus wanted a longer skeleton delay and Fable wanted the first frame visible sooner. They also disagreed on whether the viewer overlapped the transcript as it closed.

### Round 16

The selected approval now shows and announces its pending action. Other choices stay disabled. Question prompts identify the submitted choice and announce progress. A test holds the response open to [check a pending denial](ui-review/after/denying.png). The keyboard test waits until the action is enabled before moving focus. It passed three isolated runs and the full 35-test suite before the denial test was added.

Done, Stop and the first streamed block have short fades with normal motion. Reduced motion stays immediate. Incoming image sizes stay beside the filename. Kept the conversation loading timing and viewer close behavior after comparing the conflicting feedback.

Opus scored 09a685b 9/10 and Fable scored it 8/10. Fable found the phone transition abrupt and saw the avatar jump as the transcript replaced the skeleton. Opus thought the layouts matched. Checking consecutive frames confirmed a 25px shift. Both saw Done flicker. Opus also found that signing out immediately erased unsent work. All 36 browser tests passed across two runs after the first process received SIGTERM. All 19 screenshot audits and 20 web tests passed.

### Round 17

[Sign out](ui-review/after/signout.png) now asks for confirmation and warns that drafts and queued messages will be deleted. It always asks because another tab can write new drafts while Settings is open. Cancel preserves the drafts. The confirmation shares the error handling and busy state of Revoke. The motion test checks avatar placement against a one-line message and verifies that Done stays disabled while Hermes works. A pending question or approval still hides Done.

Kept the transcript visible through loading. A fade from zero brought back the blank interval in earlier tests. Kept static reduced motion, immediate streaming updates and two-line titles to avoid animating every token or hiding context. A placeholder cannot predict every message height. Remote image dimensions would require a change to the attachment data contract. Retry controls, attachment alignment, inbox overflow cues, viewer closing overlap and destructive button styling remain open suggestions.

Opus scored 30df8ed 9/10 and Fable scored it 8/10. Both found the loading geometry and composer stable. Fable wanted stronger separation between the sign-out confirmation and Settings, distinct treatments for Retry and Discard, and a 150 ms delay to avoid a possible skeleton flash. The recording held the request for 950 ms. Neither reviewer observed the fast-load case. The backdrop already dims Settings, but the two dialogs have similar widths.

Opus had no blockers. Open suggestions include actions on each failed message, Undo for Mark done, removing the gray hover fill in the viewer, and aligning desktop controls. Fable also flagged the viewer controls during close, green pending denial, clipped inbox previews, loading announcements and active navigation semantics. Opus found the viewer handoff continuous. Both reviewed screenshots, recordings and source. Neither tested a physical phone.

The production build, typecheck, lint, 36 browser tests, 20 web tests and 20 screenshot audits passed. The 36 server tests passed after the last server change. Each screenshot audit checked axe results and horizontal overflow.

## Decision

Stopped after 17 rounds without pushing or opening a PR. No build earned two scores of 9. Fable scored the last nine builds 8/10. Opus scored four of the last five 9/10. The last two rounds fixed a measured layout shift, ambiguous approval feedback and a missing sign-out warning without changing the score pair.

Kept the immediate loading layout because delaying it previously left a blank interval. Kept reduced motion static and the composer labels visible so replies and new messages stay distinguishable. More timing changes based on the same delayed recording would trade one reported defect for another. The next useful evidence is a physical phone recording with fast and slow requests, a screen reader check, and a retry with several failed sends.

## Evidence

[Watch the same exchange before the motion pass, after it and with reduced motion](ui-review/motion.mp4). The clips run independently. To record the two current modes, build the web app and run `MOTION_DIR=/tmp/talaria-motion npm run browser -- motion` with Playwright video support.

| View           | Before                                          | After                                                                                                      |
| -------------- | ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------- |
| Desktop        | [Conversation](ui-review/before/desktop.png)    | [Conversation](ui-review/after/desktop.png) and [dark mode](ui-review/after/dark.png)                      |
| Home           | [Empty reading pane](ui-review/before/home.png) | [Start a conversation](ui-review/after/home.png)                                                           |
| Approval       | [Prompt](ui-review/before/approval.png)         | [Prompt](ui-review/after/approval.png)                                                                     |
| Draft          | [Filename](ui-review/before/draft.png)          | [Thumbnail](ui-review/after/draft.png)                                                                     |
| Outgoing image | [Download link](ui-review/before/sent.png)      | [Portrait](ui-review/after/sent.png) and [viewer](ui-review/after/viewer.png)                              |
| Incoming image |                                                 | [Portrait](ui-review/after/received.png) and [landscape in both directions](ui-review/after/landscape.png) |

The [mixed attachment capture](ui-review/after/documents.png) shows the three document layouts.

The baseline uses d0680cc. The captures use synthetic data and local time. To capture the current build, run `npm run build -w web` and `CAPTURE_DIR=/tmp/talaria-ui npm run browser -- screenshots images`. The tests use a temporary server and an in-memory database.
