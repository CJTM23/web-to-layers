# Contributing to Web to Layers

Bug reports, captures that come out wrong, and pull requests are all welcome.

## Sign your commits (DCO)

This project uses the [Developer Certificate of Origin][dco]. It is not a
copyright assignment: you keep the copyright in what you write. You are only
certifying that you have the right to contribute it under this project's
licence.

Add a `Signed-off-by` line to every commit — git writes it for you:

```bash
git commit -s -m "your message"
```

It has to be a real name and a real address; anonymous contributions cannot be
signed off. If you forgot on the last commit, `git commit -s --amend` fixes it;
for a whole branch, `git rebase --signoff main`.

[dco]: https://developercertificate.org/

### Developer Certificate of Origin 1.1

By making a contribution to this project, I certify that:

- (a) The contribution was created in whole or in part by me and I have the
  right to submit it under the open source license indicated in the file; or

- (b) The contribution is based upon previous work that, to the best of my
  knowledge, is covered under an appropriate open source license and I have the
  right under that license to submit that work with modifications, whether
  created in whole or in part by me, under the same open source license (unless
  I am permitted to submit under a different license), as indicated in the
  file; or

- (c) The contribution was provided directly to me by some other person who
  certified (a), (b) or (c) and I have not modified it.

- (d) I understand and agree that this project and the contribution are public
  and that a record of the contribution (including all personal information I
  submit with it, including my sign-off) is maintained indefinitely and may be
  redistributed consistent with this project or the open source license(s)
  involved.

## Before opening a pull request

```bash
npm test          # typecheck + the plugin against the Figma stub
```

`npm run verify` on its own runs the plugin's real bundle against a fake Figma
API and checks the tree it builds. If you touch anything in
`packages/figma-plugin/src/builder/`, that is the test that will catch you.

A few things worth knowing before you spend time on a change:

- **The IR is the contract.** `packages/ir/src/index.ts` is the only thing the
  two halves share. If a piece of data does not fit there, it does not reach
  Figma — so a feature usually means extending the IR on both sides at once.
- **The plugin has no network access**, by design, and `npm run build` fails if
  its manifest ever says otherwise. Anything that needs to fetch belongs on the
  extension side.
- **Everything in a capture is untrusted.** It is produced from a page that may
  be hostile and can be handed to a user by a third party. The plugin's UI
  builds its DOM with `textContent` rather than string templates, and it should
  stay that way — see [SECURITY.md](SECURITY.md).
- **Match the surrounding code.** The comments here explain *why* a thing is the
  way it is, usually because the obvious approach failed against a real API.
  That is the register to write in.

## Reporting a capture that comes out wrong

The useful bug report is the one that can be reproduced: the URL, what you
expected, what you got, and the `.h2f.json` if you can share it. The warnings
the plugin prints after an import are usually the fastest clue.

For security issues, do not open a public issue — see [SECURITY.md](SECURITY.md).
