# Pre-commit hook acceptance run, 15 December 2026 (issue #74)

All ten cases went as expected, and every timed commit took less than the 10 second limit in [#74](https://github.com/haydenteh5526/DocVault/issues/74). In a [second run](#second-run-after-the-review-fixes) after the review fixes, all 12 cases went as expected, but `.tsx` commits took about 12 seconds. [acceptance.sh](acceptance.sh) made real commits on a throwaway branch and deleted it afterwards. The full output is in [transcript.txt](transcript.txt).

## Cases

| Id | Staged change | Expected | Observed |
| --- | --- | --- | --- |
| A1 | `.md` with a zero-width space | Refused | Refused. Names `specs/planted.md` and U+200B |
| A2 | `.md` with AI metadata (`sample_ai.md`) | Refused | Refused. Names the file and the `generator` and `ai_generated` keys |
| A3 | `.svg` with C2PA markers (`sample_meta.svg`) | Refused | Refused. Names the file and "C2PA manifest present" |
| A4 | Clean `.md` | Committed | Committed |
| A5 | `.tsx` that fails TypeScript and ESLint | Refused | Refused, with the errors from both |
| A6 | `.tsx` that passes | Committed | Committed |
| A7 | `.py` that fails Ruff | Refused | Refused with E402 and F401 |
| A8 | `.py` that passes | Committed | Committed |
| A9 | Only a deletion, `frontend/src/lib/utils.ts`, which other files import | Refused | Refused with 11 TypeScript import errors |
| A10 | `.md` with a zero-width space, `docvault.watermarkCheck` unset | Warning, committed | One warning line, committed |

A2 and A3 use the inspector's own sample files. Its SVG sample holds marker text, not a signed manifest. Its signed-format samples are AVIF and HEIC, which the hook does not scan, so a C2PA manifest embedded in a PNG or JPEG was not tested.

## Timings

Time for the whole `git commit`, with one changed file. "Cold" means the TypeScript and Ruff caches were deleted first. The computer was not restarted, so files could still be in the Windows file cache.

| Changed file | Cold | Warm 1 | Warm 2 | Warm 3 |
| --- | --- | --- | --- | --- |
| `frontend/src/App.tsx` | 7.0 s | 6.3 s | 7.2 s | 6.2 s |
| `backend/app/main.py` | 0.6 s | 0.7 s | 0.6 s | 0.7 s |
| `evaluation/README.md` | 0.5 s | 0.6 s | 0.5 s | 0.6 s |

At `b29c989`, TypeScript and ESLint ran one after the other and the same `.tsx` commit took 10.1 to 10.4 seconds, over the limit. The hook now runs them at the same time, with the same files checked.

## Environment

| Item | Value |
| --- | --- |
| Commit | `a2b72267803a19d449b450d2c77a970b098157c4`, branch `chore/pre-commit-hook` |
| Host | Windows 11, Git 2.51.0, Node 24.11.1 |
| Checks | TypeScript 6.0.3, ESLint 10.17.0, Ruff 0.17.4 |
| Inspector | `check_staged.py` from watermarks-remover at `c88e396` |

The hook was not run on macOS.

## Second run, after the review fixes

At `d08b0e3`, A1 to A10 gave the same results and two new cases went as expected. The output is in [transcript-review-fixes.txt](transcript-review-fixes.txt).

| Id | Staged change | Expected | Observed |
| --- | --- | --- | --- |
| A11 | `.md` with a zero-width space, `docvault.watermarkCheck` set to a directory | Warning, committed | One warning line, committed |
| A12 | A symlink replaced by a `.md` with a zero-width character | Refused | Refused by the watermark check |

Every commit was slower than in the first run:

| Changed file | Cold | Warm 1 | Warm 2 | Warm 3 |
| --- | --- | --- | --- | --- |
| `frontend/src/App.tsx` | 11.9 s | 11.7 s | 12.1 s | 11.9 s |
| `backend/app/main.py` | 1.0 s | 1.1 s | 1.0 s | 1.0 s |
| `evaluation/README.md` | 1.0 s | 1.0 s | 1.0 s | 0.9 s |

The review fixes did not cause this. Three alternating `.tsx` commits straight afterwards took 11.9 to 12.3 s with the hook from before the fixes (`b6377d6`) and 12.1 to 12.6 s with the fixed one. The computer was slower than in the first run. The cause was not found: it was on mains power and the processor was 4% busy.

The 26 hook tests also passed in a disposable Debian 12 container with Node 22, using a stand-in for the inspector.
