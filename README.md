# Talaria

Talaria is a self-hosted messaging app for your [Hermes](https://github.com/NousResearch/hermes-agent) agent. You send a thought and leave. The app shows only the conversations that need you, and notifies your phone when one does.

Nothing is built yet. This repo holds the design, and the [issues](https://github.com/greerviau/talaria/issues) hold the plan.

![The Talaria inbox on a desktop](design/mockups/desktop-inbox.png)

| Inbox | Conversation | Approval |
| --- | --- | --- |
| ![Phone inbox](design/mockups/phone-inbox.png) | ![Phone conversation](design/mockups/phone-conversation.png) | ![Approval and question prompts](design/mockups/phone-approval.png) |

Each conversation is in one of three states:

- Inbox: the agent replied, asked something or failed, and it's your turn.
- Working: the agent is busy.
- Done: you finished with it. It stays searchable.

Version 1 is an installable web app, Android first and Mac second, with a small server that runs next to Hermes. You reach it over Tailscale.

The logo, mockups and design tokens are in [design/](design).

## License

[MIT](LICENSE). The mockups use Inter, under the SIL Open Font License in [design/source/Inter-LICENSE](design/source/Inter-LICENSE).
