# Working on BullsEye

Read [CONTRIBUTING.md](CONTRIBUTING.md) before changing code.

## Writing for the public

BullsEye is open source. Write for someone outside the project who has only this repository. This covers pull requests, commits, branch names, issues, comments, docs, code comments and the changelog.

- **Keep pull requests short.** Say what changed and why in a few sentences or up to five bullets, then how it was tested. Aim for under 150 words. Longer explanations belong in `docs/` or the changelog.
- **Give the technical reason**, not who asked for a change or where it was decided. Do not mention meetings, chats, launch plans or deadlines.
- **Leave out anything a reader cannot open or should not see**: private repositories, internal studies and tools, local file paths, and details about participants or customers. Do not name people, except to credit a contributor.
- **Raise unresolved licensing, security or data-rights questions privately** with a maintainer, not in a pull request.
- **Note what a reviewer needs to know**: breaking changes, and anything important that was not tested.

Example:

> Find the Turkey now uses the default calibration instead of its own games, so it follows the SDK when the default changes.
>
> Tested with `pnpm run test:examples find-the-turkey`.
