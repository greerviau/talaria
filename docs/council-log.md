# Talaria UI review

Both reviewers must score the same build at least 9/10. Each review uses a fresh session, the same brief and screenshots of synthetic conversations from the built app.

The first review attempt was cancelled before scoring when the work was scheduled to move to mark-01. Work resumed on Hermes.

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
