# GPT-6.3 Astra in Forge Fast

Windows Codex package `26.1209.2770.0` ships CLI `0.177.1`. Its bundled catalog
predates GPT-6.3 Astra. When Fast is enabled and the default catalog contains
an Astra family entry, Forge supplies the missing model from the official
[Codex v0.177.3 catalog](https://github.com/openai/codex/blob/rust-v0.177.3/codex-rs/models-manager/models.json).
This overlay leaves the source cache, existing model entries and default
settings intact. Provider and account access still determine whether requests
are accepted.

- The official default effort is `low`. Fixed choices are `low`, `medium`,
  `high`, `xhigh` and `max`, plus `ultra` (native delegation using `xhigh`).
- `persistent` is a separate native mode; CLI `0.177.1` sends
  `reasoning: {"effort":"disabled","context":"all_turns"}`. Forge does not
  add this mode to a fallback on older CLIs. Extra API sources need to declare
  it in discovery or select it in their own reasoning settings.
- The official speed choices are standard and Fast (`priority`). Extra API
  sources keep their own declared tiers, effort and context limits.
- The overlay uses the upstream default context of `272000` and maximum of
  `872000`; the Forge Sol 500K policy is unchanged.

Upstream capability change: [openai/codex#67276](https://github.com/openai/codex/pull/67276).
