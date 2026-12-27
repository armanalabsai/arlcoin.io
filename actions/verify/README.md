# ARL Verify (GitHub Action)

Your pipeline says the tests pass. This step has it checked by someone else: staked validators
with ARL at stake re-run the tests of the exact commit in an isolated container and sign what they
got. The result has a public proof page and a badge.

```yaml
name: ARL check
on: [pull_request]
jobs:
  arl:
    runs-on: ubuntu-latest
    steps:
      - uses: armanalabsai/arlcoin.io/actions/verify@main
        with:
          runtime: npm # or node, python, pytest
```

No key, no secret, no checkout. The repository must be public, because the validators clone it.

| Input             | Default | Meaning                                                    |
| ----------------- | ------- | ---------------------------------------------------------- |
| `runtime`         | `node`  | Which tests run; see the table below.                      |
| `directory`       | root    | Directory inside the repository to run the tests in.       |
| `commit`          | head    | Full commit id; default the pull request head or the push. |
| `timeout-minutes` | `10`    | How long to wait for the validators.                       |
| `fail-on-reject`  | `true`  | Fail the step when the validators get no passing run.      |

| `runtime` | Installed first                                   | Then runs                     |
| --------- | ------------------------------------------------- | ----------------------------- |
| `node`    | nothing                                           | `node --test`                 |
| `npm`     | the locked packages (`package-lock.json`)         | `npm test`                    |
| `python`  | nothing                                           | `python -m unittest discover` |
| `pytest`  | `requirements.txt` and pytest (wheels, from PyPI) | `pytest`                      |

The tests always run without network. An install takes packages from the public registry only and
runs no package scripts, so a project that needs a build step or a private package is not covered.

Outputs: `request-id`, `status` (`approved`, `rejected`, `pending`, `undecided`), `proof`, `badge`.

With `fail-on-reject` on, the step fails on `rejected` and on `undecided` (the check closed without
a validator majority for a passing run). `pending` after the timeout is a warning: the request
stays open and the proof page shows the result when it comes.

The job summary shows the proof link and the badge line for your README:

```markdown
[![ARL check](https://arlcoin.io/api/v1/verifications/<requestId>/badge.svg)](https://arlcoin.io/verify/?id=<requestId>)
```

What is checked and what is not: [verification-service](../../docs/verification-service.md).
