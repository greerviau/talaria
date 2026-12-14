# Decisions

## Sub-features

One-time approval, denial, additional permissions and answers.

## How to reach it

Open an approval or question from Inbox. Expand More approval options
to see the additional permissions Hermes offered.

## Driving it

Run npm run browser -- e2e/prompts.spec.ts.
Check the pending prompt and the answer delivered to Hermes.

## Gotchas

Use a fixture prompt with the desired options. Closing a conversation leaves its prompt pending.
