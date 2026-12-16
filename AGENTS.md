# Agent instructions

Talaria is an inbox for conversations with a Hermes agent.
Read [design/README.md](design/README.md) for tokens and layout, [CODING-STANDARDS.md](CODING-STANDARDS.md) before changing code, and [docs/development.md](docs/development.md) for the checks.

The rules below record the owner's UI and design decisions.
They override [docs/council-log.md](docs/council-log.md), which is a history of agent reviews, and the original mockups in `design/mockups/`.
Ask the owner before you reverse one, and update this file in the same change when the owner makes a new one.

## What the UI is for

- The owner should be able to have a thought, send it, and move on. Count the taps a change adds to that path.
- The inbox decides what needs attention. Show conversations that wait on the owner, and keep working and finished ones out of the way.
- The main device is an Android phone running the installed app. Design for that first, then desktop. Check both themes.

## How to propose a UI change

- When the owner asks for a mockup or redesign, build an interactive mockup and leave the application code alone until they approve it.
- Put each revision in the mockup file the owner already has open. Do not send a separate preview of the changed part.
- Render the current build for the "before" state. Screenshots in the repo can be out of date.
- Follow the patterns of the ChatGPT, Claude and T3 Code apps when the owner has not described one. Keep Talaria's logo, teal accent and Inbox, Working and Done views.
- When a UI change alters a screen shown in the README, recapture the desktop and phone screenshots.

## Visual taste

- Choose the simpler control. Prefer a familiar icon to a labelled pill when the meaning is clear, and give the icon an accessible name.
- Remove repeated information. Do not repeat a name, photo or header that the previous item already established.
- Keep surfaces neutral and color quiet. Tint a control with a translucent fill and a brighter icon instead of a saturated block.
- Never cover message text with a bar, gradient or opaque backing. A floating control covers only its own small, translucent circle.
- Size menus to their longest action.
- Give items of the same kind the same color and weight. A difference must mean something.
- Match the browser and Android system bars to the page background. A colored strip at the edge of the screen is a bug.
  An installed app has one launch color, so it stays dark in both themes.
- Show progress for loading, sending and working with short, quiet motion. Under reduced motion, show the same states without animation.

## Settled decisions

Conversations:

- Sending a new conversation opens it. Settings has a per-device option to stay in the inbox.
- All Hermes messages between two owner messages share one name and photo. Each message keeps its own time and copy button.
- Working and its moving dots stay below the last message until Hermes finishes, including after Hermes has posted an update. They replace the streaming cursor and repeat the name and photo only after an owner message.
- Jump to latest is a small translucent circle with a down chevron. It disappears at the bottom of the conversation.
- Stop is a translucent red circle with a brighter red square, inside the reply field. It takes the place of Send until the owner types, then both show.
- Images keep their proportions and use the message width, in both directions. Small images are not enlarged. Tapping one opens the in-app viewer. Download is a separate action.
- A file from Hermes is a card with its name, type, size and a round download button. Tapping anywhere on the card downloads it. A received image has the same button below it. Files the owner sent keep a plain row.

Composing:

- Attachments open from a plus button: Camera on touch devices, then Photo library and Choose files.
- An attached image shows a thumbnail before it is sent.
- The message field has no visible label above it, empty or typed in. Keep its accessible name.
- Leave spelling and autocorrect to the phone's keyboard.
- Content shared from another app opens a draft. It is never sent automatically.

Inbox and prompts:

- Every row that is not working has Done, so the owner can clear it without opening it. Done offers Undo.
- Done on a row with a pending question or approval asks for confirmation, because it stops Hermes.
- Approve means once. Approval for the session or always sits behind More approval options.
- Answer buttons wrap onto another row before a label splits across lines.

Identity:

- The logo is the winged shoe. Do not use a letter as the mark.
- Each agent has its own profile photo and falls back to its initial. The Talaria logo is never an agent's photo.

## What only a phone can prove

Chromium emulation does not show the Android keyboard animation, navigation bar, photo picker, camera or autocorrect.
After changing one of these, say that it is unverified and tell the owner what to check on the phone.
Chrome also keeps its own copy of an installed app's colors, so point the owner to the refresh steps in [docs/install.md](docs/install.md).
When the owner says a fix did not work, get a screenshot or recording and identify which layer draws the fault before you ship another fix.
