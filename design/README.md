# Talaria design

![Logo sheet](mockups/logo-sheet.png)

The mark is a winged shoe, after the talaria, the winged sandals of Hermes. One drawing serves every size down to 16 px.

The original mockups use a fox portrait in the 24 px conversation byline. A missing or broken photo falls back to the agent's first initial on a blue circle. The app mark appears in navigation, notifications and sharing.

## Original mockups

| Inbox | Conversation | Approval |
| --- | --- | --- |
| ![Phone inbox](mockups/phone-inbox.png) | ![Phone conversation](mockups/phone-conversation.png) | ![Approval and question prompts](mockups/phone-approval.png) |

![Desktop inbox](mockups/desktop-inbox.png)

The rest are in [mockups/](mockups).

## App tokens

| Role | Light | Dark |
| --- | --- | --- |
| Paper / panel | #FFFFFF / #F7F8F8 | #171B1E / #111517 |
| Ink / metadata | #1C2428 / #59656E | #EDF1F3 / #A6B2BA |
| Action / selection | #006C60 / #E0F1EC | #77DEBF / #1C3934 |
| Approval / question / failure | #915100 / #36568A / #AA3827 | #FFCA7E / #ABC9FF / #FFAB95 |

Inter variable at 16/24 px for messages, 17 px for subjects, 13-15 px for metadata and dense lists. Code uses 14 px monospace. Spacing uses 4, 8, 12, 16, 24, 32, 48 and 64 px. Controls start at 48 px. Rules use ink at 13% opacity.

## Attention

Inbox rows name the reason and pair it with an arrow, shield, question bubble, error symbol or clock. A dot and heavier subject mark unread items. Opening clears both cues and keeps the item in Inbox. Working uses an incomplete ring and a quiet count. Done uses a check. Search names the state and highlights matches.

## Composing

On phones, start a conversation from the bottom of the inbox. On desktop, New conversation opens a separate draft in the main pane. Use the plus button for Photo library or Choose files. On touch devices, tap Camera to take a photo. Talaria requests the rear camera and adds the photo to the draft.

The chart toggle appears on tables with a final Change column, unique row labels and comparable increases marked with a plus sign. Zero can omit the sign. The table view retains the original values and Markdown formatting.

## Original mockup assumptions

- Counts include read conversations. Rows sort by latest activity. The typed capture is an unsent draft.
- Reopen moves a conversation to Inbox. Approve means once; More reveals session and always. Done is hidden and Stop is shown while a prompt waits. The approval screen shows both prompt types for review. Whether Hermes can issue both at once is unknown.
- Each home-channel notice, such as a cron delivery, opens its own conversation.
- Android surfaces illustrate one possible layout with lock-screen previews enabled. The share target opens a draft.

All examples are synthetic. Each HTML file embeds the same CSS and Inter font. Interactions use temporary local data. Reload to reset. The mockups do not connect to Hermes or implement device services.

Run `python3 source/make.py` to rebuild the SVGs and write the HTML mockups to `html/`. The images in `mockups/` are screenshots of those pages at 2x.

The mockups use [Inter](https://github.com/rsms/inter) under the SIL Open Font License, in `source/Inter-LICENSE`.
